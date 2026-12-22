/** Replace complete source values, longest first, keeping literal separators. */
export function learnNamePattern(
  name: string,
  values: Record<string, string>,
): string | undefined {
  if (name.length > 512 || /[{}]/.test(name)) return undefined;
  const tokens = Object.entries(values)
    .filter(([, value]) => value !== '' && value.length <= name.length)
    .sort((a, b) => b[1].length - a[1].length);
  if (tokens.length === 0) return undefined;
  const escaped = tokens.map(([, value]) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  );
  const pattern = new RegExp(
    `(?<![a-zA-Z0-9])(?:${escaped.join('|')})(?![a-zA-Z0-9])`,
    'g',
  );
  const slots = new Map(tokens.map(([slot, value]) => [value, `{${slot}}`]));
  const template = name.replace(pattern, (value) => slots.get(value) ?? value);
  return template === name ? undefined : template;
}
