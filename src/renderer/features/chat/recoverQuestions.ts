import type { AgentQuestion } from '@shared/harness';

/**
 * Headless agent CLIs sometimes replace an unavailable interaction tool with this
 * explanatory prefix. Keep the implementation detail out of chat and turn the actual
 * question into the same resumable UI used by native structured question events.
 */
function directQuestionFallback(text: string): string | null {
  const match =
    /(?:(?:AskUserQuestion|request_user_input)\s+(?:isn't|is not)\s+available here,\s*(?:so\s+)?I(?:'ll| will)\s+just ask directly|(?:the\s+)?structured-question tool is disabled this session,\s*so I(?:'ll| will) ask in text)\s*(?:[.:—–-]\s*)?([\s\S]+)/i.exec(
      text,
    );
  return match?.[1]?.trim() || null;
}

function cleanQuestionText(text: string): string {
  return text
    .replace(/^\s*\d+\.\s*/, '')
    .replace(/\*+/g, '')
    .replace(/^\s*[-–—]\s*/, '')
    .replace(/\s*[-–—]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function optionFromProse(
  raw: string,
): { label: string; description?: string } | null {
  const trimmed = raw.trim().replace(/^[-–—]\s*/, '');
  if (trimmed === '') return null;

  const recommendation = /^\**recommended\s*:\**\s*(.*)$/is.exec(trimmed);
  if (recommendation) {
    const choice = cleanQuestionText(recommendation[1]);
    return choice ? { label: `Recommended: ${choice}` } : null;
  }

  const boldEnd = trimmed.indexOf('**');
  let rawLabel = '';
  let rawDescription = '';
  if (boldEnd > 0) {
    rawLabel = trimmed.slice(0, boldEnd);
    rawDescription = trimmed.slice(boldEnd + 2);
  } else {
    const divider = /\s+[—–]\s+/.exec(trimmed);
    if (divider?.index !== undefined) {
      rawLabel = trimmed.slice(0, divider.index);
      rawDescription = trimmed.slice(divider.index + divider[0].length);
    } else {
      rawLabel = trimmed;
    }
  }

  const label = cleanQuestionText(rawLabel);
  const description = cleanQuestionText(rawDescription);
  if (label === '') return null;
  return {
    label,
    ...(description ? { description } : {}),
  };
}

function trailingChoicePromptIndex(lines: string[]): number {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (/^would you prefer\s*:\s*$/i.test(cleanQuestionText(lines[index]))) {
      return index;
    }
  }
  return -1;
}

/** Prefer an explicit final A/B choice over numbered analysis earlier in the message. */
function trailingLetteredChoice(text: string): AgentQuestion[] | null {
  const lines = text.split('\n');
  const questionIndex = trailingChoicePromptIndex(lines);
  if (questionIndex < 0) return null;

  const options = lines.slice(questionIndex + 1).flatMap((line) => {
    const match = /^\s*(?:[-*]\s*)?\*{0,2}\(([a-z])\)\*{0,2}\s*(.+)$/i.exec(
      line,
    );
    if (!match) return [];
    const option = optionFromProse(match[2]);
    return option ? [option] : [];
  });
  if (options.length < 2) return null;

  return [
    {
      header: 'Decision',
      question: 'Which option do you prefer?',
      multiSelect: false,
      options,
    },
  ];
}

/**
 * Models occasionally serialize a whole questionnaire onto one Markdown line. Split
 * numbered decisions first, then recover their lettered options. Requiring at least
 * one decision with two options avoids turning ordinary numbered prose into a form.
 */
function numberedQuestions(text: string): AgentQuestion[] | null {
  // Mid-sentence numbers such as "Phase 1." are never multiline list markers.
  const marker = !text.includes('\n')
    ? /(?:^|\s)\*{0,2}(\d{1,2})\.\s+/g
    : /^[ \t]*\*{0,2}(\d{1,2})\.[ \t]+/gm;
  const matches = [...text.matchAll(marker)];
  if (
    !matches.length ||
    matches.length > 12 ||
    matches.some((match, i) => Number(match[1]) !== i + 1)
  )
    return null;

  const questions: AgentQuestion[] = [];
  for (const [index, match] of matches.entries()) {
    const start = (match.index ?? 0) + match[0].length;
    const end = matches[index + 1]?.index ?? text.length;
    const body = text.slice(start, end).trim();
    const optionMarker = /(?:^|\s)-?\s*\*{0,2}\(([a-z])\)\s*/gi;
    const optionMatches = [...body.matchAll(optionMarker)];
    if (
      optionMatches.length > 8 ||
      optionMatches.some(
        (m, i) => m[1].toLowerCase() !== String.fromCharCode(97 + i),
      )
    )
      return null;
    const preludeEnd = optionMatches[0]?.index ?? body.length;
    const question = cleanQuestionText(body.slice(0, preludeEnd));
    const options = optionMatches
      .map((optionMatch, optionIndex) => {
        const optionStart = (optionMatch.index ?? 0) + optionMatch[0].length;
        const optionEnd = optionMatches[optionIndex + 1]?.index ?? body.length;
        return optionFromProse(body.slice(optionStart, optionEnd));
      })
      .filter(
        (option): option is { label: string; description?: string } =>
          option !== null,
      );

    if (
      !question ||
      options.length !== optionMatches.length ||
      options.length === 1 ||
      (!options.length && !/[^?\s]\?(?:\s|$)/.test(question))
    )
      return null;
    questions.push({
      id: `prose-question-${match[1]}`,
      header: `Decision ${match[1]}`,
      question,
      ...(options.length >= 2 ? { options } : {}),
    });
  }
  return questions.some((q) => q.options) ? questions : null;
}

// Legacy format numbers the answers themselves and may add a scope question.
function outcomeQuestions(text: string): AgentQuestion[] | null {
  const lines = text.split('\n');
  const question = cleanQuestionText(lines[0]);
  if (!question.endsWith('?')) return null;

  const options: Array<{ label: string; description?: string }> = [];
  let current: { label: string; description: string } | null = null;
  let scopeQuestion = '';

  const flushOption = (): void => {
    if (!current) return;
    options.push({
      label: current.label,
      ...(cleanQuestionText(current.description)
        ? { description: cleanQuestionText(current.description) }
        : {}),
    });
    current = null;
  };

  for (const line of lines.slice(1)) {
    const cleanedLine = cleanQuestionText(line);
    const option = /^\s*(?:\d+\.\s*)?\(([a-z])\)\s*(.*)$/i.exec(line);
    if (option) {
      flushOption();
      if (
        option[1].toLowerCase() !== String.fromCharCode(97 + options.length) ||
        !option[2].trim()
      )
        return null;
      current = {
        label: option[1].toLowerCase(),
        description: option[2],
      };
      continue;
    }
    if (/^scope check\s*:/i.test(cleanedLine)) {
      flushOption();
      scopeQuestion = cleanedLine.replace(/^scope check\s*:\s*/i, '');
      continue;
    }
    // A second numbered prompt belongs to the decision parser, never to an option.
    if (/^\s*\d+\./.test(line)) return null;
    if (scopeQuestion) {
      if (!/\btell me\b/i.test(line)) scopeQuestion += ` ${line}`;
      continue;
    }
    if (current && line.trim() !== '' && !/\btell me\b/i.test(line)) {
      current.description += ` ${line}`;
    }
  }
  flushOption();

  if (options.length < 2) return null;
  const questions: AgentQuestion[] = [
    {
      header: 'Outcome',
      question,
      options,
    },
  ];
  const cleanedScope = cleanQuestionText(scopeQuestion);
  if (cleanedScope.includes('?')) {
    questions.push({
      header: 'Scope',
      question: cleanedScope.slice(0, cleanedScope.indexOf('?') + 1),
    });
  }
  return questions;
}

interface RecoveredPrompt {
  before: string;
  questions: AgentQuestion[];
  after: string;
}

/** Recover only an identifiable prompt. Keep surrounding Markdown in the transcript. */
export function recoverQuestions(message: string): RecoveredPrompt | null {
  const direct = directQuestionFallback(message);
  const text = (direct ?? message).trim();
  if (/^\s*(?:```|~~~)/m.test(text)) return null;
  const lines = text.split('\n');
  const trailing = trailingChoicePromptIndex(lines);
  const heading = lines.findIndex((line) =>
    /^(?:#{1,6}\s+)?(?:decisions|questions)(?: (?:i need from you|for you|to answer))?:?$/i.test(
      line.replace(/\*\*/g, '').trim(),
    ),
  );
  // The older Outcome/Scope layout numbers each option as a separate list item.
  const outcome = lines.findIndex(
    (line, index) =>
      cleanQuestionText(line).endsWith('?') &&
      /^\s*(?:\d+\.\s*)?\(a\)\s+/i.test(lines[index + 1] ?? ''),
  );
  const startsWithQuestion = /^\*{0,2}1\.\s+[^\n]*[^?\s]\?(?:\s|$)/.test(text);
  let start = startsWithQuestion ? 0 : Math.max(0, outcome);
  if (heading >= 0) start = heading + 1;
  if (trailing >= 0) start = trailing;
  const end = lines.findIndex(
    (line, i) =>
      i >= start &&
      /^\s*(?:#{1,6}\s|(?:reply with|let me know|tell me)\b)/i.test(line),
  );
  const section = lines
    .slice(start, end < 0 ? undefined : end)
    .join('\n')
    .trim();
  const before = lines
    .slice(0, heading >= 0 && trailing < 0 ? heading : start)
    .join('\n')
    .trim();
  const after = end < 0 ? '' : lines.slice(end).join('\n').trim();
  let questions: AgentQuestion[] | null = null;
  if (trailing >= 0) {
    questions = trailingLetteredChoice(section);
  } else {
    if (heading >= 0 || direct || startsWithQuestion) {
      questions = numberedQuestions(section);
    }
    if (!questions && outcome === start) {
      questions = outcomeQuestions(section);
    }
    if (
      !questions &&
      direct &&
      !section.includes('\n') &&
      !/\d+\.\s/.test(section) &&
      section.endsWith('?')
    ) {
      questions = [{ question: cleanQuestionText(section) }];
    }
  }
  return questions ? { before, questions, after } : null;
}
