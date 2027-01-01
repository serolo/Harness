CREATE TABLE integrations (
      id            TEXT PRIMARY KEY,            -- UUIDv7
      kind          TEXT NOT NULL,              -- github|linear
      account_label TEXT,                        -- human login label, nullable
      token_ref     TEXT NOT NULL,              -- safeStorage ciphertext file id — NEVER the raw token
      created_at    INTEGER NOT NULL             -- epoch millis
    );

    CREATE INDEX idx_integrations_kind
      ON integrations (kind);
