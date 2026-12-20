// Raw display order is significant. Sparse suffixes intentionally disagree
// with lexical order so sorting by ID cannot pass.
const order = [
  'slot-9',
  'slot-31',
  'slot-3',
  'slot-21',
  'slot-7',
  'slot-12',
  'slot-6',
  'slot-22',
];
const drafts = [
  '',
  '\ufeff\u00a0',
  ' \tTitle \n',
  '\u0085',
  'e\u0301',
  '\u2000🌗\u3000',
  '\ud83d',
  'Repeated',
  'Repeated',
  '\u2029边\u2028',
  'a'.repeat(256),
];
export const examples = Array.from({ length: 36 }, (_, i) => {
  const ids = order.slice(0, i % 9);
  const variant = Math.floor(i / 9);
  const closedId =
    [ids[0], ids[Math.floor(ids.length / 2)], ids.at(-1), 'gone'][variant] ??
    'absent';
  return {
    ids,
    activeId:
      ids.length === 0
        ? null
        : variant === 3 || i % 7 === 0
          ? ids[0]
          : closedId,
    remembered: [ids.at(-1) ?? null, 'removed', null, ids[1] ?? null][variant],
    createdId: 'fresh-' + i,
    closedId,
    draft: drafts[i % drafts.length],
  };
});
