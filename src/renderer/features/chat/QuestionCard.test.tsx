import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QuestionCard } from './QuestionCard';

describe('QuestionCard', () => {
  it('upgrades a persisted decision batch into one single-choice list', () => {
    render(
      <QuestionCard
        questions={[
          {
            header: 'Decision 1',
            question:
              'Re-fetch search info when leaving the invite -- one extra network call, but reliable',
          },
          {
            header: 'Decision 2',
            question:
              'Use the backend fix -- no extra calls, but touches backend and frontend',
          },
        ]}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.queryByText('Question 1 of 2')).not.toBeInTheDocument();
    expect(screen.getByText('Which option do you prefer?')).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: /Re-fetch search info when leaving the invite/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Use the backend fix/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Other' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('submits the choice behind a recommendation and ignores incidental mentions', () => {
    const onSubmit = vi.fn();
    render(
      <QuestionCard
        questions={[
          {
            question: 'How should we proceed?',
            options: [
              { label: 'Recommended:', description: 'Make them private.' },
              {
                label: 'Keep wrappers',
                description: 'This is not recommended.',
              },
            ],
          },
        ]}
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getAllByText('Recommended')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Make them private.' }));
    fireEvent.click(screen.getByTestId('question-submit'));
    expect(onSubmit).toHaveBeenCalledWith('Make them private.');
  });

  it('keeps a single-choice question mutually exclusive', () => {
    const onSubmit = vi.fn();
    render(
      <QuestionCard
        questions={[
          {
            question: 'Which approach should we use?',
            options: [{ label: 'Frontend refresh' }, { label: 'Backend fix' }],
          },
        ]}
        onSubmit={onSubmit}
      />,
    );

    const frontend = screen.getByRole('button', {
      name: 'Frontend refresh',
    });
    const backend = screen.getByRole('button', { name: 'Backend fix' });

    fireEvent.click(frontend);
    expect(frontend).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(backend);
    expect(frontend).toHaveAttribute('aria-pressed', 'false');
    expect(backend).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('question-submit'));

    expect(onSubmit).toHaveBeenCalledWith('Backend fix');
  });

  it('shows one question at a time and preserves answers while navigating', () => {
    const onSubmit = vi.fn();
    render(
      <QuestionCard
        questions={[
          {
            header: 'Database',
            question: 'Which database?',
            options: [
              { label: 'PostgreSQL (Recommended)' },
              { label: 'SQLite' },
            ],
          },
          {
            header: 'Hosting',
            question: 'Which hosting model?',
            options: [
              { label: 'Managed' },
              { label: 'Self-hosted (Recommended)' },
            ],
          },
        ]}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByText('Question 1 of 2')).toBeInTheDocument();
    expect(screen.getByText('Which database?')).toBeInTheDocument();
    expect(screen.queryByText('Which hosting model?')).not.toBeInTheDocument();
    expect(screen.getByTestId('question-next')).toBeDisabled();

    fireEvent.click(
      screen.getByRole('button', { name: 'PostgreSQL (Recommended)' }),
    );
    fireEvent.click(screen.getByTestId('question-next'));

    expect(screen.getByText('Question 2 of 2')).toBeInTheDocument();
    expect(screen.queryByText('Which database?')).not.toBeInTheDocument();
    expect(screen.getByText('Which hosting model?')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Self-hosted (Recommended)' }),
    );
    fireEvent.click(screen.getByTestId('question-back'));
    expect(
      screen.getByRole('button', { name: 'PostgreSQL (Recommended)' }),
    ).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('question-next'));
    fireEvent.click(screen.getByTestId('question-submit'));

    expect(onSubmit).toHaveBeenCalledWith(
      'Database: PostgreSQL (Recommended)\nHosting: Self-hosted (Recommended)',
    );
  });

  it('accepts a free-form answer when the listed options do not fit', () => {
    const onSubmit = vi.fn();
    render(
      <QuestionCard
        questions={[
          {
            question: 'Which database?',
            options: [{ label: 'PostgreSQL' }, { label: 'SQLite' }],
          },
        ]}
        onSubmit={onSubmit}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Other' }));
    fireEvent.change(
      screen.getByRole('textbox', {
        name: 'Other answer for Which database?',
      }),
      { target: { value: 'CockroachDB' } },
    );
    fireEvent.click(screen.getByTestId('question-submit'));

    expect(onSubmit).toHaveBeenCalledWith('CockroachDB');
  });
});
