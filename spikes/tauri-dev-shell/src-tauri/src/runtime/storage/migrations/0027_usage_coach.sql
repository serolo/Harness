CREATE TABLE IF NOT EXISTS usage_coach_preferences (
        fingerprint TEXT PRIMARY KEY CHECK(length(fingerprint) BETWEEN 8 AND 128),
        scope_kind TEXT NOT NULL CHECK(scope_kind IN ('all', 'project', 'workspace')),
        scope_id TEXT NOT NULL CHECK(length(scope_id) <= 128),
        rule_id TEXT NOT NULL CHECK(length(rule_id) BETWEEN 1 AND 96),
        target_key TEXT NOT NULL CHECK(length(target_key) BETWEEN 1 AND 192),
        evidence_digest TEXT NOT NULL CHECK(length(evidence_digest) BETWEEN 16 AND 128),
        pricing_version TEXT NOT NULL CHECK(length(pricing_version) BETWEEN 1 AND 128),
        disposition TEXT NOT NULL CHECK(disposition IN ('dismissed', 'snoozed')),
        snoozed_until INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_coach_preferences_scope
        ON usage_coach_preferences(scope_kind, scope_id, updated_at);

      CREATE TABLE IF NOT EXISTS usage_coach_explanations (
        fingerprint TEXT PRIMARY KEY CHECK(length(fingerprint) BETWEEN 8 AND 128),
        summary TEXT NOT NULL CHECK(length(summary) BETWEEN 1 AND 600),
        caveat TEXT NOT NULL CHECK(length(caveat) BETWEEN 1 AND 240),
        provider TEXT NOT NULL CHECK(provider IN ('claude_code', 'codex', 'cursor')),
        model TEXT CHECK(model IS NULL OR length(model) BETWEEN 1 AND 128),
        evidence_digest TEXT NOT NULL CHECK(length(evidence_digest) BETWEEN 16 AND 128),
        pricing_version TEXT NOT NULL CHECK(length(pricing_version) BETWEEN 1 AND 128),
        status TEXT NOT NULL CHECK(status IN ('succeeded', 'failed', 'cancelled', 'timed_out')),
        input_tokens INTEGER CHECK(input_tokens IS NULL OR input_tokens >= 0),
        output_tokens INTEGER CHECK(output_tokens IS NULL OR output_tokens >= 0),
        cost_micros INTEGER CHECK(cost_micros IS NULL OR cost_micros >= 0),
        generated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_coach_explanations_generated
        ON usage_coach_explanations(generated_at);
