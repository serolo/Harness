CREATE TABLE chat_contexts (
        id                 TEXT PRIMARY KEY,                 -- UUIDv7
        workspace_id       TEXT NOT NULL REFERENCES workspaces(id),
        label              TEXT NOT NULL,
        initial_session_id TEXT,                             -- NULL = fresh session (no resume)
        position           INTEGER NOT NULL,                 -- 0-based tab order
        created_at         INTEGER NOT NULL                  -- epoch millis
      );

      CREATE INDEX idx_chat_contexts_workspace_id
        ON chat_contexts (workspace_id);
