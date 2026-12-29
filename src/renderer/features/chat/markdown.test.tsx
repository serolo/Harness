import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  invoke: vi.fn(() => Promise.resolve()),
}));

vi.mock('@renderer/ipc', () => api);

import { Markdown } from './markdown';

describe('Markdown', () => {
  beforeEach(() => {
    api.invoke.mockClear();
  });

  it('keeps six decisions numbered across bullets, blank lines and prose', () => {
    const { container } = render(
      <Markdown
        text={[
          '## Decisions I need from you',
          '1. **Legacy paths**',
          '- Recommended helper',
          '- Alternative',
          '',
          '2. Backend TODO',
          '3. Documentation',
          '- First file',
          '',
          'Keep the old command for now.',
          '',
          '4. Test descriptions',
          '5. Logs',
          '- Checked',
          '6. Open question',
        ].join('\n')}
      />,
    );
    const lists = Array.from(container.querySelectorAll('ol'));
    expect(lists.map((list) => list.start)).toEqual([1, 2, 4, 6]);
    expect(lists.map((list) => list.children.length)).toEqual([1, 2, 2, 1]);
  });

  it('allows a deliberate restart and repeated Markdown markers', () => {
    const { container } = render(
      <Markdown text={'8. Previous\n\n## New topic\n1. First\n1. Second'} />,
    );
    const lists = container.querySelectorAll('ol');
    expect(lists[0].start).toBe(8);
    expect(lists[1].start).toBe(1);
    expect(lists[1].children).toHaveLength(2);
  });

  it('renders adjacent headings, paragraphs, lists, and tables structurally', () => {
    const { container } = render(
      <Markdown
        text={[
          'Intro paragraph.',
          '',
          '## Shared bug',
          'The explanation follows immediately.',
          '',
          '| Version | Result |',
          '|---|---|',
          '| PR | Correct |',
          '| Local | Incorrect |',
          '',
          '## Differences',
          '- First point',
          '- Second point',
        ].join('\n')}
      />,
    );

    expect(
      screen.getByRole('heading', { level: 2, name: 'Shared bug' }),
    ).toBeInTheDocument();
    expect(container.querySelector('table')).toHaveTextContent(
      'VersionResultPRCorrectLocalIncorrect',
    );
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container).not.toHaveTextContent('## Shared bug');
  });

  it('opens web links through the system browser instead of an Electron window', () => {
    render(
      <Markdown text="Read the [documentation](https://example.com/docs)." />,
    );

    const link = screen.getByRole('link', { name: 'documentation' });
    const click = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    });

    expect(link).not.toHaveAttribute('target');
    expect(link.dispatchEvent(click)).toBe(false);
    expect(api.invoke).toHaveBeenCalledWith('external:openUrl', {
      url: 'https://example.com/docs',
    });
  });
});
