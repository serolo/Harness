// Real Rust stdio server and independent TypeScript SDK. Only Desktop's
// socket is synthetic. Debug fixture mode never reads the user's Keychain.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cli = process.env.HARNESS_TEST_CLI;
const methods = [
  'doctor',
  'pair',
  'project.list',
  'project.add',
  'project.remove',
  'workspace.list',
  'workspace.create',
  'operation.watch',
  'workspace.archive',
  'chat.list',
  'chat.create',
  'chat.rename',
  'chat.history',
  'chat.send',
  'session.status',
  'session.wait',
  'session.stop',
  'session.finish',
  'question.list',
  'question.answer',
  'task.list',
  'task.run',
  'task.status',
  'run.plan',
  'run.start',
  'run.status',
  'run.wait',
  'run.cancel',
  'run.resume',
  'run.retry',
];
const allScopes = [
  'metadata',
  'register',
  'remove',
  'workspace',
  'setup',
  'archive',
  'chat',
  'history',
  'submit',
  'observe',
  'stop',
  'finish',
  'questions',
  'answer',
  'tasks',
  'run',
  'orchestrate',
];
type Frame = {
  requestId: string;
  method: string;
  params: Record<string, unknown>;
  token?: string;
};
const manifest = {
  items: [
    {
      id: 'item',
      projectId: 'p1',
      source: { jira: 'ABC-123' },
      provider: 'codex',
      instructions: 'Review',
      access: 'read-only',
      dependsOn: [],
    },
  ],
  concurrency: 2,
  maxTurns: 32,
  timeoutSeconds: 600,
  failurePolicy: 'continue',
};
const batch = {
  runId: 'r1',
  planId: 'plan1',
  status: 'completed',
  items: [
    {
      id: 'item',
      projectId: 'p1',
      status: 'completed',
      workspaceId: 'w1',
      chatId: 'c1',
      turnId: 't1',
      attemptId: 'attempt1',
    },
  ],
};
const project = { projectId: 'p1', name: 'Demo' };
const history = {
  turns: [
    {
      turnId: 'turn-1',
      user: 'Review',
      assistant: '🚀'.repeat(3000) + 'end-of-report',
      status: 'completed',
    },
  ],
};
const canary = 'not-for-logs-8942';

describe.runIf(cli && process.platform !== 'win32')(
  'harness mcp over stdio',
  () => {
    let home: string;
    let server: Server;
    let client: Client;
    let paired: boolean;
    let scopes: string[];
    let features: string[];
    let host: 'electron' | 'tauri';
    let wait: 'running' | 'completed' | 'blocked';
    let denied: boolean;
    let stderr: string;
    const requests: Frame[] = [];
    const blocked = new Set<Socket>();
    const protocolError = vi.fn();
    const env = () => ({ HOME: home, HARNESS_TEST_FIXTURE: '2' });
    const call = (
      name: string,
      args: Record<string, unknown> = {},
      signal?: AbortSignal,
    ) =>
      client.callTool({ name, arguments: args }, undefined, {
        timeout: 3500,
        signal,
      });

    function respond(socket: Socket, frame: Frame) {
      requests.push(frame);
      const reply = (body: object) => {
        socket.end(
          JSON.stringify({ version: 1, requestId: frame.requestId, ...body }) +
            '\n',
        );
      };
      const ok = (data: object) => reply({ ok: true, data });
      if (frame.method === 'doctor') {
        const discover = frame.params.includeScopes === true;
        return ok({
          host,
          instanceId: 'fixture',
          version: '1',
          features,
          paired: discover && paired,
          ...(discover && paired ? { scopes } : {}),
        });
      }
      if (!denied) {
        if (frame.method === 'run.plan')
          return ok({
            manifest,
            planId: 'plan1',
            digest: 'a'.repeat(64),
            approvals: ['Review'],
            setup: [],
          });
        if (frame.method.startsWith('run.')) return ok(batch);
        if (frame.method === 'chat.history') return ok(history);
        if (frame.method === 'project.list') return ok({ projects: [project] });
        if (frame.method === 'chat.send') return ok({ turnId: 'turn-1' });
        if (frame.method === 'session.wait') {
          if (wait === 'blocked') {
            blocked.add(socket);
            socket.once('close', () => blocked.delete(socket));
            return;
          }
          const done = wait === 'completed';
          const sequence = done ? 2 : 1;
          const cursor = 'epoch:' + sequence;
          return ok({
            done,
            cursor,
            events:
              frame.params.cursor === cursor
                ? []
                : [
                    {
                      version: 1,
                      instanceId: 'fixture',
                      sequence,
                      cursor,
                      turnId: 'turn-1',
                      chatId: 'c1',
                      workspaceId: 'w1',
                      status: wait,
                      type: done ? 'terminal' : 'snapshot',
                    },
                  ],
          });
        }
      }
      reply({
        ok: false,
        error: { code: 'denied', message: canary, retryable: false },
      });
    }

    beforeEach(async () => {
      home = mkdtempSync('/tmp/harness-mcp-');
      const dir = join(home, '.harness', 'control');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const path = join(dir, 'default.sock');
      requests.length = 0;
      protocolError.mockClear();
      scopes = allScopes;
      features = methods;
      host = 'electron';
      paired = true;
      denied = false;
      stderr = '';
      wait = 'running';
      server = createServer((socket) => {
        let buffer = '';
        socket.setEncoding('utf8');
        socket.on('data', (chunk: string) => {
          buffer += chunk;
          const newline = buffer.indexOf('\n');
          if (newline >= 0)
            respond(socket, JSON.parse(buffer.slice(0, newline)));
        });
      });
      server.listen(path);
      await once(server, 'listening');
      chmodSync(path, 0o600);
      const transport = new StdioClientTransport({
        command: cli!,
        args: ['mcp'],
        env: env(),
        stderr: 'pipe',
      });
      transport.stderr?.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      client = new Client({ name: 'harness-integration', version: '1.0.0' });
      client.onerror = protocolError;
      await client.connect(transport);
    });
    afterEach(async () => {
      await client.close();
      for (const socket of blocked) socket.destroy();
      server.close();
      rmSync(home, { recursive: true, force: true });
      expect(protocolError).not.toHaveBeenCalled();
      expect(requests.some((r) => r.token !== undefined)).toBe(false);
      expect(stderr).not.toContain(canary);
    });
    it('publishes only the explicit v1 tools with schema and safety annotations', async () => {
      expect(client.getServerCapabilities()?.tools).toBeDefined();
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(
        [
          'list_projects',
          'add_project',
          'list_workspaces',
          'create_workspace',
          'get_operation',
          'list_chats',
          'create_chat',
          'rename_chat',
          'get_chat_history',
          'send_message',
          'get_turn',
          'wait_for_turn',
          'stop_turn',
          'list_questions',
          'answer_question',
          'list_tasks',
          'run_task',
          'get_task_status',
          'plan_run',
          'start_run',
          'get_run',
          'wait_for_run',
          'cancel_run',
          'resume_run',
          'retry_run',
        ].sort(),
      );
      for (const tool of tools) {
        expect(tool.inputSchema).toMatchObject({
          type: 'object',
          additionalProperties: false,
        });
        expect(tool.annotations?.readOnlyHint).toBe(
          /^(list_|get_|wait_)/.test(tool.name),
        );
      }
      expect(
        tools.find((t) => t.name === 'stop_turn')?.annotations?.destructiveHint,
      ).toBe(true);
      expect(
        tools.find((t) => t.name === 'send_message')?.inputSchema.required,
      ).toEqual(expect.arrayContaining(['chatId', 'message']));
    });

    it('keeps batch tools gated and maps each command to one explicit action', async () => {
      const names = async () =>
        (await client.listTools()).tools.map((t) => t.name);
      scopes = ['workspace', 'chat', 'submit', 'run'];
      expect((await names()).filter((n) => n.endsWith('_run'))).toEqual([]);
      expect((await call('plan_run', { manifest })).isError).toBe(true);
      scopes = ['orchestrate'];
      expect(await names()).toEqual(
        expect.arrayContaining(['get_run', 'wait_for_run', 'cancel_run']),
      );
      expect(
        (await names()).filter((n) =>
          ['start_run', 'retry_run', 'resume_run'].includes(n),
        ),
      ).toEqual([]);
      expect((await call('start_run', { planId: 'plan1' })).isError).toBe(true);
      expect(requests.some((r) => r.method.startsWith('run.'))).toBe(false);
      scopes = allScopes;
      const plan = await call('plan_run', { manifest });
      expect(plan.structuredContent).toMatchObject({
        planId: 'plan1',
        manifest,
      });
      for (const name of [
        'start_run',
        'get_run',
        'wait_for_run',
        'cancel_run',
        'resume_run',
        'retry_run',
      ]) {
        const result = await call(
          name,
          name === 'start_run' ? { planId: 'plan1' } : { runId: 'r1' },
        );
        expect(result.structuredContent).toMatchObject(batch);
      }
      expect(
        requests
          .filter((r) => r.method.startsWith('run.'))
          .map((r) => [r.method, r.params]),
      ).toEqual([
        ['run.plan', { manifest }],
        ['run.start', { planId: 'plan1' }],
        ...['status', 'wait', 'cancel', 'resume', 'retry'].map((verb) => [
          'run.' + verb,
          { runId: 'r1' },
        ]),
      ]);
    });

    it('exposes only supported metadata on the read-only Tauri development host', async () => {
      host = 'tauri';
      scopes = ['metadata'];
      features = [
        'doctor',
        'project.list',
        'workspace.list',
        'workspace.get',
        'chat.list',
        'chat.get',
      ];
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([
        'list_chats',
        'list_projects',
        'list_workspaces',
      ]);
      expect((await call('list_projects')).structuredContent).toEqual({
        projects: [project],
      });
      const deniedSend = await call('send_message', {
        chatId: 'c1',
        message: 'Review',
      });
      expect(deniedSend.isError).toBe(true);
      expect(requests.some((r) => r.method === 'chat.send')).toBe(false);
    });

    it('filters discovery by grants and host features and rechecks revocation on calls', async () => {
      scopes = ['metadata', 'submit'];
      features = ['doctor', 'project.list', 'chat.send'];
      const names = async () =>
        (await client.listTools()).tools.map((t) => t.name).sort();
      expect(await names()).toEqual(['list_projects', 'send_message']);
      scopes = ['metadata'];
      const send = await call('send_message', {
        chatId: 'c1',
        message: 'test',
      });
      expect(send.isError).toBe(true);
      expect(requests.some((r) => r.method === 'chat.send')).toBe(false);
      expect(await names()).toEqual(['list_projects']);
      paired = false;
      expect(await names()).toEqual([]);
      const unpaired = await call('list_projects');
      expect(unpaired.isError).toBe(true);
      expect(JSON.stringify(unpaired.content)).toMatch(/pair/i);
      paired = true;
      expect(await names()).toEqual(['list_projects']);
    });

    it('rejects invalid inputs before dispatch, sanitizes host errors and keeps serving', async () => {
      for (const args of [
        { chatId: 'c1' },
        { chatId: 'c1', message: '' },
        { chatId: 'c1', message: canary, token: 'bad' },
      ]) {
        const result = await call('send_message', args);
        expect(result.isError).toBe(true);
        expect(JSON.stringify(result)).not.toContain(canary);
      }
      expect(requests.every((r) => r.method === 'doctor')).toBe(true);
      denied = true;
      const deniedResult = await call('list_projects');
      expect(deniedResult).toMatchObject({
        isError: true,
        structuredContent: { error: { code: 'denied' } },
      });
      expect(JSON.stringify(deniedResult)).not.toContain(canary);
      denied = false;
      expect((await call('list_projects')).structuredContent).toEqual({
        projects: [project],
      });
    });

    it('blocks unlisted operations, mixed sources, invalid waits and oversized messages before dispatch', async () => {
      const cases: [string, Record<string, unknown>][] = [
        ['session.finish', { turnId: 'turn-1' }],
        ['get_turn', { turnId: 'turn-1', requestId: 'unexpected' }],
        ['create_workspace', { projectId: 'p1', current: true, base: 'main' }],
        [
          'create_workspace',
          { projectId: 'p1', current: true, setup: 'default', readyPort: 8081 },
        ],
        [
          'create_workspace',
          { projectId: 'p1', current: true, setup: 'echo forbidden' },
        ],
        ['wait_for_turn', { turnId: 'turn-1', cursor: 'epoch:1' }],
        ['wait_for_turn', { turnId: 'turn-1', timeoutSeconds: 0 }],
        ['wait_for_turn', { turnId: 'turn-1', timeoutSeconds: 21 }],
        ['send_message', { chatId: 'c1', message: 'a'.repeat(65537) }],
      ];
      for (const [name, args] of cases) {
        expect((await call(name, args)).isError, name).toBe(true);
      }
      expect(requests.every((r) => r.method === 'doctor')).toBe(true);
    });

    it('preserves project defaults, explicit skip and saved script names', async () => {
      const { tools } = await client.listTools();
      const create = tools.find((t) => t.name === 'create_workspace')!;
      expect(create.inputSchema.properties?.setup).not.toHaveProperty(
        'default',
      );
      const base = { projectId: 'p1', current: true };
      const cases = [
        base,
        { ...base, setup: [] },
        { ...base, setup: ['server'] },
      ];
      await call('create_workspace', { ...base, setup: 'default' });
      for (const args of cases) await call('create_workspace', args);
      expect(
        requests
          .filter((r) => r.method === 'workspace.create')
          .map((r) => r.params),
      ).toEqual([base, ...cases]);
    });

    it('bounds large history text in UTF-8 bytes while preserving the structured result', async () => {
      const result = await call('get_chat_history', { chatId: 'c1', last: 1 });
      expect(result.structuredContent).toEqual(history);
      const [{ text }] = result.content as { text: string }[];
      expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(8192);
      expect(text).toContain('🚀');
      expect(text).not.toContain('�');
      expect(text).toMatch(
        /… \[truncated, full result in structuredContent\]$/,
      );
    });

    it('matches the CLI read and delivers an accepted turn with bounded, resumable waits', async () => {
      const { stdout } = await promisify(execFile)(
        cli!,
        ['--no-start', '--json', 'project', 'list'],
        { env: env(), timeout: 3000 },
      );
      const list = await call('list_projects');
      expect(list.structuredContent).toEqual(JSON.parse(stdout).data);
      expect(list.content).toEqual([
        expect.objectContaining({ type: 'text', text: expect.any(String) }),
      ]);
      const sent = await call('send_message', {
        chatId: 'c1',
        message: 'Review',
        requestId: 'review-1',
      });
      expect(sent.structuredContent).toEqual({
        turnId: 'turn-1',
        requestId: 'review-1',
      });
      expect(requests.filter((r) => r.method === 'chat.send')).toEqual([
        expect.objectContaining({
          requestId: 'review-1',
          params: { chatId: 'c1', message: 'Review' },
        }),
      ]);
      const args = { turnId: 'turn-1', timeoutSeconds: 1 };
      expect(
        (await call('wait_for_turn', args)).structuredContent,
      ).toMatchObject({ turnId: 'turn-1', status: 'running' });
      wait = 'completed';
      expect(
        (await call('wait_for_turn', args)).structuredContent,
      ).toMatchObject({ turnId: 'turn-1', status: 'completed' });
      expect(requests.some((r) => r.method === 'session.stop')).toBe(false);
    });

    it('cancels a blocked observer without stopping work or closing the MCP connection', async () => {
      wait = 'blocked';
      const controller = new AbortController();
      const pending = call(
        'wait_for_turn',
        { turnId: 'turn-1' },
        controller.signal,
      );
      await vi.waitFor(() => expect(blocked.size).toBe(1));
      controller.abort();
      await expect(pending).rejects.toThrow();
      await vi.waitFor(() => expect(blocked.size).toBe(0));
      expect((await call('list_projects')).structuredContent).toEqual({
        projects: [project],
      });
      expect(requests.some((r) => r.method === 'session.stop')).toBe(false);
    });

    it.each([false, true])(
      'exits cleanly on stdin EOF without extra stdout (initialized: %s)',
      async (initialized) => {
        const result = await new Promise<string>((resolve, reject) => {
          const child = execFile(
            cli!,
            ['mcp'],
            { env: env(), timeout: 3000 },
            (err, stdout) => (err ? reject(err) : resolve(stdout)),
          );
          if (!initialized) {
            child.stdin!.end();
            return;
          }
          // SDK close escalates to SIGTERM. Direct stdin EOF verifies that the
          // server exits by itself and writes only a single initialize response.
          child.stdout!.once('data', () => {
            child.stdin!.end(
              JSON.stringify({
                jsonrpc: '2.0',
                method: 'notifications/initialized',
              }) + '\n',
            );
          });
          child.stdin!.write(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'initialize',
              params: {
                protocolVersion: '2025-06-18',
                capabilities: {},
                clientInfo: { name: 'eof', version: '1' },
              },
            }) + '\n',
          );
        });
        if (!initialized) {
          expect(result).toBe('');
          return;
        }
        expect(JSON.parse(result)).toMatchObject({
          jsonrpc: '2.0',
          id: 1,
          result: { capabilities: { tools: expect.any(Object) } },
        });
      },
    );
  },
);
