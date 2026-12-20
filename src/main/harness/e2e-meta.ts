// Test-only deterministic provider seam for the built Electron meta-harness E2E.
// It models a provider invoking the real capability broker while leaving registry,
// IPC, DB, worktree allocation, scheduling, claims, and supervisor lifecycle intact.

import { readFile } from 'node:fs/promises';
import type {
  AgentEvent,
  DetectResult,
  Harness,
  HarnessCapabilities,
  HarnessId,
  SessionActivityEvent,
  StartTurnOpts,
  TurnHandle,
} from '@shared/harness';
import type { AgentDispatchSummary } from '@shared/agents';
import type { StreamSink } from '@shared/ipc';
import { callBroker, type BrokerAuth } from '../meta-harness/proxy-client';

const TWO_CHILDREN_MARKER = 'E2E_META_TWO_CHILDREN';
const HOLD_MARKER = 'E2E_META_HOLD';

function controlAuthPath(opts: StartTurnOpts): string | undefined {
  return opts.mcpConfig.find((server) => server.name === 'harness-meta-control')
    ?.env?.['HARNESS_META_CONTROL_FILE'];
}

async function loadControlAuth(path: string): Promise<BrokerAuth> {
  const parsed = JSON.parse(
    await readFile(path, 'utf8'),
  ) as Partial<BrokerAuth>;
  if (!parsed.socketPath || !parsed.token)
    throw new Error('invalid E2E control configuration');
  return { socketPath: parsed.socketPath, token: parsed.token };
}

async function dispatch(
  auth: BrokerAuth,
  role: string,
  purpose: string,
  prompt: string,
): Promise<AgentDispatchSummary> {
  return (await callBroker(auth, 'dispatch', {
    role,
    purpose,
    prompt,
  })) as AgentDispatchSummary;
}

async function awaitDispatches(
  auth: BrokerAuth,
  dispatchIds: string[],
): Promise<AgentDispatchSummary[]> {
  return (await callBroker(auth, 'await_dispatches', {
    dispatchIds,
    timeoutMs: 10_000,
  })) as AgentDispatchSummary[];
}

async function runPollyScenario(auth: BrokerAuth): Promise<string> {
  const [implementer, investigator] = await Promise.all([
    dispatch(auth, 'implementer', 'implement', 'Implement the E2E slice.'),
    dispatch(auth, 'investigator', 'research', 'Investigate the E2E slice.'),
  ]);
  await awaitDispatches(auth, [implementer.id, investigator.id]);
  await callBroker(auth, 'continue_dispatch', {
    dispatchId: implementer.id,
    prompt: 'Continue in the same child workspace and provider session.',
  });
  await awaitDispatches(auth, [implementer.id]);
  return 'Two isolated children completed and the implementation child continued.';
}

async function runDebbyScenario(auth: BrokerAuth): Promise<string> {
  const partners = await Promise.all([
    dispatch(
      auth,
      'claude-partner',
      'research',
      'Answer independently as Claude.',
    ),
    dispatch(
      auth,
      'codex-partner',
      'research',
      'Answer independently as Codex.',
    ),
  ]);
  const partnerResults = await awaitDispatches(
    auth,
    partners.map((item) => item.id),
  );
  const partnerContext = partnerResults
    .map((item) => `${item.role}: ${item.summary ?? ''}`)
    .join('\n');
  const critics = await Promise.all([
    dispatch(
      auth,
      'claude-critic',
      'critique',
      `Critique the partner answers.\n${partnerContext}`,
    ),
    dispatch(
      auth,
      'codex-critic',
      'critique',
      `Critique the partner answers.\n${partnerContext}`,
    ),
  ]);
  await awaitDispatches(
    auth,
    critics.map((item) => item.id),
  );
  return 'Debby synthesis preserves both partner answers and both critiques.';
}

/** Exercise the shipped stdio entry, private broker and visible guest together. */
async function browserScenario(opts: StartTurnOpts): Promise<string> {
  const config = opts.mcpConfig.find((item) => item.name === 'harness-browser');
  if (!opts.revokeBrowser || !config || config.command !== process.execPath)
    return 'No shared browser';
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } =
    await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'harness-e2e', version: '1.0' });
  try {
    await client.connect(new StdioClientTransport(config));
    const url = opts.displayPrompt?.split(' ')[1];
    if (url) {
      const result = await client.callTool({
        name: 'navigate',
        arguments: { url },
      });
      if (
        result.isError ||
        !JSON.stringify(result.content).includes('Navigated')
      )
        throw new Error('Browser launch failed');
    }
    const password = 'fixture-login-' + crypto.randomUUID();
    for (const [name, args, marker] of [
      ['inspect', {}, 'input password'],
      ['fill', { selector: '#login', value: password }, 'Filled'],
      ['inspect', {}, 'Submit order'],
      ['click', { selector: '#sign-in' }, 'Clicked'],
      ['check', { text: 'Signed in' }, 'PASS:'],
      ['fill', { selector: '#item', value: 'fixture-value' }, 'Filled'],
      ['click', { selector: '#submit' }, 'Clicked'],
      ['check', { text: 'Order placed' }, 'PASS:'],
    ] as const) {
      const result = await client.callTool({ name, arguments: args });
      const response = JSON.stringify(result.content);
      if (
        result.isError ||
        !response.includes(marker) ||
        response.includes(password)
      )
        throw new Error('Browser scenario failed at ' + name);
    }
    return 'Browser scenario passed';
  } finally {
    await client.close();
  }
}

export class E2EMetaHarness implements Harness {
  constructor(readonly id: HarnessId) {}

  capabilities(): HarnessCapabilities {
    return {
      supportsResume: true,
      supportsMcp: true,
      supportsPlanMode: true,
      rawTerminalFallback: true,
      supportsReadOnlyMode: true,
      supportsReadOnlyMcp: true,
      supportsScopedWriteMode: true,
      activityFidelity: {
        level: 'full',
        protocol: 'e2e-structured-v1',
      },
    };
  }

  async detect(): Promise<DetectResult> {
    return {
      installed: true,
      authenticated: true,
      version: 'e2e-meta-1.0.0',
    };
  }

  startTurn(
    opts: StartTurnOpts,
    sink: StreamSink<AgentEvent>,
  ): Promise<TurnHandle> {
    let finished = false;
    let interrupted = false;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      sink.end();
    };
    const terminal = (event: AgentEvent): void => {
      if (finished || interrupted) return;
      sink.push(event);
      finish();
    };
    const controlPath = controlAuthPath(opts);

    const run = async (): Promise<void> => {
      if (opts.prompt.includes(HOLD_MARKER) && controlPath) return;
      try {
        let summary = `Working on: ${opts.prompt.trim().slice(0, 160)}`;
        if (opts.displayPrompt?.split(' ')[0] === 'E2E_VALIDATE_BROWSER') {
          summary = await browserScenario(opts);
        } else if (controlPath) {
          const auth = await loadControlAuth(controlPath);
          if (opts.prompt.includes(TWO_CHILDREN_MARKER))
            summary = await runPollyScenario(auth);
          else if (
            opts.prompt.includes('claude-partner') &&
            opts.prompt.includes('codex-partner')
          )
            summary = await runDebbyScenario(auth);
        }
        if (finished || interrupted) return;
        sink.push({
          kind: 'todo_update',
          todos: [
            {
              id: 'understand',
              body: 'Understand the request',
              done: true,
              source: 'agent',
              status: 'completed',
            },
            {
              id: 'apply',
              body: 'Apply the change',
              done: false,
              source: 'agent',
              status: 'in_progress',
            },
          ],
        });
        const activityDelayMs = opts.prompt.includes('show activity') ? 90 : 0;
        const activityEvents = [
          {
            kind: 'session_activity',
            operationId: 'e2e-model',
            station: 'model',
            status: 'running',
            label: 'Model response',
            action: 'model_response',
            source: 'harness',
            agentType: 'coordinator',
            context: { usedTokens: 72_000, maxTokens: 100_000 },
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-shell',
            parentOperationId: 'e2e-model',
            station: 'shell',
            status: 'running',
            label: 'Shell operation',
            action: 'shell_command',
            commandSummary: 'npm test -- session-activity',
            source: 'harness',
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-agent-dispatch',
            parentOperationId: 'e2e-model',
            station: 'agents',
            status: 'completed',
            label: 'Agent task',
            action: 'agent_dispatch',
            source: 'harness',
            agentId: 'e2e-worker',
            agentType: 'subagent',
            background: true,
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-file',
            parentOperationId: 'e2e-model',
            station: 'files',
            status: 'running',
            label: 'File operation',
            action: 'file_edit',
            source: 'harness',
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-agent',
            parentOperationId: 'e2e-model',
            station: 'agents',
            status: 'running',
            label: 'Agent task',
            action: 'subagent_activity',
            source: 'harness',
            agentId: 'e2e-worker',
            agentType: 'subagent',
            background: true,
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-hook',
            parentOperationId: 'e2e-model',
            station: 'hooks',
            status: 'running',
            label: 'Hook invocation',
            action: 'hook_invocation',
            source: 'harness',
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-file',
            station: 'files',
            status: 'completed',
            label: 'File operation',
            action: 'file_edit',
            source: 'harness',
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-hook',
            station: 'hooks',
            status: 'completed',
            label: 'Hook invocation',
            action: 'hook_invocation',
            source: 'harness',
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-shell',
            station: 'shell',
            status: 'failed',
            label: 'Shell operation',
            action: 'shell_command',
            commandSummary: 'npm test -- session-activity',
            source: 'harness',
            errorClass: 'process_error',
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-model-switch',
            station: 'model',
            status: 'completed',
            label: 'Model switch',
            source: 'harness',
            mark: 'model_switch',
            action: 'model_switch',
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-compaction',
            station: 'memory',
            status: 'completed',
            label: 'Context compaction',
            source: 'harness',
            mark: 'context_compaction',
            action: 'context_compaction',
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-answer-ready',
            station: 'model',
            status: 'completed',
            label: 'Answer ready',
            source: 'harness',
            mark: 'answer_ready',
            action: 'answer_ready',
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-agent',
            station: 'agents',
            status: 'completed',
            label: 'Agent task',
            action: 'subagent_activity',
            source: 'harness',
            agentId: 'e2e-worker',
            agentType: 'subagent',
            background: true,
          },
          {
            kind: 'session_activity',
            operationId: 'e2e-model',
            station: 'model',
            status: 'completed',
            label: 'Model response',
            action: 'model_response',
            source: 'harness',
          },
        ] satisfies Omit<SessionActivityEvent, 'at'>[];
        for (const event of activityEvents) {
          if (activityDelayMs > 0) {
            await new Promise((resolve) =>
              setTimeout(resolve, activityDelayMs),
            );
          }
          if (finished || interrupted) return;
          sink.push({ ...event, at: Date.now() });
        }
        sink.push({ kind: 'text', delta: summary });
        terminal({
          kind: 'turn_end',
          usage: { inputTokens: 12, outputTokens: 34 },
        });
      } catch (error) {
        if (finished || interrupted) return;
        terminal({
          kind: 'error',
          message: error instanceof Error ? error.message : 'E2E turn failed',
        });
      }
    };
    setTimeout(() => void run(), 5).unref?.();

    return Promise.resolve({
      sessionId: opts.sessionId ?? `e2e-${this.id}-${crypto.randomUUID()}`,
      interrupt: async () => {
        if (finished) return;
        interrupted = true;
        sink.push({ kind: 'turn_end' });
        finish();
      },
    });
  }
}
