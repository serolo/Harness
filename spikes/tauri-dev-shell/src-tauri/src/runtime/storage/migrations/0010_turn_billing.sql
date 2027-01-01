ALTER TABLE turns ADD COLUMN harness TEXT;
    ALTER TABLE turns ADD COLUMN model TEXT;
    ALTER TABLE turns ADD COLUMN cached_input_tokens INTEGER;
    ALTER TABLE turns ADD COLUMN cache_write_input_tokens INTEGER;
    ALTER TABLE turns ADD COLUMN cost_micros INTEGER;
    ALTER TABLE turns ADD COLUMN pricing_key TEXT;
    CREATE INDEX idx_turns_billing_month ON turns (started_at, reverted_at);
