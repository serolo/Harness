import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';

// GitHub's Atom feed contains HTML. Parse offline and retain only bounded text.
// Never pass markup, link targets or image sources to the renderer.
export function releaseNotesOf(info: unknown): string | undefined {
  if (!info || typeof info !== 'object' || !('releaseNotes' in info)) return;
  const notes = info.releaseNotes;
  const raw: unknown = Array.isArray(notes)
    ? notes
        .slice(0, 100)
        .find(
          (entry) =>
            entry && 'version' in info && entry.version === info.version,
        )?.note
    : notes;
  if (typeof raw !== 'string' || !raw.trim()) return;

  const root = parseFragment(raw.slice(0, 16384));
  const parts: string[] = [];
  function visit(
    node: DefaultTreeAdapterMap['childNode'],
    depth: number,
  ): void {
    if (depth > 32) return;
    if ('value' in node) {
      parts.push(node.value);
      return;
    }
    if (!('tagName' in node)) return;
    if (
      ['script', 'style', 'template', 'svg', 'iframe', 'noscript'].includes(
        node.tagName,
      )
    )
      return;
    const block = /^(li|p|br|div|h[1-6])$/.test(node.tagName);
    if (block) parts.push('\n');
    for (const child of node.childNodes) visit(child, depth + 1);
    if (block) parts.push('\n');
  }
  for (const child of root.childNodes) visit(child, 0);
  const lines = parts
    .join('')
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .replace(/^(?:[-*+•]|\d+[.)]|#{1,6})\s+/, '')
        .trim(),
    )
    .filter(
      (line) =>
        line &&
        !/^(?:what[’']s (?:new|changed)|changes|release notes|full changelog)\s*:?$/i.test(
          line,
        ),
    )
    .filter(
      (line) =>
        !/https?:\/\/|authorization:|bearer\s|[?&](?:token|signature)=|\/(?:Users|home|private|tmp)\//i.test(
          line,
        ),
    )
    .slice(0, 40);
  return lines.join('\n').slice(0, 6000) || undefined;
}
