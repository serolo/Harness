import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import type { JiraCommentPage } from '@shared/jira';
import { JiraActivity } from './JiraActivity';

const createdAt = '2026-11-10T12:00:00.000Z';
const updatedAt = '2026-11-10T13:00:00.000Z';

function renderActivity(comments: JiraCommentPage): void {
  render(
    <JiraActivity
      comments={comments}
      draft=""
      busy={false}
      onDraftChange={vi.fn()}
      onSubmit={vi.fn()}
    />,
  );
}

describe('JiraActivity', () => {
  it('shows created and updated timestamps, visibility, and edited state', () => {
    renderActivity({
      comments: [
        {
          id: 'comment-1',
          author: { displayName: 'Venu Example' },
          createdAt,
          updatedAt,
          edited: true,
          visibility: 'Developers',
          body: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'QA validation checks' }],
              },
            ],
          },
        },
      ],
      total: 1,
      truncated: false,
    });

    const created = screen.getByLabelText(/^Created /);
    expect(created).toHaveAttribute('datetime', createdAt);
    expect(created).toHaveTextContent(/^Created /);

    const updated = screen.getByLabelText(/^Updated .+, edited$/);
    expect(updated).toHaveAttribute('datetime', updatedAt);
    expect(updated).toHaveTextContent(/^Updated .+ \(edited\)$/);
    expect(screen.getByLabelText('Visibility: Developers')).toHaveTextContent(
      'Developers',
    );
  });

  it('omits a duplicate updated timestamp while preserving edited semantics', () => {
    renderActivity({
      comments: [
        {
          id: 'comment-2',
          author: { displayName: 'Ada Example' },
          createdAt,
          updatedAt: createdAt,
          edited: true,
          body: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Edited once' }],
              },
            ],
          },
        },
      ],
      total: 1,
      truncated: false,
    });

    expect(screen.getByLabelText(/^Created /)).toHaveAttribute(
      'datetime',
      createdAt,
    );
    expect(screen.queryByLabelText(/^Updated /)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Edited comment')).toHaveTextContent(
      '(edited)',
    );
  });
});
