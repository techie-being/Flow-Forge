
import { pool } from "../db/db.js";

const createSectionSubtasks = async (parentTaskId, sections) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const parentResult = await client.query(
      `SELECT
          id,
          user_id,
          title,
          priority,
          file_name,
          file_url
       FROM tasks
       WHERE id = $1
       FOR UPDATE`,
      [parentTaskId],
    );

    const parent = parentResult.rows[0];

    if (!parent) {
      throw new Error(`Parent task ${parentTaskId} not found`);
    }

    if (!sections?.length) {
      throw new Error("No PDF sections provided");
    }

    // Prevent duplicate child creation when the parent is retried
    const existingResult = await client.query(
      `SELECT id, title, task_payload
       FROM tasks
       WHERE parent_task_id = $1
         AND task_payload->>'operation' = 'summarize_section'
       ORDER BY id`,
      [parentTaskId],
    );

    if (existingResult.rows.length > 0) {
      if (existingResult.rows.length !== sections.length) {
        throw new Error(
          "Existing child tasks do not match discovered sections",
        );
      }

      await client.query("COMMIT");
      return existingResult.rows;
    }

    const childTasks = [];

    for (const section of sections) {
      const payload = {
        operation: "summarize_section",
        sectionTitle: section.title,
        sectionText: section.sectionText,
      };

      const childResult = await client.query(
        `INSERT INTO tasks (
            user_id,
            title,
            description,
            task_type,
            status,
            priority,
            file_name,
            file_url,
            parent_task_id,
            classification_status,
            complexity,
            required_capabilities,
            is_decomposable,
            analysis_method,
            task_payload
         )
         VALUES (
            $1, $2, $3, 'summarization', 'queued', $4,
            $5, $6, $7, 'completed', 'low',
            $8, false, 'section_child', $9
         )
         RETURNING id, title, task_payload`,
        [
          parent.user_id,
          `${parent.title} - ${section.title}`,
          `Summarize PDF section: ${section.title}`,
          parent.priority,
          parent.file_name,
          parent.file_url,
          parentTaskId,
          JSON.stringify(["pdf_processing", "ai_processing"]),
          JSON.stringify(payload),
        ],
      );

      childTasks.push(childResult.rows[0]);
    }

    // Store the actual child task IDs on the parent
    await client.query(
      `UPDATE tasks
       SET subtasks = $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [
        JSON.stringify(
          childTasks.map((child) => ({
            taskId: child.id,
            title: child.title,
          })),
        ),
        parentTaskId,
      ],
    );

    await client.query("COMMIT");

    return childTasks;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

export default createSectionSubtasks;
