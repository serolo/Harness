import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SessionActivityEvent } from '@shared/harness';
import { SessionActivityMap } from './SessionActivityMap';
import { SESSION_ACTIVITY_STATIONS } from './sessionActivityBoard';

const NOW = 50_000;

function activity(
  operationId: string,
  station: SessionActivityEvent['station'],
  status: SessionActivityEvent['status'],
  extra: Partial<SessionActivityEvent> = {},
): SessionActivityEvent {
  return {
    kind: 'session_activity',
    operationId,
    station,
    status,
    at: NOW - 100,
    label: `${station} operation`,
    source: 'harness',
    ...extra,
  };
}

describe('SessionActivityMap', () => {
  it('uses an equal vertical stack that is constrained to the embedded panel height', () => {
    render(
      <SessionActivityMap
        now={NOW}
        events={[]}
        contextLabel="Layout regression"
        embedded
      />,
    );

    const layout = screen.getByTestId('session-activity-layout');
    expect(layout).toHaveAttribute('data-layout', 'stacked');
    expect(layout).toHaveClass(
      'grid',
      'h-full',
      'grid-rows-[minmax(0,1fr)_minmax(0,1fr)]',
    );
    expect(layout).not.toHaveClass('grid-cols-[minmax(0,1fr)_minmax(0,1fr)]');
    expect(screen.getByTestId('session-activity-topology')).toHaveClass(
      'min-h-0',
      'overflow-hidden',
      'border-border-1',
      'bg-surface-well',
    );
    expect(screen.getByTestId('session-activity-details')).toHaveClass(
      'min-h-0',
      'overflow-hidden',
    );
  });

  it('keeps the standalone map responsive instead of forcing the embedded split', () => {
    render(<SessionActivityMap now={NOW} events={[]} />);

    const layout = screen.getByTestId('session-activity-layout');
    expect(layout).toHaveAttribute('data-layout', 'responsive');
    expect(layout).not.toHaveClass(
      'h-full',
      'grid-cols-[minmax(0,1fr)_minmax(0,1fr)]',
    );
  });

  it('renders all stations with textual states', () => {
    render(
      <SessionActivityMap
        now={NOW}
        events={SESSION_ACTIVITY_STATIONS.map((station, index) =>
          activity(`op-${index}`, station, index % 2 ? 'running' : 'completed'),
        )}
      />,
    );
    for (const station of SESSION_ACTIVITY_STATIONS) {
      expect(
        screen.getByTestId(`activity-station-${station}`),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId(`activity-action-icon-station-${station}`),
      ).toBeInTheDocument();
    }
    expect(
      new Set(
        SESSION_ACTIVITY_STATIONS.map(
          (station) =>
            screen.getByTestId(`activity-action-icon-station-${station}`)
              .innerHTML,
        ),
      ).size,
    ).toBe(SESSION_ACTIVITY_STATIONS.length);
  });

  it('shows new and historical MCP calls under MCP in the map and feed', () => {
    render(
      <SessionActivityMap
        now={NOW}
        events={[
          activity('new-call', 'mcp', 'running', { action: 'mcp_tool' }),
          activity('old-call', 'hooks', 'completed', { action: 'mcp_tool' }),
          activity('hook', 'hooks', 'failed', { action: 'hook_invocation' }),
        ]}
      />,
    );
    expect(screen.getByTestId('activity-station-mcp')).toHaveAttribute(
      'data-status',
      'running',
    );
    expect(screen.getByTestId('activity-station-hooks')).toHaveAttribute(
      'data-status',
      'failed',
    );
    const feed = within(screen.getByTestId('session-activity-feed'));
    expect(feed.getAllByText('Invoke MCP tool')).toHaveLength(2);
    expect(feed.getByText('Run hook')).toBeInTheDocument();
  });

  it('distinguishes actions that share a station and falls back for legacy events', () => {
    render(
      <SessionActivityMap
        now={NOW}
        events={[
          activity('read', 'files', 'completed', {
            at: NOW - 40,
            action: 'file_read',
          }),
          activity('edit', 'files', 'completed', {
            at: NOW - 30,
            action: 'file_edit',
          }),
          activity('reason', 'model', 'completed', {
            at: NOW - 20,
            action: 'reasoning',
          }),
          activity('switch', 'model', 'completed', {
            at: NOW - 10,
            action: 'model_switch',
          }),
          activity('legacy', 'shell', 'completed', { at: NOW }),
        ]}
      />,
    );

    const read = screen.getByTestId('activity-action-icon-file_read');
    const edit = screen.getByTestId('activity-action-icon-file_edit');
    const reasoning = screen.getByTestId('activity-action-icon-reasoning');
    const modelSwitch = screen.getByTestId('activity-action-icon-model_switch');
    expect(read.innerHTML).not.toBe(edit.innerHTML);
    expect(reasoning.innerHTML).not.toBe(modelSwitch.innerHTML);
    expect(
      screen.getByTestId('activity-action-icon-station-shell'),
    ).toBeInTheDocument();
  });

  it('shows a specific action, safe detail, status, and time as separate signals', () => {
    render(
      <SessionActivityMap
        now={NOW}
        events={[
          activity('shell', 'shell', 'completed', {
            action: 'shell_command',
            background: true,
            agentId: 'worker-1',
            agentType: 'worker',
          }),
        ]}
      />,
    );
    fireEvent.click(screen.getByTestId('session-activity-agent-tab-worker-1'));
    const row = screen.getByTestId('session-activity-feed').querySelector('li');
    expect(row).not.toBeNull();
    expect(row).toHaveTextContent('Run shell command');
    expect(row).toHaveTextContent(/completed/i);
    expect(row).toHaveTextContent(/background/i);
    expect(row).toHaveTextContent(/worker/i);
    expect(within(row as HTMLElement).getByText(/now|\d+[sm]/)).toBeVisible();
  });

  it('keeps live time precise and freezes completed operation duration', () => {
    const running = activity('long-shell', 'shell', 'running', {
      at: NOW - 125_000,
      action: 'shell_command',
    });
    const settledStart = activity('old-file', 'files', 'running', {
      at: NOW - 125_000,
      action: 'file_read',
    });
    const settled = activity('old-file', 'files', 'completed', {
      at: NOW - 5_000,
      action: 'file_read',
    });
    const waiting = activity('waiting-agent', 'agents', 'waiting', {
      at: NOW - 61_000,
      action: 'agent_dispatch',
    });
    const { rerender } = render(
      <SessionActivityMap
        now={NOW}
        events={[running, settledStart, settled, waiting]}
      />,
    );

    const runningRow = screen
      .getByTestId('session-activity-feed')
      .querySelector('[data-operation-id="long-shell"]');
    const settledRow = screen
      .getByTestId('session-activity-feed')
      .querySelector('[data-operation-id="old-file"]');
    expect(runningRow).toHaveTextContent('2m 05s');
    expect(
      screen
        .getByTestId('session-activity-feed')
        .querySelector('[data-operation-id="waiting-agent"]'),
    ).toHaveTextContent('1m 01s');
    expect(settledRow).toHaveTextContent('2m 00s');

    rerender(
      <SessionActivityMap
        now={NOW + 1_000}
        events={[running, settledStart, settled, waiting]}
      />,
    );
    expect(
      screen
        .getByTestId('session-activity-feed')
        .querySelector('[data-operation-id="long-shell"]'),
    ).toHaveTextContent('2m 06s');
    expect(
      screen
        .getByTestId('session-activity-feed')
        .querySelector('[data-operation-id="old-file"]'),
    ).toHaveTextContent('2m 00s');
  });

  it('shows honest turn pricing on every activity and full hover detail', () => {
    const shell = activity('priced-shell', 'shell', 'completed', {
      action: 'shell_command',
      commandSummary: 'npm test -- --runInBand',
    });
    render(
      <SessionActivityMap
        now={NOW}
        events={[shell]}
        harness="codex"
        costMicrosByOperationId={new Map([['priced-shell', 12_300]])}
        totalCostMicros={12_300}
      />,
    );

    const row = screen
      .getByTestId('session-activity-feed')
      .querySelector('[data-operation-id="priced-shell"]');
    expect(row).toHaveTextContent('Turn est. $0.0123');
    expect(row).toHaveAttribute(
      'title',
      expect.stringContaining('Run shell command'),
    );
    expect(row).toHaveAttribute(
      'title',
      expect.stringContaining('npm test -- --runInBand'),
    );
    expect(row).toHaveAttribute(
      'title',
      expect.stringContaining('Status: completed'),
    );
    expect(screen.getByTestId('session-core')).toHaveTextContent('Codex');
  });

  it('defaults to Main and strictly separates external-agent activity into accessible tabs', () => {
    render(
      <SessionActivityMap
        now={NOW}
        events={[
          activity('main-shell', 'shell', 'running', {
            action: 'shell_command',
            commandSummary: 'npm test',
          }),
          activity('dispatch-a', 'agents', 'running', {
            action: 'agent_dispatch',
            agentId: 'agent-a',
            agentType: 'subagent',
            agentLabel: 'code-review',
          }),
          activity('agent-a-file', 'files', 'running', {
            action: 'file_read',
            agentId: 'agent-a',
            agentType: 'subagent',
          }),
          activity('agent-a-child', 'agents', 'running', {
            action: 'subagent_activity',
            agentId: 'agent-a',
            agentType: 'subagent',
          }),
          activity('agent-b-web', 'network', 'running', {
            at: NOW - 1_000,
            action: 'web_search',
            agentId: 'agent-b',
            agentType: 'worker',
            agentLabel: 'gemini',
          }),
          activity('agent-b-web', 'network', 'completed', {
            action: 'web_search',
            agentId: 'agent-b',
            agentType: 'worker',
            agentLabel: 'gemini',
          }),
        ]}
        embedded
      />,
    );

    const tabs = screen.getByTestId('session-activity-agent-tabs');
    expect(tabs).toHaveAttribute('role', 'tablist');
    const main = screen.getByTestId('session-activity-agent-tab-main');
    const agentA = screen.getByTestId('session-activity-agent-tab-agent-a');
    const agentB = screen.getByTestId('session-activity-agent-tab-agent-b');
    expect(main).toHaveAttribute('role', 'tab');
    expect(main).toHaveAttribute('aria-selected', 'true');
    expect(agentA).toHaveTextContent('Code Review');
    expect(agentB).toHaveTextContent('Gemini');
    expect(agentA).toHaveAttribute('aria-selected', 'false');
    expect(agentA).toHaveAttribute('data-active', '3');
    expect(agentA).toHaveAttribute('data-count', '3');
    expect(agentB).toHaveAttribute('data-active', '0');
    expect(agentB).toHaveAttribute('data-count', '1');

    const panel = screen.getByTestId('session-activity-agent-panel');
    expect(panel).toHaveAttribute('role', 'tabpanel');
    expect(panel).toHaveTextContent('Run shell command');
    expect(panel).toHaveTextContent('npm test');
    expect(within(panel).getByTitle(/npm test/)).toHaveTextContent('npm test');
    expect(panel).toHaveTextContent('Dispatch agent task');
    expect(panel).not.toHaveTextContent('Subagent task');
    expect(panel).not.toHaveTextContent('Read file');
    expect(panel).not.toHaveTextContent('Search the web');

    fireEvent.click(agentA);
    expect(agentA).toHaveAttribute('aria-selected', 'true');
    expect(panel).toHaveTextContent('Read file');
    expect(panel).toHaveTextContent('Dispatch agent task');
    expect(panel).toHaveTextContent('Subagent task');
    expect(panel).not.toHaveTextContent('Run shell command');
    expect(panel).not.toHaveTextContent('Search the web');

    fireEvent.click(agentB);
    expect(agentB).toHaveAttribute('aria-selected', 'true');
    expect(panel).toHaveTextContent('Search the web');
    expect(panel).not.toHaveTextContent('Run shell command');
    expect(panel).not.toHaveTextContent('Read file');
  });

  it('adds agent tabs live and falls back to Main when the selected agent disappears', async () => {
    const mainEvent = activity('main', 'model', 'running', {
      action: 'model_response',
    });
    const childEvent = activity('child', 'agents', 'running', {
      action: 'subagent_activity',
      agentId: 'child-7',
      agentType: 'subagent',
    });
    const { rerender } = render(
      <SessionActivityMap now={NOW} events={[mainEvent]} embedded />,
    );
    expect(
      screen.queryByTestId('session-activity-agent-tab-child-7'),
    ).not.toBeInTheDocument();

    rerender(
      <SessionActivityMap
        now={NOW + 1_000}
        events={[mainEvent, childEvent]}
        embedded
      />,
    );
    const child = screen.getByTestId('session-activity-agent-tab-child-7');
    fireEvent.click(child);
    expect(child).toHaveAttribute('aria-selected', 'true');

    rerender(
      <SessionActivityMap now={NOW + 2_000} events={[mainEvent]} embedded />,
    );
    await waitFor(() =>
      expect(
        screen.getByTestId('session-activity-agent-panel'),
      ).toHaveTextContent('Generate response'),
    );
    expect(
      screen.queryByTestId('session-activity-agent-tab-main'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('session-activity-agent-tab-child-7'),
    ).not.toBeInTheDocument();
  });

  it('supports arrow, Home, and End keyboard navigation across agent tabs', () => {
    render(
      <SessionActivityMap
        now={NOW}
        events={[
          activity('main', 'model', 'running'),
          activity('agent-a', 'agents', 'running', {
            agentId: 'agent-a',
            agentType: 'subagent',
          }),
          activity('agent-b', 'agents', 'running', {
            agentId: 'agent-b',
            agentType: 'subagent',
          }),
        ]}
        embedded
      />,
    );
    const main = screen.getByTestId('session-activity-agent-tab-main');
    const first = screen.getByTestId('session-activity-agent-tab-agent-a');
    const last = screen.getByTestId('session-activity-agent-tab-agent-b');

    main.focus();
    fireEvent.keyDown(main, { key: 'ArrowRight' });
    expect(first).toHaveFocus();
    expect(first).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(first, { key: 'End' });
    expect(last).toHaveFocus();
    expect(last).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(last, { key: 'Home' });
    expect(main).toHaveFocus();
    expect(main).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(main, { key: 'ArrowLeft' });
    expect(last).toHaveFocus();
    expect(last).toHaveAttribute('aria-selected', 'true');
  });

  it('shows concurrency, faults, background state, and recent-feed folding', () => {
    const events = [
      activity('a', 'shell', 'running'),
      activity('b', 'shell', 'running'),
      activity('fault', 'network', 'failed'),
      activity('agent', 'agents', 'waiting', {
        background: true,
        agentType: 'subagent',
      }),
    ];
    render(<SessionActivityMap now={NOW} events={events} />);
    expect(screen.getByText('×2')).toBeInTheDocument();
    expect(screen.getByText('!1')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('session-activity-feed')).getByText('bg'),
    ).toBeInTheDocument();
  });

  it('renders full, degraded, and unavailable fidelity honestly', () => {
    const { rerender } = render(
      <SessionActivityMap
        now={NOW}
        events={[]}
        fidelity={{ level: 'full', protocol: 'hooks' }}
      />,
    );
    expect(screen.getByText(/Full structured activity/)).toBeInTheDocument();
    rerender(
      <SessionActivityMap
        now={NOW}
        events={[]}
        fidelity={{ level: 'degraded', unavailable: ['skills'] }}
      />,
    );
    expect(screen.getByText(/unavailable: skills/)).toBeInTheDocument();
    rerender(
      <SessionActivityMap
        now={NOW}
        events={[]}
        fidelity={{ level: 'none', protocol: 'raw-terminal' }}
      />,
    );
    expect(
      screen.getByText(/Terminal output is never inspected/),
    ).toBeInTheDocument();
  });

  it('exposes context and lifecycle pulses without relying on motion', () => {
    render(
      <SessionActivityMap
        now={NOW}
        events={[
          activity('context', 'model', 'running', {
            context: { usedTokens: 95, maxTokens: 100 },
          }),
          activity('switch', 'model', 'completed', { mark: 'model_switch' }),
          activity('compact', 'memory', 'completed', {
            mark: 'context_compaction',
          }),
          activity('answer', 'model', 'completed', { mark: 'answer_ready' }),
        ]}
      />,
    );
    expect(screen.getByTestId('context-pressure-ring')).toHaveAttribute(
      'data-tone',
      'red',
    );
    expect(screen.getByText('Model switched')).toHaveAttribute(
      'data-active',
      'true',
    );
    expect(screen.getByText('Context compacted')).toHaveAttribute(
      'data-active',
      'true',
    );
    expect(screen.getByText('Answer ready')).toHaveAttribute(
      'data-active',
      'true',
    );
  });

  it('animates directional multi-particle traffic and active station feedback', () => {
    render(
      <SessionActivityMap
        now={NOW}
        events={[
          activity('skill', 'skills', 'running', {
            action: 'skill_invocation',
          }),
          activity('file', 'files', 'completed', {
            action: 'file_read',
          }),
        ]}
      />,
    );

    const routes = screen.getAllByTestId('activity-route');
    const outbound = routes.find(
      (route) => route.getAttribute('data-direction') === 'outbound',
    );
    const returning = routes.find(
      (route) => route.getAttribute('data-direction') === 'return',
    );
    expect(outbound).toBeDefined();
    expect(returning).toBeDefined();
    expect(
      within(outbound as unknown as HTMLElement).getAllByTestId(
        'activity-route-particle',
      ),
    ).toHaveLength(3);
    expect(outbound?.querySelector('animateMotion')).toHaveAttribute(
      'path',
      'M 210 215 L 34 240',
    );
    expect(returning?.querySelector('animateMotion')).toHaveAttribute(
      'path',
      'M 386 240 L 210 215',
    );
    expect(
      screen.getByTestId('activity-station-signal-skills'),
    ).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('session-core-signal')).toHaveAttribute(
      'data-active',
      'true',
    );
  });

  it('removes route motion under the reduced-motion preference', async () => {
    const original = window.matchMedia;
    window.matchMedia = (() => ({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    const { container } = render(
      <SessionActivityMap
        now={NOW}
        events={[activity('shell', 'shell', 'running')]}
      />,
    );
    await waitFor(() =>
      expect(container.querySelector('animateMotion')).toBeNull(),
    );
    expect(container.querySelector('animate')).toBeNull();
    expect(screen.getByTestId('activity-route-particle')).toHaveAttribute(
      'cx',
      '345',
    );
    expect(screen.getByTestId('activity-route-particle')).toHaveAttribute(
      'cy',
      '332',
    );
    window.matchMedia = original;
  });
});
