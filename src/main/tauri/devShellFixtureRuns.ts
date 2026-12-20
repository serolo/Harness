import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { RunScriptInfo, RunStreamChunk } from '@shared/ipc';

import { AppError } from '../error';

const ACTIONS = [
  { name: 'fixture-a', label: 'Fixture action A' },
  { name: 'fixture-b', label: 'Fixture action B' },
] as const;
type Action = (typeof ACTIONS)[number];
type Running = {
  id: string;
  action: Action;
  workspaceId: string;
  child: ReturnType<typeof spawn>;
  exited: Promise<void>;
};
type WithWorkspace = <T>(
  id: string,
  use: (cwd: string, verify: () => Promise<void>) => Promise<T>,
) => Promise<T>;

const MAX_RUNS = 8;
const FIXTURE_LIFETIME = 30_000;
const TERMINATION_GRACE = 400;

function unavailable(): AppError {
  return new AppError('conflict', 'Disposable project action unavailable.');
}

function request<const Key extends string>(
  raw: unknown,
  owner: string,
  fields: readonly Key[],
): Record<Key, string> {
  if (
    owner !== 'main' ||
    typeof raw !== 'object' ||
    raw === null ||
    Array.isArray(raw)
  )
    throw unavailable();
  const input = raw as Record<string, unknown>;
  if (
    Object.keys(input).length !== fields.length ||
    !fields.every((name) => {
      const value = input[name];
      return (
        Object.hasOwn(input, name) &&
        typeof value === 'string' &&
        /^[A-Za-z0-9_-]{1,128}$/u.test(value)
      );
    })
  )
    throw unavailable();
  return input as Record<Key, string>;
}

export class DevShellFixtureRuns {
  private readonly running = new Map<string, Running>();
  private readonly fenced = new Set<string>();
  private closed = false;

  constructor(
    private readonly withWorkspace: WithWorkspace,
    private readonly runMode: () => Promise<'single' | 'concurrent'>,
  ) {}

  async list(owner: string, raw: unknown): Promise<RunScriptInfo[]> {
    const { workspaceId } = request(raw, owner, ['workspaceId']);
    return this.withWorkspace(workspaceId, async () => {
      this.assertOpen(workspaceId);
      return ACTIONS.map((action) => {
        const run = this.forWorkspace(workspaceId).find(
          ({ action: active }) => active === action,
        );
        return {
          ...action,
          command: '',
          running: run !== undefined,
          ...(run ? { runId: run.id } : {}),
        };
      });
    });
  }

  async start(
    owner: string,
    raw: unknown,
    signal: AbortSignal,
    emit: (chunk: RunStreamChunk) => void,
  ): Promise<void> {
    const { workspaceId, scriptName } = request(raw, owner, [
      'workspaceId',
      'scriptName',
    ]);
    const action = ACTIONS.find(({ name }) => name === scriptName);
    if (!action) throw unavailable();
    const prepared = await this.withWorkspace(
      workspaceId,
      async (cwd, verify) => {
        this.assertOpen(workspaceId);
        const active = this.forWorkspace(workspaceId);
        const mode = await this.runMode();
        if (signal.aborted) throw unavailable();
        if (mode === 'single') {
          await Promise.all(active.map((run) => this.terminate(run)));
        } else if (active.some((run) => run.action === action)) {
          throw unavailable();
        }
        await verify();
        this.assertOpen(workspaceId);
        if (signal.aborted || this.running.size >= MAX_RUNS)
          throw unavailable();
        return this.launch(workspaceId, cwd, action, emit);
      },
    );
    const run = prepared;
    let finishAborted: (termination: Promise<void>) => void = () => undefined;
    const aborted = new Promise<void>((resolve) => {
      finishAborted = resolve;
    });
    const abort = (): void => {
      finishAborted(this.terminate(run));
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    try {
      await Promise.race([run.exited, aborted]);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  async stop(owner: string, raw: unknown): Promise<void> {
    const { workspaceId, runId } = request(raw, owner, [
      'workspaceId',
      'runId',
    ]);
    const run = this.running.get(runId);
    if (!run || run.workspaceId !== workspaceId) throw unavailable();
    await this.terminate(run);
  }

  async drain(workspaceId: string): Promise<void> {
    await Promise.all(
      this.forWorkspace(workspaceId).map((run) => this.terminate(run)),
    );
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(
      [...this.running.values()].map((run) => this.terminate(run)),
    );
  }

  private assertOpen(workspaceId: string): void {
    if (this.closed || this.fenced.has(workspaceId)) throw unavailable();
  }

  private forWorkspace(workspaceId: string): Running[] {
    return [...this.running.values()].filter(
      (run) => run.workspaceId === workspaceId,
    );
  }

  private launch(
    workspaceId: string,
    cwd: string,
    action: Action,
    emit: (chunk: RunStreamChunk) => void,
  ): Running {
    const id = randomUUID();
    const started = performance.now();
    // Fixed payload and no shell or descendants. Keep the child in the sidecar's process group.
    const line = `${action.label} started.\n`;
    const child = spawn(
      process.execPath,
      [
        '-e',
        `process.stdout.write(${JSON.stringify(line)}); setTimeout(() => {}, ${FIXTURE_LIFETIME})`,
        '--',
        'harness-fixture-run',
      ],
      {
        cwd,
        env: { PATH: '/usr/bin:/bin', LANG: 'C', ELECTRON_RUN_AS_NODE: '1' },
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    const exited = new Promise<void>((resolve, reject) => {
      let running = false;
      child.once('spawn', () => {
        running = true;
        emit({ kind: 'started', runId: id });
      });
      // The descendant is the fixed program above. Only project its one known log line.
      let remaining = line;
      child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
        if (!remaining.startsWith(chunk) || remaining === '') return;
        remaining = remaining.slice(chunk.length);
        if (remaining === '') emit({ kind: 'log', chunk: line });
      });
      child.once('error', () => {
        if (!running) reject(unavailable());
      });
      child.once('close', (code) => {
        this.running.delete(id);
        if (running)
          emit({
            kind: 'exit',
            code,
            durationMs: Math.round(performance.now() - started),
          });
        resolve();
      });
    });
    // A child can fail before the workspace lease returns to start().
    void exited.catch(() => undefined);
    const run = { id, action, workspaceId, child, exited };
    this.running.set(id, run);
    return run;
  }

  private async terminate(run: Running): Promise<void> {
    const live = (): boolean =>
      run.child.exitCode === null && run.child.signalCode === null;
    if (live()) run.child.kill('SIGTERM');
    const escalation = setTimeout(() => {
      if (live()) run.child.kill('SIGKILL');
    }, TERMINATION_GRACE);
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        run.exited,
        new Promise<never>((_, reject) => {
          deadline = setTimeout(
            () => reject(unavailable()),
            3 * TERMINATION_GRACE,
          );
        }),
      ]);
    } catch (error) {
      this.fenced.add(run.workspaceId);
      throw error;
    } finally {
      clearTimeout(escalation);
      clearTimeout(deadline);
    }
  }
}
