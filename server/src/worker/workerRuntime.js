import { Worker } from "bullmq";
import { pool } from "../db/db.js";
import workerRedis from "../config/workerRedis.js";
import { executeTask } from "../services/workerExecution.service.js";
import processTask from "./taskProcessor.js";
import dispatchPendingSubtasks from "../orchestrator/subtaskDispatcher.service.js";

const dispatchAnyWaitingSubtasks = async (priorityParentId = null) => {
  const pendingParentsResult = await pool.query(
    `SELECT DISTINCT parent_task_id
     FROM tasks
     WHERE parent_task_id IS NOT NULL
       AND status = 'queued'
     ORDER BY parent_task_id ASC`,
  );

  const parentIds = pendingParentsResult.rows.map((r) => r.parent_task_id);
  if (priorityParentId && !parentIds.includes(priorityParentId)) {
    parentIds.unshift(priorityParentId);
  }

  for (const pid of parentIds) {
    await dispatchPendingSubtasks(pid);
  }
};

const startWorker = (workerId, workerDbId, queueName) => {
  const worker = new Worker(
    queueName,

    async (job) => {
      console.log(`Worker ${workerId} received job:`, job.id);

      const { taskId } = job.data;
      const maxAttempts = job.opts.attempts ?? 1;
      const willRetry = job.attemptsMade + 1 < maxAttempts;

      return await executeTask({
        taskId,
        workerId: workerDbId,
        processor: processTask,
        willRetry,
      });
    },

    {
      connection: workerRedis,
    },
  );

  worker.on("completed", async (job) => {
    console.log(`Worker ${workerId} completed job: ${job.id}`);

    try {
      const completedTaskId = job.data.taskId;

      const result = await pool.query(
        `SELECT parent_task_id
         FROM tasks
         WHERE id = $1`,
        [completedTaskId],
      );

      const parentTaskId = result.rows[0]?.parent_task_id;

      await dispatchAnyWaitingSubtasks(parentTaskId);
    } catch (error) {
      console.error(
        `Worker ${workerId}: Failed to dispatch pending subtasks:`,
        error.message,
      );
    }
  });

  worker.on("failed", async (job, error) => {
    console.error(`Worker ${workerId} failed job ${job?.id}:`, error.message);

    if (!job) return;

    // Check whether BullMQ will retry this job
    const maxAttempts = job.opts.attempts ?? 1;

    if (job.attemptsMade < maxAttempts) {
      console.log(`Task ${job.data.taskId} will be retried (${job.attemptsMade}/${maxAttempts})`);
      return;
    }

    // Retries exhausted: mark task failed and propagate failure if it is a child subtask
    try {
      const failedTaskId = job.data.taskId;

      await pool.query(
        `UPDATE tasks
         SET status = 'failed',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
           AND status <> 'completed'`,
        [failedTaskId],
      );

      const result = await pool.query(
        `SELECT parent_task_id
         FROM tasks
         WHERE id = $1`,
        [failedTaskId],
      );

      const parentTaskId = result.rows[0]?.parent_task_id;

      if (!parentTaskId) return;

      await pool.query(
        `UPDATE tasks
         SET status = 'failed',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
           AND status <> 'completed'`,
        [parentTaskId],
      );

      await pool.query(
        `UPDATE tasks
         SET status = 'cancelled',
             updated_at = CURRENT_TIMESTAMP
         WHERE parent_task_id = $1
           AND id <> $2
           AND status IN ('pending', 'queued')`,
        [parentTaskId, failedTaskId],
      );

      console.error(
        `Parent task ${parentTaskId} marked failed because child task ${failedTaskId} exhausted retries`,
      );
    } catch (updateError) {
      console.error(
        "Failed to update failed task/parent status:",
        updateError.message,
      );
    }

    try {
      await dispatchAnyWaitingSubtasks();
    } catch (dispatchError) {
      console.error(
        `Worker ${workerId}: Failed to dispatch pending subtasks after failure:`,
        dispatchError.message,
      );
    }
  });

  worker.on("error", (error) => {
    console.error(`Worker ${workerId} error:`, error.message);
  });

  console.log(`Worker ${workerId} listening on ${queueName}`);

  return worker;
};

export default startWorker;
