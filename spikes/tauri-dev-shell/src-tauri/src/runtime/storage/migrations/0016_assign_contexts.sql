ALTER TABLE turns ADD COLUMN context_id TEXT REFERENCES chat_contexts(id);

      CREATE INDEX idx_turns_context_id ON turns (context_id);
