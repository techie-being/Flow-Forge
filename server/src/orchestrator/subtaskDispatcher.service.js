
import { pool } from "../db/db.js";
import {
  reserveAvailableWorker,
  releaseWorker,
} from "./workerSelector.js";
import { addJobToWorker } from "../queues/worker.queue.js";

const dispatchPendingSubtasks = async (parentTaskId) => {
  // 1. Get parent task configuration
  const parentResult = await pool.query(
    `SELECT priority, required_capabilities
     FROM tasks
     WHERE id = $1`,
    [parentTaskId],
  );

  const parent = parentResult.rows[0];

  if (!parent) {
    throw new Error(`Parent task ${parentTaskId} not found`);
  }

  let dispatchedCount = 0;

  // 2. Continue while pending subtasks and workers are available
  while (true) {
    const pendingResult = await pool.query(
      `SELECT id
       FROM tasks
       WHERE parent_task_id = $1
         AND status = 'queued'
       LIMIT 1`,
      [parentTaskId],
    );

    if (pendingResult.rows.length === 0) {
      break;
    }

    // 3. Reserve an available worker
    const worker = await reserveAvailableWorker(
      parent.required_capabilities ?? [],
    );

    // No worker available: leave remaining tasks queued
    if (!worker) {
      console.log(
        `Parent ${parentTaskId}: No idle worker. Remaining subtasks will wait.`,
      );
      break;
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // 4. Atomically claim one pending child task
      const childResult = await client.query(
        `SELECT id, priority
         FROM tasks
         WHERE parent_task_id = $1
           AND status = 'queued'
         ORDER BY id ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
        [parentTaskId],
      );

      const child = childResult.rows[0];

      if (!child) {
        await client.query("COMMIT");
        await releaseWorker(worker.id);
        break;
      }

      // 5. Mark child as dispatched
      await client.query(
        `UPDATE tasks
         SET status = 'running',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
           AND status = 'queued'`,
        [child.id],
      );

      // 6. Send it to the selected worker's dedicated queue
      const workerJob = await addJobToWorker(
        worker.id,
        child.id,
        child.priority ?? parent.priority,
      );

      await client.query("COMMIT");

      dispatchedCount++;

      console.log(
        `Child task ${child.id} dispatched to ${worker.name} | Job: ${workerJob.id}`,
      );
    } catch (error) {
      await client.query("ROLLBACK");

      // Return worker to idle if dispatch fails
      await releaseWorker(worker.id);

      throw error;
    } finally {
      client.release();
    }
  }

  console.log(
    `Parent ${parentTaskId}: Dispatched ${dispatchedCount} pending subtasks.`,
  );

  return dispatchedCount;
};

export default dispatchPendingSubtasks;
