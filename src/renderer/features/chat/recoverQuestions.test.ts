import { describe, expect, it } from 'vitest';
import { recoverQuestions } from './recoverQuestions';

describe('recoverQuestions', () => {
  it.each([
    '1. Resolve IDs.\n2. Run two requests.',
    '## Decisions\n1. Which branch?\n1. Which policy? (a) Skip (b) Log',
    '## Questions\n1. Which branch?\n2. Which policy? (a) Skip (c) Log',
    '## Questions\n1. Which branch?\n2. Which policy? (a) Skip',
    '## Decisions\n1. Use groupIds ?? defaults.\n2. Which policy? (a) Skip (b) Log',
    '~~~md\n## Decisions\n1. Which? (a) X (b) Y\n~~~',
  ])('keeps uncertain input in chat %#', (text) => {
    expect(recoverQuestions(text)).toBeNull();
  });
  it('keeps the closing instruction outside the final option', () => {
    const prompt = recoverQuestions(
      '## Decisions I need from you\n1. Which policy?\n- (a) **Recommended:** Skip it.\n- (b) Log it.\nReply with your choices or "recommended".',
    );
    expect(prompt?.questions[0].options).toEqual([
      { label: 'Recommended: Skip it.' },
      { label: 'Log it.' },
    ]);
    expect(prompt?.after).toBe('Reply with your choices or "recommended".');
  });
});
