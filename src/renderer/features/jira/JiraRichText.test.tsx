import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { JiraRichText } from './JiraRichText';

afterEach(() => {
  delete (window as unknown as { api?: unknown }).api;
});

describe('JiraRichText', () => {
  it('renders structured tables and formatting as React elements', () => {
    render(
      <JiraRichText
        document={{
          type: 'doc',
          content: [
            {
              type: 'heading',
              level: 2,
              content: [{ type: 'text', text: 'Acceptance Criteria' }],
            },
            {
              type: 'table',
              content: [
                {
                  type: 'tableRow',
                  content: [
                    {
                      type: 'tableHeader',
                      content: [
                        {
                          type: 'paragraph',
                          content: [{ type: 'text', text: 'Expected result' }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        }}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Acceptance Criteria' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('table')).toHaveTextContent('Expected result');
  });

  it('routes safe links through main and does not activate unsafe schemes', () => {
    const invoke = vi.fn(() => Promise.resolve());
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(),
      stream: vi.fn(),
      cancelStream: vi.fn(),
      getPathForFile: vi.fn(),
    };
    render(
      <JiraRichText
        document={{
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Safe',
                  marks: [{ type: 'link', href: 'https://example.com' }],
                },
                {
                  type: 'text',
                  text: ' Unsafe',
                  marks: [{ type: 'link', href: 'javascript:alert(1)' }],
                },
              ],
            },
          ],
        }}
      />,
    );

    fireEvent.click(screen.getByRole('link', { name: 'Safe' }));
    expect(invoke).toHaveBeenCalledWith('external:openUrl', {
      url: 'https://example.com',
    });
    expect(screen.queryByRole('link', { name: /Unsafe/ })).toBeNull();
  });

  it('escapes Jira-authored markup and degrades unsupported nodes to text', () => {
    render(
      <JiraRichText
        document={{
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: '<img src=x onerror="alert(1)">',
                },
                { type: 'unsupported', text: 'Unsupported Jira content' },
              ],
            },
          ],
        }}
      />,
    );

    expect(screen.getByText(/<img src=x onerror="alert\(1\)">/)).toBeVisible();
    expect(screen.getByText('Unsupported Jira content')).toBeVisible();
    expect(document.querySelector('img')).toBeNull();
  });
});
