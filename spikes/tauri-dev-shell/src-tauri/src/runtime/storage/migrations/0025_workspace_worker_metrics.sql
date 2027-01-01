CREATE INDEX IF NOT EXISTS idx_worker_invocations_workspace_created
        ON worker_invocations(workspace_id, created_at);
