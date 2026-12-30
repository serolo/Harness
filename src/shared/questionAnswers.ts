import type { AgentEvent, AgentQuestion, AgentQuestionOption } from './harness';
import { normalizeChoiceQuestions } from './questions';
import { recoverQuestions } from './recoverQuestions';
import { visibleModelText } from './visibleChatText';

export const recommendationPrefix = /^recommended\s*:\s*/i;
export function choiceLabel(option: AgentQuestionOption) {
  const label = option.label.replace(recommendationPrefix, '').trim();
  return label || option.description?.trim() || option.label;
}

// Only a conversational request can be exposed to an automation client.
// Security and sign-in prompts must remain a separate human interaction.
const sensitive =
  /\b(?:approv(?:e|al|ing)|authori[zs](?:e|ation)|permission[s]?|security|auth(?:enticate|entication)?|oauth|sign[ -]?in|log[ -]?in|password|passphrase|token|secret|private key|api key|verification code|2fa|mfa|credentials?|allow|grant|consent|access request|trust (?:this|the)|confirm (?:execution|access)|bypass|sudo|otp|one.time code|passcode|can i (?:run|execute|proceed)|may i (?:run|execute|proceed))\b/i;
export function conversationalQuestions(
  events: readonly AgentEvent[],
  includeInferred = false,
  audience: 'desktop' | 'automation' = 'automation',
) {
  const external = audience === 'automation';
  if (external && events.some((e) => e.kind === 'permission_request')) return;
  const explicit = events.filter((e) => e.kind === 'question_request');
  const inferred = explicit.length === 0;
  if (inferred && !includeInferred) return;
  let questions = explicit.at(-1)?.questions ?? [];
  if (external || inferred) {
    // Recorder text deltas may be split across several rows.
    let last = '';
    for (const event of events) {
      if (event.kind === 'text') last += event.delta;
      else if (event.kind === 'tool_use' || event.kind === 'user_message')
        last = '';
    }
    const text = visibleModelText(last);
    if (text.length > 65536 || (external && sensitive.test(text))) return;
    if (inferred) questions = recoverQuestions(text)?.questions ?? [];
  }
  if (
    !questions.length ||
    (external && sensitive.test(JSON.stringify(questions)))
  )
    return;
  return { inferred, questions: normalizeChoiceQuestions(questions) };
}

export type QuestionAnswer = { choices: number[] } | { text: string };
export function formatQuestionAnswers(
  items: AgentQuestion[],
  answers: QuestionAnswer[],
): string | undefined {
  if (!items.length || items.length !== answers.length) return;
  const replies: string[] = [];
  for (const [index, item] of items.entries()) {
    const answer = answers[index]!;
    let value: string;
    if ('choices' in answer) {
      if (
        !answer.choices.length ||
        (!item.multiSelect && answer.choices.length !== 1) ||
        new Set(answer.choices).size !== answer.choices.length
      )
        return;
      const labels: string[] = [];
      for (const n of answer.choices) {
        const option = item.options?.[n];
        if (!Number.isInteger(n) || !option) return;
        labels.push(choiceLabel(option));
      }
      value = labels.join(', ');
    } else {
      if (
        answer.text.length > 4096 ||
        /\p{Cc}/u.test(answer.text.replace(/[\t\r\n]/g, ''))
      )
        return;
      value = answer.text.trim();
    }
    if (!value.trim()) return;
    replies.push(
      items.length === 1 ? value : `${item.header ?? item.question}: ${value}`,
    );
  }
  return replies.join('\n');
}
