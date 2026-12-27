import { pool } from "../db/db.js";
import { markWorkerBusy, markWorkerIdle } from "./workerStatus.service.js";

const recoverStaleExecutions = async (taskId) => {
  const result = await pool.query(
    `UPDATE task_executions
         SET status = 'failed',
             error_message = $1,
             completed_at = CURRENT_TIMESTAMP
         WHERE task_id = $2
           AND status = 'running'
         RETURNING id`,
    ["Execution interrupted. Job was recovered after worker restart.", taskId],
  );

  return result.rows;
};

const createExecutionRecord = async (taskId, workerId) => {
  // Find the next attempt number for this task
  const attemptResult = await pool.query(
    `SELECT COALESCE(MAX(attempt_number), 0) + 1 AS next_attempt
         FROM task_executions
         WHERE task_id = $1`,
    [taskId],
  );

  const attemptNumber = attemptResult.rows[0].next_attempt;

  // Create execution record
  const result = await pool.query(
    `INSERT INTO task_executions
         (task_id, worker_id, attempt_number, status, started_at)
         VALUES ($1, $2, $3, 'running', CURRENT_TIMESTAMP)
         RETURNING *`,
    [taskId, workerId, attemptNumber],
  );

  return result.rows[0];
};

const completeExecution = async (executionId, resultData) => {
  const result = await pool.query(
    `UPDATE task_executions
         SET status = 'completed',
             result = $1,
             completed_at = CURRENT_TIMESTAMP
         WHERE id = $2
         RETURNING *`,
    [JSON.stringify(resultData), executionId],
  );

  return result.rows[0];
};

const failExecution = async (executionId, errorMessage) => {
  const result = await pool.query(
    `UPDATE task_executions
         SET status = 'failed',
             error_message = $1,
             completed_at = CURRENT_TIMESTAMP
         WHERE id = $2
         RETURNING *`,
    [errorMessage, executionId],
  );

  return result.rows[0];
};

const getTaskForExecution = async (taskId) => {
  const result = await pool.query(
    `SELECT *
         FROM tasks
         WHERE id = $1`,
    [taskId],
  );

  return result.rows[0] || null;
};

const aggregateParentTask = async (childTaskId) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // 1. Find the parent of this child task
    const childResult = await client.query(
      `SELECT parent_task_id
       FROM tasks
       WHERE id = $1`,
      [childTaskId],
    );

    const parentTaskId = childResult.rows[0]?.parent_task_id;

    // This task is not a child task
    if (!parentTaskId) {
      await client.query("COMMIT");
      return false;
    }

    // 2. Lock the parent to prevent duplicate aggregation
    const parentQueryResult = await client.query(
      `SELECT id, status
       FROM tasks
       WHERE id = $1
       FOR UPDATE`,
      [parentTaskId],
    );

    const parentTask = parentQueryResult.rows[0];

    if (!parentTask || parentTask.status === "completed") {
      await client.query("COMMIT");
      return false;
    }

    // 3. Get every child and its latest successful execution result
    const childrenResult = await client.query(
      `SELECT
         t.id,
         t.title,
         t.status,
         t.task_payload->>'sectionTitle' AS section_title,
         execution.result
       FROM tasks t
       LEFT JOIN LATERAL (
         SELECT result
         FROM task_executions
         WHERE task_id = t.id
           AND status = 'completed'
         ORDER BY attempt_number DESC
         LIMIT 1
       ) execution ON TRUE
       WHERE t.parent_task_id = $1
       ORDER BY t.id`,
      [parentTaskId],
    );

    const children = childrenResult.rows;

    if (children.length === 0) {
      await client.query("COMMIT");
      return false;
    }

    // 4. Check that all children completed and saved summaries
    const allChildrenCompleted = children.every((child) => {
      let result = child.result;

      if (typeof result === "string") {
        try {
          result = JSON.parse(result);
        } catch {
          return false;
        }
      }

      return (
        child.status === "completed" &&
        typeof result?.summary === "string" &&
        result.summary.trim().length > 0
      );
    });

    if (!allChildrenCompleted) {
      await client.query("COMMIT");
      return false;
    }

    // 5. Prepare individual section summaries
    const sectionSummaries = children.map((child) => {
      let result = child.result;

      if (typeof result === "string") {
        result = JSON.parse(result);
      }

      return {
        taskId: child.id,
        sectionTitle:
          result.sectionTitle ||
          child.section_title ||
          child.title,
        summary: result.summary,
      };
    });

    // 6. Combine summaries into one parent summary
    const combinedSummary = sectionSummaries
      .map(
        (section) =>
          `## ${section.sectionTitle}\n\n${section.summary}`,
      )
      .join("\n\n");

    const parentResult = {
      taskId: parentTaskId,
      operation: "aggregate_section_summaries",
      childTaskIds: sectionSummaries.map(
        (section) => section.taskId,
      ),
      sectionSummaries,
      summary: combinedSummary,
      aggregatedAt: new Date().toISOString(),
    };

    // 7. Create a completed execution record for the parent
    await client.query(
      `INSERT INTO task_executions
         (
           task_id,
           worker_id,
           attempt_number,
           status,
           started_at,
           completed_at,
           result
         )
       SELECT
         $1,
         NULL,
         COALESCE(MAX(attempt_number), 0) + 1,
         'completed',
         CURRENT_TIMESTAMP,
         CURRENT_TIMESTAMP,
         $2::jsonb
       FROM task_executions
       WHERE task_id = $1`,
      [parentTaskId, JSON.stringify(parentResult)],
    );

    // 8. Mark the parent task completed
    await client.query(
      `UPDATE tasks
       SET status = 'completed',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [parentTaskId],
    );

    await client.query("COMMIT");

    console.log(
      `Parent task ${parentTaskId} aggregated ${children.length} section summaries`,
    );

    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

const executeTask = async ({ taskId, workerId, processor, willRetry = false }) => {
  let execution;

  try {
    // 1. Mark worker busy
    await markWorkerBusy(workerId);

    // 2. Recover previous interrupted executions
    await recoverStaleExecutions(taskId);

    // 3. Retrieve task details before creating a new execution attempt
    const task = await getTaskForExecution(taskId);

    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }

    if (task.status === "cancelled") {
      console.log(`Task ${taskId} was cancelled; skipping execution`);
      return null;
    }

    // 4. Create new execution record
    execution = await createExecutionRecord(taskId, workerId);

    await pool.query(
      `UPDATE tasks
     SET status = 'running',
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
      [taskId],
    );

    // 5. Execute task
    const taskResult = await processor(task);

    // 6. Save result
    const completedExecution = await completeExecution(
      execution.id,
      taskResult,
    );

    await pool.query(
      `UPDATE tasks
       SET status = 'completed',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [taskId],
    );

    // 7. Trigger parent aggregation after child completion
    try {
      await aggregateParentTask(taskId);
    } catch (aggregationError) {
      console.error(
        `Parent aggregation failed for child task ${taskId}:`,
        aggregationError.message,
      );
    }

    return completedExecution;

  } catch (error) {
    if (execution) {
      try {
        await failExecution(execution.id, error.message);

        await pool.query(
          `UPDATE tasks
             SET status = $1,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $2
               AND status <> 'completed'`,
          [willRetry ? "queued" : "failed", taskId],
        );
      } catch (updateError) {
        console.error(
          "Failed to update execution/task status:",
          updateError.message,
        );
      }
    }
    throw error;
  } finally {
    // Return worker to idle
    try {
      await markWorkerIdle(workerId);
    } catch (error) {
      console.error(`Failed to mark worker ${workerId} idle:`, error.message);
    }
  }
};

export {
  createExecutionRecord,
  completeExecution,
  failExecution,
  getTaskForExecution,
  executeTask,
  recoverStaleExecutions,
  aggregateParentTask,
};
