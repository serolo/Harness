import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type {
  UsageCoachListResult,
  UsageCoachRecommendation,
} from '@shared/usageCoach';
import { UsageCoachPanel } from './UsageCoachPanel';

function recommendation(
  overrides: Partial<UsageCoachRecommendation> = {},
): UsageCoachRecommendation {
  return {
    fingerprint: 'uc-12345678123456781234567812345678',
    ruleId: 'model.lower_cost_experiment.v1',
    supportingRuleIds: ['model.lower_cost_experiment.v1'],
    category: 'model',
    targetKey: 'model:codex:gpt-6.1-sol',
    title: 'Try GPT 6.1 Sol once',
    rationale: 'The same reported token mix has a lower estimated list price.',
    limitation: 'This is an experiment and does not measure answer quality.',
    confidence: 'low',
    observedSamples: 10,
    eligibleSamples: 12,
    coverage: {
      observed: 10,
      eligible: 12,
      percentage: 83.33,
      status: 'partial',
    },
    estimatedSavingsMicros: 125_000,
    evidence: [
      {
        key: 'completed_turns',
        label: 'Normally completed turns',
        value: 10,
        unit: 'count',
        evidenceClass: 'measured',
        coverage: {
          observed: 10,
          eligible: 12,
          percentage: 83.33,
          status: 'partial',
        },
      },
    ],
    actions: [
      {
        kind: 'try_model',
        harness: 'codex',
        model: 'gpt-6.1-sol',
        label: 'Try GPT 6.1 Sol once',
      },
      { kind: 'snooze', days: 30, label: 'Snooze 30 days' },
      { kind: 'dismiss', label: 'Dismiss' },
      { kind: 'explain', label: 'Explain' },
    ],
    ...overrides,
  };
}

function result(
  recommendations: UsageCoachRecommendation[],
): UsageCoachListResult {
  return {
    schemaVersion: 1,
    scope: { kind: 'workspace', workspaceId: 'workspace-a' },
    range: { startAt: 1, endAt: 2 },
    recommendations,
    unmetRequirements: [],
    explanationSupported: false,
  };
}

describe('UsageCoachPanel', () => {
  it('renders deterministic evidence, limitations, and estimated impact without causal claims', () => {
    render(
      <UsageCoachPanel
        data={result([recommendation()])}
        loading={false}
        error={null}
        busyFingerprint={null}
        canTargetWorkspace
        onRetry={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Try GPT 6.1 Sol once' }),
    ).toBeVisible();
    expect(screen.getByText(/low confidence · 10 observed/i)).toBeVisible();
    expect(screen.getByText(/does not measure answer quality/i)).toBeVisible();
    expect(screen.getByText('$0.1250')).toBeVisible();
    expect(screen.getByText('Normally completed turns')).toBeVisible();
    expect(screen.getByText(/83% · partial/i)).toBeVisible();
    expect(
      screen.queryByText(/will save|improves quality|guaranteed/i),
    ).not.toBeInTheDocument();
  });

  it('labels optional model prose separately from measured evidence', () => {
    render(
      <UsageCoachPanel
        data={result([
          recommendation({
            explanation: {
              status: 'available',
              summary: 'This may be worth a one-turn experiment.',
              caveat: 'Compare the result yourself.',
            },
          }),
        ])}
        loading={false}
        error={null}
        busyFingerprint={null}
        canTargetWorkspace
        onRetry={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('region', { name: 'Optional AI explanation' }),
    ).toHaveTextContent(/AI explanation · not a measured fact/i);
    expect(screen.getByText(/one-turn experiment/i)).toBeVisible();
  });

  it('disables mutating navigation actions without an exact workspace but keeps local preferences available', () => {
    const onAction = vi.fn();
    render(
      <UsageCoachPanel
        data={result([recommendation()])}
        loading={false}
        error={null}
        busyFingerprint={null}
        canTargetWorkspace={false}
        onRetry={vi.fn()}
        onAction={onAction}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Try GPT 6.1 Sol once' }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Snooze 30 days' }));
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        fingerprint: 'uc-12345678123456781234567812345678',
      }),
      expect.objectContaining({ kind: 'snooze', days: 30 }),
    );
  });

  it('shows unmet thresholds instead of an empty recommendation shell', () => {
    render(
      <UsageCoachPanel
        data={{
          ...result([]),
          unmetRequirements: [
            'Model coaching needs at least 10 comparable manual turns.',
          ],
        }}
        loading={false}
        error={null}
        busyFingerprint={null}
        canTargetWorkspace
        onRetry={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    expect(screen.getByText('Not enough local evidence yet')).toBeVisible();
    expect(
      screen.getByText(/at least 10 comparable manual turns/i),
    ).toBeVisible();
  });

  it('shows exact period and rule identity on active cards', () => {
    render(
      <UsageCoachPanel
        data={result([recommendation()])}
        loading={false}
        error={null}
        busyFingerprint={null}
        canTargetWorkspace
        onRetry={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    expect(
      screen.getByText(/model\.lower_cost_experiment\.v1/i),
    ).toHaveTextContent(/Workspace scope/i);
  });

  it('renders snoozed and dismissed recommendations with an exact restore action', () => {
    const onRestore = vi.fn();
    render(
      <UsageCoachPanel
        data={result([
          recommendation({
            disposition: {
              state: 'snoozed',
              snoozedUntil: Date.UTC(2026, 11, 19),
            },
          }),
          recommendation({
            fingerprint: 'uc-abcdefabcdefabcdefabcdefabcdefab',
            title: 'Browse Project Knowledge',
            disposition: { state: 'dismissed' },
          }),
        ])}
        loading={false}
        error={null}
        busyFingerprint={null}
        canTargetWorkspace
        onRetry={vi.fn()}
        onRestore={onRestore}
        onAction={vi.fn()}
      />,
    );

    expect(screen.getByText('No active recommendations')).toBeVisible();
    expect(screen.getByText(/Snoozed until/i)).toBeVisible();
    expect(screen.getByText(/Dismissed/i)).toBeVisible();
    const restoreButtons = screen.getAllByRole('button', { name: 'Restore' });
    fireEvent.click(restoreButtons[0]!);
    expect(onRestore).toHaveBeenCalledWith(
      expect.objectContaining({
        fingerprint: 'uc-12345678123456781234567812345678',
      }),
    );
  });

  it('announces when a stale recommendation response was ignored', () => {
    render(
      <UsageCoachPanel
        data={result([recommendation()])}
        loading={false}
        error={null}
        busyFingerprint={null}
        staleResponseIgnored
        canTargetWorkspace
        onRetry={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('status', { name: 'Stale recommendation response' }),
    ).toHaveTextContent(/outdated recommendation response was ignored/i);
  });
});
