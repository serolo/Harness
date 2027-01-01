CREATE TABLE turns (
      id            TEXT PRIMARY KEY,                     -- UUIDv7
      workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
      idx           INTEGER NOT NULL,                     -- 0-based ordinal within the workspace
      status        TEXT NOT NULL,                        -- streaming|completed|interrupted|error
      session_id    TEXT,                                 -- harness resume handle, NULL until known
      mode          TEXT,                                 -- plan|default|auto_accept
      started_at    INTEGER NOT NULL,                     -- epoch millis
      ended_at      INTEGER,                              -- epoch millis, NULL while streaming
      input_tokens  INTEGER,                              -- usage at turn end, NULL until reported
      output_tokens INTEGER
    );

    CREATE TABLE events (
      id           TEXT PRIMARY KEY,                      -- UUIDv7
      turn_id      TEXT NOT NULL REFERENCES turns(id),
      kind         TEXT NOT NULL,                         -- AgentEvent.kind — NOT narrowed (forward-compat)
      payload_json TEXT NOT NULL,                         -- JSON.stringify(AgentEvent) — opaque round-trip
      ts           INTEGER NOT NULL                       -- epoch millis
    );

    CREATE INDEX idx_events_turn_id
      ON events (turn_id);

    CREATE UNIQUE INDEX uidx_turns_workspace_idx
      ON turns (workspace_id, idx);
