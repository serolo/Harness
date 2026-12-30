import type { AgentQuestion } from './harness';

/**
 * Repair a common provider mistake where mutually-exclusive choices are emitted as
 * separate free-response "Decision 1", "Decision 2" questions. The same pure
 * normalization is used when ingesting new events and rendering persisted events.
 */
export function normalizeChoiceQuestions(
  questions: AgentQuestion[],
): AgentQuestion[] {
  const isChoiceBatch =
    questions.length >= 2 &&
    questions.length <= 3 &&
    questions.every(
      (question, index) =>
        question.multiSelect !== true &&
        (question.options?.length ?? 0) === 0 &&
        new RegExp(`^decision\\s+${index + 1}$`, 'i').test(
          question.header?.trim() ?? '',
        ) &&
        !question.question.includes('?'),
    );
  if (!isChoiceBatch) return questions;

  return [
    {
      header: 'Decision',
      question: 'Which option do you prefer?',
      multiSelect: false,
      options: questions.map(({ question }) => {
        const match = /^(.+?)\s+(?:--|—|–)\s+(.+)$/.exec(question.trim());
        return match
          ? { label: match[1].trim(), description: match[2].trim() }
          : { label: question.trim() };
      }),
    },
  ];
}
