import type { Migration } from './index';

// Additive only. Older versions ignore this table. Preserve it during rollback
// to retain one-shot answer claims. No answer text or provider credentials.
export const migration0029QuestionAnswers: Migration = {
  version: 29,
  isApplied: (db) =>
    Boolean(
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='question_answers'",
        )
        .get(),
    ),
  up(db) {
    db.exec(`CREATE TABLE question_answers (
 source_turn_id TEXT PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE,
 question_id TEXT NOT NULL UNIQUE,
 follow_up_turn_id TEXT
 )`);
  },
};
