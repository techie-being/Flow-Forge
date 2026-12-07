import { Worker } from "bullmq";
import { pool } from "../db/db.js";
import workerRedis from "../config/workerRedis.js";
import { executeTask } from "../services/workerExecution.service.js";
import processTask from "./taskProcessor.js";
import dispatchPendingSubtasks from "../orchestrator/subtaskDispatcher.service.js";

const startWorker = (workerId, workerDbId, queueName) => {
  const worker = new Worker(
    queueName,

    async (job) => {
      console.log(`Worker ${workerId} received job:`, job.id);

      const { taskId } = job.data;

      return await executeTask({
        taskId,
        workerId: workerDbId,
        processor: processTask,
      });
    },

    {
      connection: workerRedis,
    },
  );

  worker.on("completed", async (job) => {
    console.log(`Worker ${workerId} completed job: ${job.id}`);

    try {
      const childTaskId = job.data.taskId;

      // Find the parent of this completed child task
      const result = await pool.query(
        `SELECT parent_task_id
       FROM tasks
       WHERE id = $1`,
        [childTaskId],
      );

      const parentTaskId = result.rows[0]?.parent_task_id;

      // Only decomposed child tasks need further scheduling
      if (!parentTaskId) return;

      console.log(
        `Worker ${workerId}: Checking pending subtasks for parent ${parentTaskId}`,
      );

      // Dispatch the next pending subtasks
      await dispatchPendingSubtasks(parentTaskId);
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
      console.log(`Child task ${job.data.taskId} will be retried`);
      return;
    }

    // Retries exhausted: mark the parent task as failed
    try {
      const childTaskId = job.data.taskId;

      const result = await pool.query(
        `SELECT parent_task_id
       FROM tasks
       WHERE id = $1`,
        [childTaskId],
      );

      const parentTaskId = result.rows[0]?.parent_task_id;

      // This child may belong to a normal, non-decomposed task
      if (!parentTaskId) return;

      await pool.query(
        `UPDATE tasks
       SET status = 'failed',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
         AND status <> 'completed'`,
        [parentTaskId],
      );

      console.error(
        `Parent task ${parentTaskId} marked failed because child task ${childTaskId} exhausted retries`,
      );
    } catch (updateError) {
      console.error(
        "Failed to update parent task status:",
        updateError.message,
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
