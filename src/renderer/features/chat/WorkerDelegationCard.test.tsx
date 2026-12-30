import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { WorkerDelegationCard } from './WorkerDelegationCard';

describe('WorkerDelegationCard', () => {
  it('renders completed call evidence with actual usage and estimated avoidance labels', () => {
    render(
      <WorkerDelegationCard
        evidence={{
          invocationId: 'invocation-1',
          operation: 'bulk_read',
          provider: 'gemini',
          model: 'gemini-2.5-flash',
          status: 'completed',
          paths: ['src/large.ts'],
          inputBytes: 12_288,
          outputBytes: 512,
          usage: { inputTokens: 3_000, outputTokens: 120 },
          estimatedCoordinatorTokensAvoided: 2_944,
          latencyMs: 1_250,
          createdAt: 1,
        }}
      />,
    );

    expect(screen.getByTestId('worker-delegation-event')).toHaveTextContent(
      'Bulk read delegated',
    );
    expect(screen.getByTestId('worker-delegation-event')).toHaveTextContent(
      'src/large.ts',
    );
    expect(screen.getByTestId('worker-delegation-event')).toHaveTextContent(
      'Worker tokens (actual)',
    );
    expect(screen.getByTestId('worker-delegation-event')).toHaveTextContent(
      'Coordinator tokens avoided (estimate)',
    );
    expect(screen.getByTestId('worker-delegation-event')).not.toHaveTextContent(
      '$',
    );
  });

  it('shows a direct fallback reason and normal-path recovery', () => {
    render(
      <WorkerDelegationCard
        evidence={{
          invocationId: 'invocation-2',
          operation: 'code_write',
          provider: 'kimi',
          status: 'fallback',
          targetPath: 'src/generated.test.ts',
          inputBytes: 0,
          outputBytes: 0,
          estimatedCoordinatorTokensAvoided: 0,
          latencyMs: 10,
          fallbackReason: 'Kimi CLI is unavailable.',
          createdAt: 2,
        }}
      />,
    );

    expect(screen.getByTestId('worker-delegation-event')).toHaveAttribute(
      'data-status',
      'fallback',
    );
    expect(screen.getByText(/Kimi CLI is unavailable/)).toHaveTextContent(
      'The coordinator continued on its normal path.',
    );
  });

  it('surfaces a content-free evidence persistence warning', () => {
    render(
      <WorkerDelegationCard
        evidence={{
          invocationId: 'invocation-3',
          operation: 'code_write',
          provider: 'kimi',
          status: 'completed',
          targetPath: 'src/generated.test.ts',
          inputBytes: 100,
          outputBytes: 200,
          estimatedCoordinatorTokensAvoided: 0,
          latencyMs: 10,
          createdAt: 3,
          persistenceWarning:
            'Delegation evidence could not be saved to the usage dashboard.',
        }}
      />,
    );

    expect(
      screen.getByText(/could not be saved to the usage dashboard/),
    ).toBeVisible();
  });
});
