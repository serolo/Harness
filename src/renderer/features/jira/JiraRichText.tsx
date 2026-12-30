import React from 'react';

import type {
  JiraRichTextDocument,
  JiraRichTextMark,
  JiraRichTextNode,
} from '@shared/jira';
import { invoke } from '@renderer/ipc';

export function JiraRichText({
  document,
}: {
  document: JiraRichTextDocument;
}): React.JSX.Element {
  return (
    <div className="jira-rich-text min-w-0 text-sm leading-relaxed text-fg-1">
      {document.content.map((node, index) => renderNode(node, `root-${index}`))}
    </div>
  );
}

function renderNode(node: JiraRichTextNode, key: React.Key): React.ReactNode {
  switch (node.type) {
    case 'doc':
      return <React.Fragment key={key}>{children(node, key)}</React.Fragment>;
    case 'paragraph':
      return (
        <p key={key} className="my-2 whitespace-pre-wrap first:mt-0 last:mb-0">
          {children(node, key)}
        </p>
      );
    case 'heading': {
      const className =
        node.level <= 2
          ? 'mb-2 mt-5 font-display text-lg font-semibold text-fg-1 first:mt-0'
          : 'mb-1.5 mt-4 text-sm font-semibold text-fg-1 first:mt-0';
      return React.createElement(
        `h${node.level}`,
        { key, className },
        children(node, key),
      );
    }
    case 'blockquote':
      return (
        <blockquote
          key={key}
          className="my-3 border-l-2 border-accent/60 pl-3 text-fg-2"
        >
          {children(node, key)}
        </blockquote>
      );
    case 'bulletList':
      return (
        <ul key={key} className="my-3 list-disc space-y-1 pl-5">
          {children(node, key)}
        </ul>
      );
    case 'orderedList':
      return (
        <ol
          key={key}
          start={node.order}
          className="my-3 list-decimal space-y-1 pl-5"
        >
          {children(node, key)}
        </ol>
      );
    case 'listItem':
      return <li key={key}>{children(node, key)}</li>;
    case 'table':
      return (
        <div key={key} className="my-4 overflow-x-auto border border-border-1">
          <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
            <tbody>{children(node, key)}</tbody>
          </table>
        </div>
      );
    case 'tableRow':
      return <tr key={key}>{children(node, key)}</tr>;
    case 'tableHeader':
      return (
        <th
          key={key}
          className="border-b border-r border-border-1 bg-bg-3 px-3 py-2 align-top font-semibold text-fg-1 last:border-r-0"
        >
          {children(node, key)}
        </th>
      );
    case 'tableCell':
      return (
        <td
          key={key}
          className="border-b border-r border-border-1 px-3 py-2 align-top last:border-r-0"
        >
          {children(node, key)}
        </td>
      );
    case 'text':
      return applyMarks(node.text, node.marks ?? [], key);
    case 'hardBreak':
      return <br key={key} />;
    case 'rule':
      return <hr key={key} className="my-4 border-border-1" />;
    case 'codeBlock':
      return (
        <pre
          key={key}
          className="my-3 overflow-x-auto rounded-2 border border-border-1 bg-surface-well p-3 font-mono text-xs leading-5 text-fg-1"
        >
          <code>{node.text}</code>
        </pre>
      );
    case 'status':
      return (
        <span
          key={key}
          className="mx-0.5 inline-flex rounded-full bg-bg-4 px-2 py-0.5 text-2xs font-semibold uppercase tracking-caps text-fg-2"
        >
          {node.text}
        </span>
      );
    case 'inlineCard':
      return node.href && safeHttpUrl(node.href) ? (
        <ExternalLink key={key} href={node.href} label={node.text} />
      ) : (
        <span key={key}>{node.text}</span>
      );
    case 'unsupported':
      return node.text ? (
        <span key={key} className="text-fg-2">
          {node.text}
        </span>
      ) : null;
  }
}

function children(
  node: Extract<JiraRichTextNode, { content: JiraRichTextNode[] }>,
  key: React.Key,
): React.ReactNode[] {
  return node.content.map((child, index) =>
    renderNode(child, `${key}-${index}`),
  );
}

function applyMarks(
  text: string,
  marks: JiraRichTextMark[],
  key: React.Key,
): React.ReactNode {
  return marks.reduce<React.ReactNode>((content, mark, index) => {
    const markKey = `${String(key)}-mark-${index}`;
    switch (mark.type) {
      case 'strong':
        return <strong key={markKey}>{content}</strong>;
      case 'em':
        return <em key={markKey}>{content}</em>;
      case 'strike':
        return <s key={markKey}>{content}</s>;
      case 'underline':
        return <u key={markKey}>{content}</u>;
      case 'code':
        return (
          <code
            key={markKey}
            className="rounded-1 bg-bg-4 px-1 py-0.5 font-mono text-xs"
          >
            {content}
          </code>
        );
      case 'link':
        return safeHttpUrl(mark.href) ? (
          <ExternalLink key={markKey} href={mark.href} label={content} />
        ) : (
          content
        );
    }
  }, text);
}

function ExternalLink({
  href,
  label,
}: {
  href: string;
  label: React.ReactNode;
}): React.JSX.Element {
  return (
    <a
      href={href}
      className="text-link underline decoration-link/40 underline-offset-2 hover:text-link-hover"
      onClick={(event) => {
        event.preventDefault();
        void invoke('external:openUrl', { url: href }).catch(() => undefined);
      }}
    >
      {label}
    </a>
  );
}

function safeHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}
