import { describe, expect, it, vi } from 'vitest';

import { CodexHarness, normalizeCodex } from './codex';

function events(value: unknown) {
  return normalizeCodex(value, () => 1_700_000_000_000)
    .filter((result) => result.type === 'event')
    .map((result) => result.event);
}

describe('Codex structured activity', () => {
  it.each([
    ['command_execution', 'shell', 'Shell operation', 'shell_command'],
    ['file_change', 'files', 'File operation', 'file_edit'],
    ['mcp_tool_call', 'mcp', 'MCP call', 'mcp_tool'],
    ['web_search', 'network', 'Network request', 'web_search'],
    ['collab_tool_call', 'agents', 'Agent task', 'agent_dispatch'],
  ] as const)(
    'correlates %s start and completion',
    (type, station, label, action) => {
      const item = { id: 'item-safe-1', type, status: 'in_progress' };

      expect(events({ type: 'item.started', item })).toContainEqual({
        kind: 'session_activity',
        operationId: 'item-safe-1',
        station,
        status: 'running',
        at: 1_700_000_000_000,
        label,
        source: 'codex',
        action,
      });
      expect(
        events({
          type: 'item.completed',
          item: { ...item, status: 'completed' },
        }),
      ).toContainEqual({
        kind: 'session_activity',
        operationId: 'item-safe-1',
        station,
        status: 'completed',
        at: 1_700_000_000_000,
        label,
        source: 'codex',
        action,
      });
    },
  );

  it('tracks app-server MCP calls with bounded activity details', () => {
    const item = {
      id: 'mcp-1',
      type: 'mcpToolCall',
      server: 'private server',
      tool: 'private tool',
      arguments: { key: 'private argument' },
    };
    for (const [method, status] of [
      ['item/started', 'running'],
      ['item/completed', 'failed'],
    ]) {
      const activity = events({
        method,
        params: { item: { ...item, status } },
      }).filter((event) => event.kind === 'session_activity');
      expect(activity).toMatchObject([
        { operationId: 'mcp-1', station: 'mcp', action: 'mcp_tool', status },
      ]);
      expect(JSON.stringify(activity)).not.toContain('private');
    }
  });

  it('retains bounded parent, subagent, and background identity', () => {
    expect(
      events({
        type: 'item.started',
        item: {
          id: 'collab-1',
          type: 'collab_tool_call',
          parent_id: 'parent-1',
          receiver_thread_ids: ['agent-7'],
          background: true,
          status: 'pending',
          prompt: 'must never enter activity',
        },
      }),
    ).toContainEqual({
      kind: 'session_activity',
      operationId: 'collab-1',
      parentOperationId: 'parent-1',
      station: 'agents',
      status: 'waiting',
      at: 1_700_000_000_000,
      label: 'Agent task',
      source: 'codex',
      agentId: 'agent-7',
      agentType: 'subagent',
      background: true,
      action: 'agent_dispatch',
    });
  });

  it('projects a redacted display-only command summary without copying output', () => {
    const activity = events({
      type: 'item.completed',
      item: {
        id: 'cmd-summary',
        type: 'command_execution',
        status: 'completed',
        command:
          'API_TOKEN=secret-token curl --password hunter2 https://user:pass@example.test',
        aggregated_output: 'raw-output-must-not-enter-activity',
      },
    }).find((event) => event.kind === 'session_activity');

    expect(activity).toMatchObject({
      kind: 'session_activity',
      action: 'shell_command',
      commandSummary: expect.stringContaining('curl'),
    });
    expect(JSON.stringify(activity)).not.toContain('secret-token');
    expect(JSON.stringify(activity)).not.toContain('hunter2');
    expect(JSON.stringify(activity)).not.toContain('user:pass');
    expect(JSON.stringify(activity)).not.toContain(
      'raw-output-must-not-enter-activity',
    );
  });

  it.each([
    ['failed', 'failed', 'provider_error'],
    ['declined', 'blocked', 'permission_denied'],
    ['interrupted', 'cancelled', 'cancelled'],
  ] as const)(
    'maps terminal status %s without error text',
    (raw, status, errorClass) => {
      expect(
        events({
          type: 'item.completed',
          item: {
            id: 'cmd-2',
            type: 'command_execution',
            status: raw,
            aggregated_output: 'secret output',
            error: { message: 'secret error' },
          },
        }),
      ).toContainEqual({
        kind: 'session_activity',
        operationId: 'cmd-2',
        station: 'shell',
        status,
        at: 1_700_000_000_000,
        label: 'Shell operation',
        source: 'codex',
        errorClass,
        action: 'shell_command',
      });
    },
  );

  it('maps app-server-only structured marks without claiming exec support', () => {
    expect(
      events({
        method: 'model/rerouted',
        params: { turnId: 'turn-1', fromModel: 'old', toModel: 'gpt-6.1-sol' },
      }),
    ).toEqual([
      {
        kind: 'session_activity',
        operationId: 'model-switch:turn-1',
        station: 'model',
        status: 'completed',
        at: 1_700_000_000_000,
        label: 'Model switch',
        source: 'codex',
        model: 'gpt-6.1-sol',
        mark: 'model_switch',
        action: 'model_switch',
      },
    ]);
    expect(
      events({
        method: 'thread/compacted',
        params: { threadId: 'thread-1' },
      }),
    ).toEqual([
      {
        kind: 'session_activity',
        operationId: 'compact:thread-1',
        station: 'memory',
        status: 'completed',
        at: 1_700_000_000_000,
        label: 'Context compaction',
        source: 'codex',
        mark: 'context_compaction',
        action: 'context_compaction',
      },
    ]);
  });

  it('maps the official subAgentActivity kind as background lifecycle', () => {
    expect(
      events({
        method: 'item/completed',
        params: {
          item: {
            type: 'subAgentActivity',
            id: 'subagent-1',
            kind: 'interrupted',
            agentThreadId: 'thread-child',
            agentPath: 'thread-child',
          },
        },
      }),
    ).toContainEqual({
      kind: 'session_activity',
      operationId: 'subagent-1',
      station: 'agents',
      status: 'cancelled',
      at: 1_700_000_000_000,
      label: 'Agent task',
      source: 'codex',
      agentId: 'thread-child',
      agentType: 'subagent',
      background: true,
      errorClass: 'cancelled',
      action: 'subagent_activity',
    });
  });

  it('does not mark completed commentary as answer-ready', () => {
    expect(
      events({
        method: 'item/completed',
        params: {
          item: {
            type: 'agentMessage',
            id: 'commentary-1',
            phase: 'commentary',
            status: 'completed',
          },
        },
      }).some(
        (event) =>
          event.kind === 'session_activity' && event.mark === 'answer_ready',
      ),
    ).toBe(false);
  });

  it('drops malformed activity and never copies raw content into it', () => {
    expect(
      events({
        type: 'item.started',
        item: {
          type: 'command_execution',
          command: 'curl https://secret.invalid',
          cwd: '/private/path',
        },
      }).filter((event) => event.kind === 'session_activity'),
    ).toEqual([]);

    const [activity] = events({
      type: 'item.started',
      item: {
        id: 'cmd\u202e-secret',
        type: 'command_execution',
        command: 'curl https://secret.invalid',
      },
    }).filter((event) => event.kind === 'session_activity');
    expect(JSON.stringify(activity)).toContain('curl');
    expect(JSON.stringify(activity)).not.toContain('secret.invalid');
    expect(activity).toMatchObject({ commandSummary: 'curl [url]' });
    expect(activity).toMatchObject({ operationId: 'cmd-secret' });
  });

  it('reports honest exec-json degraded fidelity', () => {
    expect(new CodexHarness().capabilities().activityFidelity).toEqual({
      level: 'degraded',
      protocol: 'exec-json',
      unavailable: ['skills', 'hooks', 'memory', 'model'],
    });
  });

  it('does not throw on hostile records', () => {
    const hostile = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(hostile, 'type', {
      get: vi.fn(() => {
        throw new Error('hostile getter');
      }),
    });
    expect(() => normalizeCodex(hostile)).not.toThrow();
    expect(normalizeCodex(hostile)).toEqual([]);
  });
});
