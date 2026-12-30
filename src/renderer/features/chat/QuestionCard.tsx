import { useMemo, useState } from 'react';
import { Check, CircleHelp, Sparkles } from 'lucide-react';
import type { AgentQuestion, AgentQuestionOption } from '@shared/harness';
import { normalizeChoiceQuestions } from '@shared/questions';
import { Button, Card } from '@renderer/components/ui';

import {
  recommendationPrefix,
  choiceLabel,
  formatQuestionAnswers,
} from '@shared/questionAnswers';
function isRecommended(option: AgentQuestionOption): boolean {
  return (
    recommendationPrefix.test(option.label) ||
    [option.label, option.description].some(
      (text) => text && /\(recommended\)\s*[.!]?$/i.test(text),
    )
  );
}

function displayLabel(label: string): string {
  return label
    .replace(/\s*\(\s*recommended(?:[^)]*)\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function QuestionCard({
  questions,
  disabled = false,
  onSubmit,
}: {
  questions: AgentQuestion[];
  disabled?: boolean;
  onSubmit?: (answer: string) => void;
}): React.JSX.Element {
  const displayedQuestions = useMemo(
    () => normalizeChoiceQuestions(questions),
    [questions],
  );
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, string[]>>({});
  const [otherAnswers, setOtherAnswers] = useState<Record<number, string>>({});
  const [otherQuestions, setOtherQuestions] = useState<Set<number>>(
    () => new Set(),
  );

  const answerFor = (index: number): string[] =>
    otherQuestions.has(index)
      ? otherAnswers[index]?.trim()
        ? [otherAnswers[index].trim()]
        : []
      : (answers[index] ?? []);

  const answeredCount = displayedQuestions.filter(
    (_question, index) => answerFor(index).length > 0,
  ).length;
  const complete = answeredCount === displayedQuestions.length;
  const question = displayedQuestions[currentIndex]!;
  const answered = answerFor(currentIndex).length > 0;
  const firstQuestion = currentIndex === 0;
  const finalQuestion = currentIndex === displayedQuestions.length - 1;

  const submit = (): void => {
    if (!complete || !onSubmit) return;
    const answer = formatQuestionAnswers(
      displayedQuestions,
      displayedQuestions.map((item, index) => {
        const values = answerFor(index);
        return item.options?.length && !otherQuestions.has(index)
          ? {
              choices: values.map((value) =>
                item.options!.findIndex(
                  (option) => choiceLabel(option) === value,
                ),
              ),
            }
          : { text: values[0] ?? '' };
      }),
    );
    if (!answer) return;
    onSubmit(answer);
  };

  return (
    <Card
      data-testid="question-card"
      className="border-accent-border shadow-2"
      title={
        <span className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-accent-muted text-accent">
            <CircleHelp aria-hidden="true" size={15} strokeWidth={2.2} />
          </span>
          <span>Input needed</span>
        </span>
      }
      actions={
        displayedQuestions.length > 1 ? (
          <span
            className="rounded-full bg-bg-4 px-2 py-1 text-2xs font-medium text-fg-2"
            aria-live="polite"
          >
            Question {currentIndex + 1} of {displayedQuestions.length}
          </span>
        ) : undefined
      }
    >
      <div className="space-y-3 text-sm text-fg-2">
        {displayedQuestions.length > 1 ? (
          <div
            className="h-1 overflow-hidden rounded-full bg-bg-4"
            aria-hidden="true"
          >
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-base ease-out"
              style={{
                width: `${((currentIndex + 1) / displayedQuestions.length) * 100}%`,
              }}
            />
          </div>
        ) : null}
        <section
          key={question.id ?? currentIndex}
          className={`rounded-3 border p-4 transition-colors duration-fast ${
            answered
              ? 'border-accent-border bg-accent-muted'
              : 'border-border-1 bg-surface-panel'
          }`}
        >
          <div className="flex items-start gap-3">
            {displayedQuestions.length > 1 ? (
              <span
                className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  answered
                    ? 'bg-accent text-accent-fg'
                    : 'border border-border-2 bg-surface-well text-fg-3'
                }`}
                aria-hidden="true"
              >
                {answered ? (
                  <Check size={13} strokeWidth={3} />
                ) : (
                  currentIndex + 1
                )}
              </span>
            ) : null}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {question.header ? (
                  <span className="text-2xs font-semibold uppercase tracking-caps text-accent">
                    {question.header}
                  </span>
                ) : null}
                {question.options?.length ? (
                  <span className="text-2xs text-fg-3">
                    {question.multiSelect
                      ? 'Select all that apply'
                      : 'Select one'}
                  </span>
                ) : (
                  <span className="text-2xs text-fg-3">Write an answer</span>
                )}
              </div>
              <div className="mt-1 text-[15px] font-semibold leading-6 text-fg-1">
                {question.question}
              </div>
            </div>
          </div>

          {question.options && question.options.length > 0 ? (
            <div
              className="mt-3 space-y-2 pl-0 sm:pl-9"
              role="group"
              aria-label={question.question}
            >
              {question.options.map((option) => {
                const label = choiceLabel(option);
                const description =
                  label === option.description ? undefined : option.description;
                const selected =
                  !otherQuestions.has(currentIndex) &&
                  (answers[currentIndex]?.includes(label) ?? false);
                const recommended = isRecommended(option);
                return (
                  <button
                    type="button"
                    key={label}
                    aria-label={
                      description ? `${label} - ${description}` : label
                    }
                    disabled={disabled || !onSubmit}
                    aria-pressed={selected}
                    className={`group flex w-full items-start gap-3 rounded-3 border px-3 py-3 text-left transition-[border-color,background-color,box-shadow] duration-fast ease-out focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--focus-ring)] disabled:cursor-default disabled:opacity-60 ${
                      selected
                        ? 'border-accent bg-accent-muted shadow-[inset_3px_0_0_var(--accent)]'
                        : 'border-border-1 bg-surface-card enabled:hover:border-border-2 enabled:hover:bg-bg-4'
                    }`}
                    onClick={() => {
                      setOtherQuestions((current) => {
                        const next = new Set(current);
                        next.delete(currentIndex);
                        return next;
                      });
                      setAnswers((current) => {
                        const selectedAnswers = current[currentIndex] ?? [];
                        return {
                          ...current,
                          [currentIndex]: question.multiSelect
                            ? selectedAnswers.includes(label)
                              ? selectedAnswers.filter((item) => item !== label)
                              : [...selectedAnswers, label]
                            : [label],
                        };
                      });
                    }}
                  >
                    <span
                      className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center border ${
                        question.multiSelect ? 'rounded-1' : 'rounded-full'
                      } ${
                        selected
                          ? 'border-accent bg-accent text-accent-fg'
                          : 'border-border-2 bg-surface-well text-transparent group-enabled:group-hover:border-accent-border'
                      }`}
                      aria-hidden="true"
                    >
                      <Check size={12} strokeWidth={3} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 font-medium text-fg-1">
                        {displayLabel(label)}
                        {recommended ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-ok-muted px-2 py-0.5 text-2xs font-semibold text-ok">
                            <Sparkles aria-hidden="true" size={10} />
                            Recommended
                          </span>
                        ) : null}
                      </span>
                      {description ? (
                        <span className="mt-1 block text-xs leading-5 text-fg-2">
                          {description}
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                aria-label="Other"
                disabled={disabled || !onSubmit}
                aria-pressed={otherQuestions.has(currentIndex)}
                className={`group flex w-full items-center gap-3 rounded-3 border px-3 py-2.5 text-left text-sm transition-colors duration-fast focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--focus-ring)] disabled:cursor-default disabled:opacity-60 ${
                  otherQuestions.has(currentIndex)
                    ? 'border-accent bg-accent-muted text-fg-1'
                    : 'border-border-1 bg-surface-card text-fg-2 enabled:hover:border-border-2 enabled:hover:bg-bg-4 enabled:hover:text-fg-1'
                }`}
                onClick={() =>
                  setOtherQuestions((current) => {
                    const next = new Set(current);
                    next.add(currentIndex);
                    return next;
                  })
                }
              >
                <span
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center border ${
                    question.multiSelect ? 'rounded-1' : 'rounded-full'
                  } ${
                    otherQuestions.has(currentIndex)
                      ? 'border-accent bg-accent text-accent-fg'
                      : 'border-border-2 bg-surface-well text-transparent'
                  }`}
                  aria-hidden="true"
                >
                  <Check size={12} strokeWidth={3} />
                </span>
                Something else
              </button>

              {otherQuestions.has(currentIndex) ? (
                <textarea
                  maxLength={4096}
                  rows={2}
                  autoFocus
                  disabled={disabled}
                  placeholder="Type your answer…"
                  aria-label={`Other answer for ${question.question}`}
                  className="w-full resize-none rounded-2 border border-border-2 bg-surface-well px-3 py-2 text-sm leading-5 text-fg-1 outline-none placeholder:text-fg-3 focus:border-accent-border focus:shadow-[0_0_0_2px_var(--focus-ring)] disabled:opacity-60"
                  value={otherAnswers[currentIndex] ?? ''}
                  onChange={(event) =>
                    setOtherAnswers((current) => ({
                      ...current,
                      [currentIndex]: event.target.value,
                    }))
                  }
                />
              ) : null}
            </div>
          ) : onSubmit ? (
            <textarea
              maxLength={4096}
              rows={3}
              disabled={disabled}
              placeholder="Type your answer…"
              aria-label={question.question}
              className="mt-3 w-full resize-y rounded-2 border border-border-2 bg-surface-well px-3 py-2 text-sm leading-5 text-fg-1 outline-none placeholder:text-fg-3 focus:border-accent-border focus:shadow-[0_0_0_2px_var(--focus-ring)] disabled:opacity-60 sm:ml-9 sm:w-[calc(100%-2.25rem)]"
              value={answers[currentIndex]?.[0] ?? ''}
              onChange={(event) =>
                setAnswers((current) => ({
                  ...current,
                  [currentIndex]: event.target.value.trim()
                    ? [event.target.value]
                    : [],
                }))
              }
            />
          ) : null}
        </section>

        {onSubmit ? (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {!firstQuestion ? (
              <Button
                variant="ghost"
                size="md"
                disabled={disabled}
                data-testid="question-back"
                onClick={() => setCurrentIndex((index) => index - 1)}
              >
                Back
              </Button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-3">
              {!answered ? (
                <span className="text-xs text-fg-3">
                  {question.options?.length
                    ? 'Choose an option to continue'
                    : 'Write an answer to continue'}
                </span>
              ) : null}
              {finalQuestion ? (
                <Button
                  variant="primary"
                  size="md"
                  data-testid="question-submit"
                  disabled={disabled || !complete}
                  onClick={submit}
                >
                  Submit answer{displayedQuestions.length > 1 ? 's' : ''}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="md"
                  data-testid="question-next"
                  disabled={disabled || !answered}
                  onClick={() => setCurrentIndex((index) => index + 1)}
                >
                  Next
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
