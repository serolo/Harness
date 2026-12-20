// Independently authored inputs. Never include these in reference recording.
// Only the pure display helper sees JS-specific whitespace, including U+0085.
// Admission of a raw IPC label is tested separately.
const drafts = [
  '  同じ名前  ',
  '\ufeff\u00a0',
  '  e\u0301  ',
  '\u2003🦉\u3000',
  '🪴'.repeat(64),
  '\u0085x\u0085',
  '',
  '  👨‍👩‍👧  ',
];
const order = [41, 6, 18, 27, 2, 15, 85];
export const heldOut = Array.from({ length: 40 }, (_, index) => {
  const ids = order
    .slice(0, index % 8)
    .map((slot) => 'unseen-' + index + '-' + slot);
  const variant = Math.floor(index / 8);
  const closedId =
    [ids[0], ids.at(-1), ids[1], ids[0], undefined][variant] ??
    'already-closed';
  const activeId =
    variant === 3
      ? (ids.at(-1) ?? null)
      : variant === 4
        ? null
        : ids.includes(closedId)
          ? closedId
          : (ids[0] ?? null);
  return {
    ids,
    activeId,
    closedId,
    remembered:
      variant === 1 ? 'absent' : variant === 2 ? null : (ids.at(-1) ?? null),
    createdId: 'insert-' + index,
    draft: drafts[(index + variant) % drafts.length],
  };
});
