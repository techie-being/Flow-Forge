import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/api.js";
import {
  ConfirmButton,
  Loading,
  Notice,
  StatusBadge,
  fmtDate,
  useLoad,
} from "../components/ui.jsx";

function getOutput(result) {
  if (typeof result !== "string") return result;

  try {
    return JSON.parse(result);
  } catch {
    return result;
  }
}

export default function TaskDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: t, error, loading, reload } = useLoad(() => api.getTask(id), [id]);
  const [err, setErr] = useState("");

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) reload(true);
    }, 5000);
    return () => clearInterval(timer);
  }, [reload]);

  if (loading) return <Loading />;

  if (error) {
    return (
      <div className="page">
        <p>
          <Link to="/tasks">← All tasks</Link>
        </p>
        <Notice>
          {error.status === 404
            ? "This task doesn't exist or isn't yours."
            : error.message}
        </Notice>
      </div>
    );
  }

  async function remove() {
    setErr("");
    try {
      await api.deleteTask(t.id);
      nav("/tasks", { replace: true });
    } catch (e) {
      setErr(e.message);
      throw e;
    }
  }

  const output = getOutput(t.execution?.result);
  const hasOutput = output != null && output !== "";
  const childTasks = Array.isArray(t.childTasks) ? t.childTasks : [];

  return (
    <div className="page">
      <p>
        <Link to="/tasks">← All tasks</Link>
      </p>

      <header className="page-head">
        <h1>{t.title || t.file_name}</h1>
        <StatusBadge status={t.status} />
      </header>

      {/* Original parent task details */}
      <section className="panel">
        <p className="lead">{t.description}</p>

        <dl className="facts">
          <dt>Task ID</dt>
          <dd>{t.id}</dd>

          <dt>Type</dt>
          <dd>{t.task_type}</dd>

          <dt>Priority</dt>
          <dd>{t.priority}</dd>

          {t.complexity && (
            <>
              <dt>Complexity</dt>
              <dd>{t.complexity}</dd>
            </>
          )}

          {t.analysis_method && (
            <>
              <dt>Analysis</dt>
              <dd>{t.analysis_method}</dd>
            </>
          )}

          <dt>File</dt>
          <dd>{t.file_name}</dd>

          <dt>Created</dt>
          <dd>{fmtDate(t.created_at)}</dd>

          <dt>Updated</dt>
          <dd>{fmtDate(t.updated_at)}</dd>
        </dl>

        <div className="actions">
          {t.file_url && (
            <a
              className="btn primary"
              href={t.file_url}
              target="_blank"
              rel="noreferrer"
            >
              Open Original PDF
            </a>
          )}

          <ConfirmButton label="Delete task" onConfirm={remove} />
        </div>

        <Notice>{err}</Notice>

        <p className="muted small">
          Deleting a task also removes its PDF from storage.
        </p>
      </section>

      {/* Live section subtasks (when decomposed across workers) */}
      {childTasks.length > 0 && (
        <section className="panel">
          <h2>
            Section Subtasks (
            {childTasks.filter((c) => c.status === "completed").length}/
            {childTasks.length} completed)
          </h2>
          <ul className="rows">
            {childTasks.map((sub) => (
              <li key={sub.id} className="row" data-status={sub.status}>
                <div className="row-main">
                  <strong className="row-title">
                    {sub.section_title || sub.title}
                  </strong>
                  <small className="muted">
                    Subtask #{sub.id} · Updated {fmtDate(sub.updated_at)}
                  </small>
                </div>
                <div className="row-side">
                  <StatusBadge status={sub.status} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Final execution result */}
      <section className="task-output panel" aria-label="Execution Result">
        <h2>Execution Result</h2>

        {t.execution?.status === "completed" && hasOutput ? (
          typeof output === "object" ? (
            <>
              {(output.combinedSummary || output.summary) && (
                <div className="output-section">
                  <h3>Summary</h3>
                  <p className="output-content">
                    {output.combinedSummary || output.summary}
                  </p>
                </div>
              )}
              {Array.isArray(output.sectionSummaries) &&
                output.sectionSummaries.map((section, index) => (
                  <div className="output-section" key={section.taskId || index}>
                    <h3>{section.sectionTitle || `Section ${index + 1}`}</h3>
                    <p className="output-content">{section.summary}</p>
                  </div>
                ))}
              {output.extractedText && (
                <div className="output-section">
                  <h3>Extracted text</h3>
                  <pre className="output-content">{output.extractedText}</pre>
                </div>
              )}
              {!output.combinedSummary &&
                !output.summary &&
                !output.extractedText &&
                !Array.isArray(output.sectionSummaries) && (
                  <pre className="output-content">
                    {JSON.stringify(output, null, 2)}
                  </pre>
                )}
            </>
          ) : (
            <pre className="output-content">{output}</pre>
          )
        ) : t.execution?.status === "failed" ? (
          <Notice>
            Execution failed: {t.execution.errorMessage || "Unknown error"}
          </Notice>
        ) : (
          <p className="muted">
            {t.status === "completed"
              ? "Task completed, but no execution result is available."
              : t.status === "failed"
                ? "Task failed before completing execution."
                : "Waiting for worker execution to complete..."}
          </p>
        )}
      </section>
    </div>
  );
}
