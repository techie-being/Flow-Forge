-- Default worker seed matching server/src/worker/workerManager.js (dbId 1 and 2)

INSERT INTO workers (id, name, worker_type, status, max_concurrent_tasks, capabilities)
VALUES
    (1, 'Node Worker 1', 'node', 'offline', 2, '["pdf_processing", "ai_processing"]'::jsonb),
    (2, 'Node Worker 2', 'node', 'offline', 2, '["pdf_processing", "ai_processing"]'::jsonb)
ON CONFLICT (id) DO NOTHING;

SELECT setval(
    pg_get_serial_sequence('workers', 'id'),
    COALESCE((SELECT MAX(id) FROM workers), 1),
    true
);
