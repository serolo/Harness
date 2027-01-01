CREATE TABLE scheduled_tasks (
      id            TEXT PRIMARY KEY,                 -- UUIDv7
      workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
      prompt        TEXT NOT NULL,
      model         TEXT,                             -- NULL = CLI default
      mode          TEXT,                             -- plan|default|auto_accept; NULL = settings default
      scheduled_at  INTEGER,                          -- epoch millis; NULL = untimed
      state         TEXT NOT NULL,                    -- pending|scheduled|queued|running|done|missed|error
      origin        TEXT NOT NULL,                    -- user|limit_resume
      turn_id       TEXT REFERENCES turns(id),        -- NULL until the task has run
      error_message TEXT,
      created_at    INTEGER NOT NULL,                 -- epoch millis
      updated_at    INTEGER NOT NULL                  -- epoch millis
    );

    CREATE INDEX idx_scheduled_tasks_workspace_id
      ON scheduled_tasks (workspace_id);

    CREATE INDEX idx_scheduled_tasks_due
      ON scheduled_tasks (state, scheduled_at);
