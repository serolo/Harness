import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  ClaudeActivityObserver,
  claudeActivityObserverTest,
  forwardClaudeHookInput,
} from './claudeActivityObserver';

const cleanup: string[] = [];

afterEach(() => {
  for (const path of cleanup.splice(0)) {
    rmSync(path, { recursive: true, force: true });
  }
});

describe('Claude activity observer protocol', () => {
  it.each([
    ['PreToolUse', 'running'],
    ['PostToolUse', 'completed'],
  ] as const)(
    'classifies MCP activity from the %s hook',
    (eventName, status) => {
      expect(
        claudeActivityObserverTest.activityFromHook({
          token: 'token',
          nonce: 'nonce',
          eventName,
          sessionId: 'session-1',
          toolUseId: 'mcp-1',
          toolName: 'mcp__example__read_task',
        }),
      ).toMatchObject({
        operationId: 'claude:tool:mcp-1',
        station: 'mcp',
        action: 'mcp_tool',
        label: 'MCP call',
        status,
      });
    },
  );

  it('uses constant-time-compatible authentication and rejects malformed frames', () => {
    expect(claudeActivityObserverTest.authorized('secret', 'secret')).toBe(
      true,
    );
    expect(claudeActivityObserverTest.authorized('secret', 'wrong!')).toBe(
      false,
    );
    expect(claudeActivityObserverTest.authorized('', '')).toBe(false);
    expect(
      claudeActivityObserverTest.parseHookFrame('{"prompt":"secret"}'),
    ).toBeNull();
    expect(() => claudeActivityObserverTest.parseHookFrame('{')).toThrow();
  });

  it('maps lifecycle records to bounded content-free activity', () => {
    const event = claudeActivityObserverTest.activityFromHook({
      token: 'token',
      nonce: 'nonce',
      eventName: 'PermissionDenied',
      sessionId: 'session-1',
      toolUseId: 'tool-1',
      toolName: 'Bash',
    });
    expect(event).toMatchObject({
      kind: 'session_activity',
      operationId: 'claude:tool:tool-1',
      station: 'shell',
      status: 'blocked',
      errorClass: 'permission_denied',
    });
    expect(JSON.stringify(event)).not.toContain('prompt');
  });

  it.each([
    ['SessionStart', 'model', 'running'],
    ['UserPromptSubmit', 'model', 'running'],
    ['PreToolUse', 'shell', 'running'],
    ['PermissionRequest', 'shell', 'waiting'],
    ['PostToolUse', 'shell', 'completed'],
    ['PostToolUseFailure', 'shell', 'failed'],
    ['PermissionDenied', 'shell', 'blocked'],
    ['SubagentStart', 'agents', 'running'],
    ['SubagentStop', 'agents', 'completed'],
    ['Stop', 'model', 'completed'],
    ['StopFailure', 'model', 'failed'],
    ['PreCompact', 'memory', 'running'],
    ['PostCompact', 'memory', 'completed'],
    ['PreModelSwitch', 'model', 'running'],
    ['PostModelSwitch', 'model', 'completed'],
    ['SessionEnd', 'model', 'completed'],
  ] as const)('maps %s to %s/%s', (eventName, station, status) => {
    const event = claudeActivityObserverTest.activityFromHook({
      token: 'token',
      nonce: `nonce-${eventName}`,
      eventName,
      sessionId: 'session-1',
      toolUseId:
        eventName.includes('Tool') || eventName.includes('Permission')
          ? 'tool-1'
          : undefined,
      toolName:
        eventName.includes('Tool') || eventName.includes('Permission')
          ? 'Bash'
          : undefined,
      agentId: eventName.includes('Subagent') ? 'agent-1' : undefined,
      agentType: eventName.includes('Subagent') ? 'code-review' : undefined,
    });
    expect(event).toMatchObject({ station, status });
    if (eventName.includes('Subagent')) {
      expect(event).toMatchObject({ agentLabel: 'code review' });
    }
    if (eventName === 'Stop') {
      expect(event).toMatchObject({
        mark: 'answer_ready',
        label: 'Answer ready',
      });
    }
  });

  it('resolves the packaged hook beside main rather than inside the chunks directory', () => {
    expect(
      claudeActivityObserverTest.resolveHookEntry(
        '/app/out/main/chunks/claudeActivityObserver-abc.js',
      ),
    ).toBe('/app/out/main/claude-activity-hook.js');
    expect(
      claudeActivityObserverTest.resolveHookEntry(
        '/repo/src/main/harness/claudeActivityObserver.ts',
      ),
    ).toBe('/repo/src/main/harness/claude-activity-hook.js');
  });

  it('forwards only allowlisted fields and drops raw hook payload content', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'claude-hook-test-'));
    cleanup.push(dir);
    const socketPath =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\claude-hook-test-${randomBytes(8).toString('hex')}`
        : join(dir, 'hook.sock');
    const token = randomBytes(16).toString('hex');
    const authFile = join(dir, 'auth.json');
    writeFileSync(authFile, JSON.stringify({ socketPath, token }), {
      mode: 0o600,
    });

    let resolveFrame!: (value: string) => void;
    const frame = new Promise<string>((resolve) => {
      resolveFrame = resolve;
    });
    const server = createServer((socket) => {
      let body = '';
      socket.on('data', (chunk) => {
        body += chunk.toString('utf8');
        if (body.includes('\n')) {
          resolveFrame(body);
          socket.end('{"ok":true}\n');
        }
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });

    try {
      await forwardClaudeHookInput(
        authFile,
        JSON.stringify({
          hook_event_name: 'PreToolUse',
          session_id: 'session-1',
          tool_use_id: 'tool-1',
          tool_name: 'Read',
          prompt: 'private prompt',
          tool_input: { file_path: '/private/path' },
          tool_result: 'private output',
          error: 'private refusal reason',
        }),
      );
      const received = await frame;
      expect(received).toContain('"eventName":"PreToolUse"');
      expect(received).toContain('"toolUseId":"tool-1"');
      expect(received).not.toContain('private prompt');
      expect(received).not.toContain('/private/path');
      expect(received).not.toContain('private output');
      expect(received).not.toContain('private refusal reason');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('rejects oversize and unknown hook messages without connecting', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'claude-hook-drop-'));
    cleanup.push(dir);
    const authFile = join(dir, 'auth.json');
    writeFileSync(
      authFile,
      JSON.stringify({ socketPath: join(dir, 'missing.sock'), token: 'token' }),
    );
    await expect(
      forwardClaudeHookInput(
        authFile,
        JSON.stringify({ hook_event_name: 'Unknown', prompt: 'x' }),
      ),
    ).resolves.toBeUndefined();
    await expect(
      forwardClaudeHookInput(authFile, 'x'.repeat(70 * 1024)),
    ).resolves.toBeUndefined();
  });

  it('rejects bad auth and replay, then removes owner-only turn material', async () => {
    const events: unknown[] = [];
    const observer = await ClaudeActivityObserver.create({
      push: (event) => events.push(event),
      end: () => undefined,
      error: () => undefined,
    });
    const wrapper = observer.hook.args.at(-1)!;
    const privateDir = dirname(wrapper);
    const auth = JSON.parse(
      readFileSync(join(privateDir, 'auth.json'), 'utf8'),
    ) as {
      socketPath: string;
      token: string;
    };
    const send = async (token: string, nonce: string): Promise<void> => {
      await new Promise<void>((resolve) => {
        const socket = createConnection(auth.socketPath);
        const finish = (): void => {
          socket.destroy();
          resolve();
        };
        socket.once('connect', () =>
          socket.write(
            `${JSON.stringify({
              token,
              nonce,
              eventName: 'SessionStart',
              sessionId: 'session-1',
            })}\n`,
          ),
        );
        socket.once('data', finish);
        socket.once('close', resolve);
        socket.once('error', finish);
        socket.setTimeout(1_500, finish);
      });
    };

    await send('wrong-token', 'nonce-1');
    expect(events).toHaveLength(0);
    await send(auth.token, 'nonce-2');
    expect(events).toHaveLength(1);
    await send(auth.token, 'nonce-2');
    expect(events).toHaveLength(1);
    observer.revoke();
    await expect.poll(() => existsSync(privateDir)).toBe(false);
  });

  it('writes the hook wrapper for injected Node without Electron mode', async () => {
    const observer = await ClaudeActivityObserver.create(
      {
        push: () => undefined,
        end: () => undefined,
        error: () => undefined,
      },
      { executable: '/app/node', kind: 'node' },
    );
    const wrapper = observer.hook.args.at(-1)!;
    try {
      const source = readFileSync(wrapper, 'utf8');
      expect(source).toContain('/app/node');
      expect(source).not.toContain('ELECTRON_RUN_AS_NODE');
    } finally {
      observer.revoke();
    }
  });
});
