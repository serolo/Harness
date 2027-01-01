CREATE TABLE checkpoints (
      id           TEXT PRIMARY KEY,                 -- UUIDv7
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      turn_id      TEXT NOT NULL REFERENCES turns(id),
      ref_name     TEXT NOT NULL,                     -- refs/checkpoints/<ws>/<idx>
      sha          TEXT NOT NULL,                     -- commit-tree SHA
      created_at   INTEGER NOT NULL                   -- epoch millis
    );

    CREATE TABLE diff_comments (
      id           TEXT PRIMARY KEY,                  -- UUIDv7
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      file_path    TEXT NOT NULL,
      line_start   INTEGER,                            -- NULL for a file-level comment
      line_end     INTEGER,                            -- NULL for a file-level comment
      side         TEXT,                               -- old|new, NULL for a file-level comment
      body         TEXT NOT NULL,
      state        TEXT NOT NULL,                      -- open|sent|resolved
      created_at   INTEGER NOT NULL                     -- epoch millis
    );

    CREATE TABLE todos (
      id           TEXT PRIMARY KEY,                  -- UUIDv7
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      body         TEXT NOT NULL,
      done         INTEGER NOT NULL,                   -- 0/1 — SQLite has no boolean
      source       TEXT NOT NULL,                       -- user|agent
      created_at   INTEGER NOT NULL,                    -- epoch millis
      updated_at   INTEGER NOT NULL                      -- epoch millis
    );

    CREATE INDEX idx_checkpoints_workspace_id
      ON checkpoints (workspace_id);

    CREATE INDEX idx_diff_comments_workspace_id
      ON diff_comments (workspace_id);

    CREATE INDEX idx_todos_workspace_id
      ON todos (workspace_id);

    ALTER TABLE turns ADD COLUMN reverted_at INTEGER; -- epoch millis, NULL unless reverted
