// Minimal, SAFE markdown renderer for agent transcript text (plan Open Decision D3).
//
// Phase 2 deliberately avoids a markdown dependency (react-markdown/remark) to keep the
// sandboxed renderer's supply chain small. This renders a useful subset — paragraphs,
// fenced code blocks, inline code, bold, italic, links, and simple lists — by building
// REACT ELEMENTS (never `dangerouslySetInnerHTML`), so agent output can never inject
// HTML/script. Link hrefs are restricted to http/https/mailto (no `javascript:`).
//
// Fenced code renders in a styled <pre>; syntax highlighting via `shiki` (already a dep)
// is a deferred enhancement — SEAM: swap <CodeBlock> for an async shiki-highlighted
// variant when richer code display is wanted.

import React from 'react';
import { invoke } from '@renderer/ipc';
import { FileReferencePill } from './FileReferencePill';

export interface MarkdownProps {
  text: string;
  onOpenFile?: (path: string) => void;
  leadingInlineSubstitution?: {
    text: string;
    replacement: React.ReactNode;
  };
}

interface InlineSubstitutionContext {
  pending: boolean;
  text: string;
  replacement: React.ReactNode;
}

/** Render agent markdown text as safe React elements. */
export function Markdown({
  text,
  onOpenFile,
  leadingInlineSubstitution,
}: MarkdownProps): React.JSX.Element {
  const substitution = leadingInlineSubstitution
    ? { ...leadingInlineSubstitution, pending: true }
    : undefined;
  return <>{renderBlocks(text, onOpenFile, substitution)}</>;
}

/** Split into fenced-code vs prose blocks, preserving order. */
function renderBlocks(
  text: string,
  onOpenFile?: (path: string) => void,
  substitution?: InlineSubstitutionContext,
): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  // Split on fenced code blocks: ```lang\n...\n```
  const fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = fenceRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push(
        ...renderProse(
          text.slice(lastIndex, match.index),
          key,
          onOpenFile,
          substitution,
        ),
      );
      key += 1;
    }
    out.push(<CodeBlock key={`code-${key}`} code={match[2]} />);
    key += 1;
    lastIndex = fenceRe.lastIndex;
  }
  if (lastIndex < text.length) {
    out.push(
      ...renderProse(text.slice(lastIndex), key, onOpenFile, substitution),
    );
  }
  return out;
}

/** A fenced code block (plain, monospace; shiki highlighting is a deferred seam). */
function CodeBlock({ code }: { code: string }): React.JSX.Element {
  return (
    <pre
      className="my-3 overflow-x-auto rounded-3 border border-border-1 bg-surface-well p-3 font-mono text-sm leading-6 text-fg-1"
      data-testid="code-block"
    >
      <code>{code.replace(/\n$/, '')}</code>
    </pre>
  );
}

/** Render a prose region as line-oriented Markdown blocks. */
function renderProse(
  prose: string,
  baseKey: number,
  onOpenFile?: (path: string) => void,
  substitution?: InlineSubstitutionContext,
): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const lines = prose.split('\n');
  let index = 0;
  let key = baseKey;

  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === '') {
      index += 1;
      continue;
    }

    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line.trim());
    if (heading) {
      const level = heading[1].length;
      const className =
        level === 1
          ? 'mb-3 mt-5 text-xl font-bold leading-tight text-fg-1'
          : level === 2
            ? 'mb-2 mt-5 text-[18px] font-bold leading-tight text-fg-1'
            : 'mb-2 mt-4 text-[16px] font-semibold leading-snug text-fg-1';
      out.push(
        React.createElement(
          `h${level}`,
          { key: `${baseKey}-h-${key}`, className },
          renderInline(heading[2], onOpenFile, substitution),
        ),
      );
      key += 1;
      index += 1;
      continue;
    }

    const listMatch = /^\s*([-*+]|\d+\.)\s+(.+)$/.exec(line);
    if (listMatch) {
      const ordered = /^\d+\.$/.test(listMatch[1]);
      const items: React.ReactNode[] = [];
      while (index < lines.length) {
        const item = /^\s*([-*+]|\d+\.)\s+(.+)$/.exec(lines[index]);
        if (!item || /^\d+\.$/.test(item[1]) !== ordered) break;
        items.push(
          <li key={items.length}>
            {renderInline(item[2], onOpenFile, substitution)}
          </li>,
        );
        index += 1;
      }
      out.push(
        ordered ? (
          <ol
            key={`${baseKey}-ol-${key}`}
            start={Number.parseInt(listMatch[1], 10)}
            className="my-3 list-decimal space-y-1.5 pl-6 text-md leading-relaxed text-fg-1"
          >
            {items}
          </ol>
        ) : (
          <ul
            key={`${baseKey}-ul-${key}`}
            className="my-3 list-disc space-y-1.5 pl-6 text-md leading-relaxed text-fg-1"
          >
            {items}
          </ul>
        ),
      );
      key += 1;
      continue;
    }

    if (
      line.includes('|') &&
      index + 1 < lines.length &&
      isTableDivider(lines[index + 1])
    ) {
      const headers = tableCells(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].includes('|')) {
        rows.push(tableCells(lines[index]));
        index += 1;
      }
      out.push(
        <div
          key={`${baseKey}-table-${key}`}
          className="my-4 overflow-x-auto rounded-2 border border-border-1"
        >
          <table className="w-full border-collapse text-left text-sm text-fg-1">
            <thead className="bg-bg-3">
              <tr>
                {headers.map((cell, cellIndex) => (
                  <th
                    key={cellIndex}
                    className="border-b border-border-1 px-3 py-2 font-semibold"
                  >
                    {renderInline(cell, onOpenFile, substitution)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr
                  key={rowIndex}
                  className="border-b border-border-1 last:border-0"
                >
                  {headers.map((_, cellIndex) => (
                    <td key={cellIndex} className="px-3 py-2 align-top">
                      {renderInline(
                        row[cellIndex] ?? '',
                        onOpenFile,
                        substitution,
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      key += 1;
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() !== '') {
      if (
        paragraph.length > 0 &&
        (/^(#{1,6})\s+/.test(lines[index].trim()) ||
          /^\s*([-*+]|\d+\.)\s+/.test(lines[index]))
      ) {
        break;
      }
      paragraph.push(lines[index]);
      index += 1;
    }
    out.push(
      <p
        key={`${baseKey}-p-${key}`}
        className="my-3 whitespace-pre-wrap text-md leading-relaxed text-fg-1"
      >
        {renderInline(paragraph.join('\n'), onOpenFile, substitution)}
      </p>,
    );
    key += 1;
  }

  return out;
}

function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableDivider(line: string): boolean {
  const cells = tableCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

/**
 * Inline tokenizer for `code`, **bold**, *italic*, and [text](href). Emits React nodes;
 * text content is escaped by React, so no HTML injection is possible.
 */
function renderInline(
  text: string,
  onOpenFile?: (path: string) => void,
  substitution?: InlineSubstitutionContext,
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Order matters: inline code first (its contents are literal), then link, bold, italic.
  const re = /(`[^`]+`)|(\[[^\]]+\]\([^)\s]+\))|(\*\*[^*]+\*\*)|(\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(
        ...renderPlainText(
          text.slice(lastIndex, match.index),
          key,
          onOpenFile,
          substitution,
        ),
      );
    }
    const token = match[0];
    if (token.startsWith('`')) {
      nodes.push(renderInlineCode(token.slice(1, -1), key, onOpenFile));
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      if (linkMatch) {
        const href = safeHref(linkMatch[2]);
        const filePath = fileReferenceFromText(linkMatch[2], {
          allowBareFile: true,
        });
        nodes.push(
          href ? (
            <a
              key={key}
              href={href}
              className="text-link underline hover:text-link-hover"
              onClick={(event) => {
                // Electron owns navigation: keep agent-authored links out of an in-app
                // BrowserWindow and let main validate before asking the OS to open them.
                event.preventDefault();
                void invoke('external:openUrl', { url: href }).catch(
                  () => undefined,
                );
              }}
            >
              {linkMatch[1]}
            </a>
          ) : filePath && onOpenFile ? (
            <FileReferenceButton
              key={key}
              path={filePath}
              onOpenFile={onOpenFile}
            />
          ) : (
            linkMatch[1]
          ),
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-fg-1">
          {token.slice(2, -2)}
        </strong>,
      );
    } else {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    }
    key += 1;
    lastIndex = re.lastIndex;
  }
  if (lastIndex < text.length) {
    nodes.push(
      ...renderPlainText(text.slice(lastIndex), key, onOpenFile, substitution),
    );
  }
  return nodes;
}

function renderPlainText(
  text: string,
  baseKey: number,
  onOpenFile?: (path: string) => void,
  substitution?: InlineSubstitutionContext,
): React.ReactNode[] {
  if (!substitution?.pending) {
    return renderFileReferences(text, baseKey, onOpenFile);
  }

  // This seam is deliberately consumed by the first plain-text node only. It cannot
  // replace a later occurrence or alter Markdown block/inline parsing for other callers.
  substitution.pending = false;
  const leadingWhitespace = /^\s*/.exec(text)?.[0] ?? '';
  const invocationStart = leadingWhitespace.length;
  if (!text.startsWith(substitution.text, invocationStart)) {
    return renderFileReferences(text, baseKey, onOpenFile);
  }

  const remainder = text.slice(invocationStart + substitution.text.length);
  return [
    leadingWhitespace,
    <React.Fragment key={`inline-prefix-${baseKey}`}>
      {substitution.replacement}
    </React.Fragment>,
    ...renderFileReferences(remainder, baseKey + 1, onOpenFile),
  ];
}

function renderInlineCode(
  text: string,
  key: React.Key,
  onOpenFile?: (path: string) => void,
): React.ReactNode {
  const path = fileReferenceFromText(text, { allowBareFile: true });
  if (path && onOpenFile) {
    return (
      <FileReferenceButton key={key} path={path} onOpenFile={onOpenFile} />
    );
  }
  return (
    <code
      key={key}
      className="rounded-2 border border-border-2 bg-bg-4 px-1.5 py-0.5 font-mono text-[0.88em] text-fg-1"
    >
      {text}
    </code>
  );
}

function renderFileReferences(
  text: string,
  baseKey: number,
  onOpenFile?: (path: string) => void,
): React.ReactNode[] {
  if (!onOpenFile) return [text];
  const nodes: React.ReactNode[] = [];
  const fileRe =
    /(^|[\s([<{])((?:\.{1,2}\/|[\w@.-]+\/)[\w@./-]+\.[A-Za-z0-9]{1,12}(?::\d+(?::\d+)?)?)(?=$|[\s)\]}>.,;:!?])/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = baseKey;
  while ((match = fileRe.exec(text)) !== null) {
    const prefix = match[1];
    const ref = match[2];
    const start = match.index + prefix.length;
    if (start > lastIndex) nodes.push(text.slice(lastIndex, start));
    const path = fileReferenceFromText(ref);
    if (path) {
      nodes.push(
        <FileReferenceButton
          key={`file-${key}`}
          path={path}
          onOpenFile={onOpenFile}
        />,
      );
      key += 1;
    } else {
      nodes.push(ref);
    }
    lastIndex = start + ref.length;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes.length > 0 ? nodes : [text];
}

function FileReferenceButton({
  path,
  onOpenFile,
}: {
  path: string;
  onOpenFile: (path: string) => void;
}): React.JSX.Element {
  return <FileReferencePill path={path} onOpenFile={onOpenFile} />;
}

function fileReferenceFromText(
  text: string,
  opts: { allowBareFile?: boolean } = {},
): string | null {
  const path = text
    .trim()
    .replace(/^['"`([{<]+/, '')
    .replace(/[>'"`)\]},.;!?]+$/, '')
    .replace(/:\d+(?::\d+)?$/, '');
  if (
    path === '' ||
    path.includes('\0') ||
    path.split(/[\\/]+/).includes('..') ||
    (path.startsWith('/') && !/\/\.claude\/plans\/[^/]+\.md$/.test(path)) ||
    (!opts.allowBareFile && !path.includes('/')) ||
    !/\.[A-Za-z0-9]{1,12}$/.test(path)
  ) {
    return null;
  }
  return path.replace(/^\.\//, '');
}

/** Allow only safe URL schemes; reject `javascript:`/`data:` etc. */
function safeHref(href: string): string | undefined {
  return /^(https?:|mailto:)/i.test(href) ? href : undefined;
}
