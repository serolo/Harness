import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TodoList } from './TodoList';

describe('TodoList', () => {
  it('presents completed, active, and pending work as a live checklist', () => {
    render(
      <TodoList
        todos={[
          {
            id: 'read',
            body: 'Read the ticket',
            done: true,
            source: 'agent',
            status: 'completed',
          },
          {
            id: 'run',
            body: 'Run the checklist',
            done: false,
            source: 'agent',
            status: 'in_progress',
          },
          {
            id: 'report',
            body: 'Post the report',
            done: false,
            source: 'agent',
            status: 'pending',
          },
        ]}
      />,
    );

    const list = screen.getByTestId('todo-list');
    expect(list).toHaveTextContent('1 of 3 complete');
    expect(
      within(list).getByText('Read the ticket').closest('li'),
    ).toHaveAttribute('data-status', 'completed');
    expect(
      within(list).getByText('Run the checklist').closest('li'),
    ).toHaveAttribute('data-status', 'in_progress');
    expect(
      within(list).getByText('Post the report').closest('li'),
    ).toHaveAttribute('data-status', 'pending');
  });

  it('does not leave an empty card when the provider clears its checklist', () => {
    const { container } = render(<TodoList todos={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
