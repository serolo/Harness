import { createHash } from 'node:crypto';

import type { BrowserRequest } from '@shared/browser';
import { AppError } from '@shared/errors';
import type { CreateWikiProposalInput } from '@shared/knowledge';
import { hasSecret } from '../knowledge/agentMemory';

type Review = Extract<BrowserRequest, { action: 'propose' }>;

/** A reviewed recipe contains no origin, DOM snapshot, field value or chat transcript. */
export function validationProposal(
  projectId: string,
  request: Review,
  recorded: readonly string[],
): CreateWikiProposalInput {
  if (
    !recorded.length ||
    request.steps.length !== recorded.length ||
    recorded.some((step, index) => step !== request.steps[index])
  ) {
    throw new AppError(
      'conflict',
      'The steps changed. Review them again before saving.',
    );
  }
  const title = request.title.trim().replace(/\s+/g, ' ');
  const note = request.note.trim().replace(/\s+/g, ' ');
  const text = [title, note, ...recorded].join('\n');
  if (
    hasSecret(text) ||
    /(?:https?:\/\/|\bBearer\s+\S+|\b(?:password|token|secret|api[_-]?key|authorization|cookie)\s*[:=]\s*\S|\beyJ[\w-]+\.[\w-]+\.[\w-]+)/i.test(
      text,
    )
  ) {
    throw new AppError(
      'invalid_input',
      'Remove URLs and possible credentials before saving.',
    );
  }
  // A stable path lets Knowledge consolidate repeated runs under the same title.
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 48);
  const digest = createHash('sha256')
    .update(title.toLowerCase())
    .digest('hex')
    .slice(0, 10);
  const content = [
    '---',
    'type: Procedure',
    'status: canonical',
    'title: ' + JSON.stringify('Web validation · ' + title),
    'tags: [browser, web, validation]',
    'description: Reusable browser interactions and route patterns',
    'applies_when: [Web validation, Browser testing]',
    '---',
    '',
    '# ' + title,
    '',
    ...recorded.map((step, i) => i + 1 + '. ' + step),
    '',
    ...(note ? ['Validation notes — ' + note, ''] : []),
  ].join('\n');
  return {
    projectId,
    workspaceId: request.workspaceId,
    title: 'Web validation · ' + title,
    summary:
      'Review ' +
      recorded.length +
      ' browser steps before using them in future sessions.',
    operations: [
      {
        op: 'create',
        path: 'validation/' + slug + '-' + digest + '.md',
        content,
      },
    ],
  };
}
