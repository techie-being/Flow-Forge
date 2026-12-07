import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/api.js";
import { ConfirmButton, Loading, Notice, StatusBadge, fmtDate, useLoad } from "../components/ui.jsx";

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
  const [showOutput, setShowOutput] = useState(false);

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
        <p><Link to="/tasks">← All tasks</Link></p>
        <Notice>{error.status === 404 ? "This task doesn't exist or isn't yours." : error.message}</Notice>
      </div>
    );
  }

  async function remove() {
    setErr("");
    try { await api.deleteTask(t.id); nav("/tasks", { replace: true }); }
    catch (e) { setErr(e.message); throw e; }
  }

  const output = getOutput(t.execution?.result);
  const hasOutput = output != null && output !== "";

  return (
    <div className="page">
      <p><Link to="/tasks">← All tasks</Link></p>
      <header className="page-head">
        <h1>{t.title || t.file_name}</h1>
        <StatusBadge status={t.status} />
      </header>
      <section className="panel">
        <p className="lead">{t.description}</p>
        <dl className="facts">
          <dt>Task ID</dt><dd>{t.id}</dd>
          <dt>Type</dt><dd>{t.task_type}</dd>
          <dt>Priority</dt><dd>{t.priority}</dd>
          <dt>File</dt><dd>{t.file_name}</dd>
          <dt>Created</dt><dd>{fmtDate(t.created_at)}</dd>
          <dt>Updated</dt><dd>{fmtDate(t.updated_at)}</dd>
        </dl>
        <div className="actions">
          {t.file_url && <a className="btn primary" href={t.file_url} target="_blank" rel="noreferrer">Open PDF</a>}
          {t.execution?.status === "completed" && hasOutput && (
            <button
              className="btn"
              type="button"
              aria-expanded={showOutput}
              aria-controls="task-output"
              onClick={() => setShowOutput((shown) => !shown)}
            >
              {showOutput ? "Hide processed output" : "View processed output"}
            </button>
          )}
          <ConfirmButton label="Delete task" onConfirm={remove} />
        </div>
        {t.status === "completed" && !hasOutput && (
          <Notice kind="warn">Processing completed, but no output was returned.</Notice>
        )}
        {showOutput && hasOutput && (
          <section className="task-output panel" id="task-output" aria-label="Processed task output">
            <h2>Processed output</h2>
            {typeof output === "object" ? (
              <>
                {output.summary && (
                  <div className="output-section">
                    <h3>Summary</h3>
                    <p className="output-content">{output.summary}</p>
                  </div>
                )}
                {Array.isArray(output.sectionSummaries) && output.sectionSummaries.map((section, index) => (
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
                {!output.summary && !output.extractedText && !Array.isArray(output.sectionSummaries) && (
                  <pre className="output-content">{JSON.stringify(output, null, 2)}</pre>
                )}
              </>
            ) : (
              <pre className="output-content">{output}</pre>
            )}
          </section>
        )}
        <Notice>{err}</Notice>
        <p className="muted small">Deleting a task also removes its PDF from storage.</p>
      </section>
    </div>
  );
}
