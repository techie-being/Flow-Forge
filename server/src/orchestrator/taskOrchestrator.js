import { Worker, UnrecoverableError, DelayedError } from "bullmq";
import { pool } from "../db/db.js";
import workerRedis from "../config/workerRedis.js";
import classifyTask from "./taskClassifier.js";
import { reserveAvailableWorker, releaseWorker } from "./workerSelector.js";
import { addJobToWorker } from "../queues/worker.queue.js";
import discoverPdfSections from "./sectionDiscovery.service.js";
import createSectionSubtasks from "./subtask.service.js";
import dispatchPendingSubtasks from "./subtaskDispatcher.service.js";

const WORKER_WAIT_DELAY_MS = 3000;
const WORKER_WAIT_TIMEOUT_MS = 2 * 60 * 1000;

const taskOrchestrator = new Worker(
  "task-queue",
  async (job, token) => {
    const { taskId } = job.data;

    console.log(`Orchestrator received task: ${taskId}`);

    const taskResult = await pool.query(
      `SELECT
      description,
      file_url,
      task_type,
      priority,
      classification_status,
      complexity,
      required_capabilities,
      is_decomposable,
      analysis_method,
      subtasks
   FROM tasks
   WHERE id = $1`,
      [taskId],
    );

    const task = taskResult.rows[0];

    if (!task) {
      throw new UnrecoverableError(
        `Task ${taskId} not found. Cannot process this job.`,
      );
    }

    // Classify task

    let taskType;
    let priority;
    let complexity;
    let requiredCapabilities;
    let isDecomposable;
    let subtasks = [];
    let analysisMethod;

    if (task.classification_status === "completed") {
      // Reuse the complete analysis saved in PostgreSQL.
      taskType = task.task_type;
      priority = task.priority;
      complexity = task.complexity;
      requiredCapabilities = task.required_capabilities ?? [];
      isDecomposable = task.is_decomposable;
      subtasks = task.subtasks ?? [];
      analysisMethod = task.analysis_method ?? "database";

      console.log(`Task ${taskId}: Reusing saved classification`);
    } else {
      // First classification: call Gemini.
      const analysis = await classifyTask(task.description);

      console.log(`Task ${taskId} analysis:`, {
        taskType: analysis.taskType,
        priority: analysis.priority,
        complexity: analysis.complexity,
        requiredCapabilities: analysis.requiredCapabilities,
        isDecomposable: analysis.isDecomposable,
        analysisMethod: analysis.analysisMethod,
      });
      ({
        taskType,
        priority,
        complexity,
        requiredCapabilities,
        isDecomposable,
        subtasks,
        analysisMethod,
      } = analysis);

      await pool.query(
        `UPDATE tasks
        SET task_type = $1,
       priority = $2,
       complexity = $3,
       required_capabilities = $4,
       is_decomposable = $5,
       analysis_method = $6,
       subtasks = $7,
       classification_status = 'completed'
   WHERE id = $8`,
        [
          taskType,
          priority,
          complexity,
          JSON.stringify(requiredCapabilities),
          isDecomposable,
          analysisMethod,
          JSON.stringify(subtasks ?? []),
          taskId,
        ],
      );
    }

    // Step 3: Automatically decompose section-summarization requests when >= 2 sections exist
    const requestsSectionSummaries =
      taskType === "summarization" && isDecomposable;

    if (requestsSectionSummaries) {
      console.log(`Task ${taskId}: Starting section-based decomposition`);

      if (!task.file_url) {
        throw new UnrecoverableError(
          "PDF file URL is missing for section decomposition",
        );
      }

      // Discover actual sections from the PDF
      const discovery = await discoverPdfSections(task.file_url);

      console.log(
        `Task ${taskId}: Discovered ${discovery.sections.length} sections`,
      );

      if (discovery.sections.length >= 2) {
        // Create child tasks with section-specific payloads
        const childTasks = await createSectionSubtasks(
          taskId,
          discovery.sections,
        );

        // Ensure the parent reflects the decomposition decision
        await pool.query(
          `UPDATE tasks
           SET is_decomposable = TRUE,
               status = 'queued',
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [taskId],
        );

        console.log(
          `Task ${taskId}: Created or reused ${childTasks.length} child tasks`,
        );

        // Step 4: Dispatch each child task to an available worker
        console.log(
          `Task ${taskId}: Dispatching ${childTasks.length} section subtasks`,
        );

        await dispatchPendingSubtasks(taskId);

        // Do not dispatch the parent to a normal PDF worker
        return {
          taskId,
          isDecomposed: true,
          childTaskIds: childTasks.map((child) => child.id),
        };
      }

      // Single-worker fallback when 0 or 1 valid sections are discovered
      console.log(
        `Task ${taskId}: Found ${discovery.sections.length} valid section(s); falling back to single-worker execution`,
      );

      await pool.query(
        `UPDATE tasks
         SET is_decomposable = FALSE,
             subtasks = '[]'::jsonb,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [taskId],
      );
    }

    // Reserve an available worker
    const worker = await reserveAvailableWorker(requiredCapabilities ?? []);

    if (!worker) {
      const waitedMs = Date.now() - (job.timestamp || Date.now());
      if (waitedMs < WORKER_WAIT_TIMEOUT_MS) {
        console.log(
          `Task ${taskId}: All matching workers busy; delaying dispatch by ${WORKER_WAIT_DELAY_MS}ms`,
        );
        await job.moveToDelayed(Date.now() + WORKER_WAIT_DELAY_MS, token);
        throw new DelayedError("Waiting for an available worker");
      }

      throw new Error("Timed out waiting for an available worker");
    }

    try {
      // Dispatch task to the selected worker
      const workerJob = await addJobToWorker(worker.id, taskId, priority);

      await pool.query(
        `UPDATE tasks
         SET status = 'queued',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
           AND status = 'pending'`,
        [taskId],
      );

      console.log(`Task ${taskId} dispatched to ${worker.name}`);

      return {
        taskId,
        workerId: worker.id,
        workerJobId: workerJob.id,
        taskType,
        priority,
      };
    } catch (error) {
      await releaseWorker(worker.id);
      throw error;
    }
  },
  {
    connection: workerRedis,
  },
);

taskOrchestrator.on("completed", (job) => {
  console.log(`Orchestrator completed job: ${job.id}`);
});

taskOrchestrator.on("failed", async (job, error) => {
  console.error(`Orchestrator failed job ${job?.id}:`, error.message);

  if (!job) return;

  const maxAttempts = job.opts.attempts || 1;

  console.log("Retry diagnostics:", {
    attemptsMade: job.attemptsMade,
    maxAttempts: job.opts.attempts,
    errorName: error.name,
  });

  const retriesExhausted =
    error.name === "UnrecoverableError" || job.attemptsMade >= maxAttempts;

  if (!retriesExhausted) return;

  try {
    await pool.query(
      `UPDATE tasks
             SET status = 'failed',
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $1
               AND status IN ('pending', 'queued')`,
      [job.data.taskId],
    );

    await pool.query(
      `UPDATE tasks
             SET status = 'cancelled',
                 updated_at = CURRENT_TIMESTAMP
             WHERE parent_task_id = $1
               AND status IN ('pending', 'queued')`,
      [job.data.taskId],
    );

    console.log(`Task ${job.data.taskId} marked as failed in PostgreSQL`);
  } catch (dbError) {
    console.error("Failed to update task status:", dbError.message);
  }
});

taskOrchestrator.on("error", (error) => {
  console.error("Orchestrator error:", error.message);
});

console.log("Task orchestrator listening on task-queue");

export default taskOrchestrator;
