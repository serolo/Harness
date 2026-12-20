import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { RunStreamChunk } from '@shared/ipc';
import { DevShellFixtureRuns } from './devShellFixtureRuns';

it('reaps a previous Single run before starting its replacement, and allows Concurrent actions', async () => {
  const root = await mkdtemp(
    join(await realpath(tmpdir()), 'harness-fixture-runs-test-'),
  );
  let mode: 'single' | 'concurrent' = 'single';
  let tail = Promise.resolve();
  const runs = new DevShellFixtureRuns(
    (id, use) => {
      if (id !== 'workspace')
        return Promise.reject(new Error('not an active workspace'));
      const next = tail.then(() => use(root, async () => undefined));
      tail = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
    async () => mode,
  );
  const chunks: { name: string; frame: RunStreamChunk }[] = [];
  const start = (name: string, signal = new AbortController().signal) =>
    runs.start(
      'main',
      {
        workspaceId: 'workspace',
        scriptName: name,
      },
      signal,
      (frame) => chunks.push({ name, frame }),
    );
  const list = () => runs.list('main', { workspaceId: 'workspace' });
  try {
    await expect(
      runs.list('foreign', { workspaceId: 'workspace' }),
    ).rejects.toThrow('unavailable');
    await expect(
      runs.list('main', { workspaceId: 'archived' }),
    ).rejects.toThrow('not an active workspace');
    await expect(
      runs.start(
        'main',
        { workspaceId: 'workspace', scriptName: 'fixture-a', cwd: '/private' },
        new AbortController().signal,
        () => undefined,
      ),
    ).rejects.toThrow('unavailable');
    const first = start('fixture-a');
    await vi.waitFor(() =>
      expect(chunks.map(({ frame }) => frame.kind)).toEqual(['started', 'log']),
    );
    const second = start('fixture-b');
    await first;
    await vi.waitFor(() =>
      expect(chunks.map(({ name, frame }) => `${name}:${frame.kind}`)).toEqual([
        'fixture-a:started',
        'fixture-a:log',
        'fixture-a:exit',
        'fixture-b:started',
        'fixture-b:log',
      ]),
    );
    mode = 'concurrent';
    const cancellation = new AbortController();
    const third = start('fixture-a', cancellation.signal);
    await vi.waitFor(async () =>
      expect((await list()).map(({ running }) => running)).toEqual([
        true,
        true,
      ]),
    );
    await expect(start('fixture-a')).rejects.toThrow('unavailable');
    const active = await list();
    expect(active.every(({ command }) => command === '')).toBe(true);
    await expect(
      runs.stop('main', { workspaceId: 'elsewhere', runId: active[1]?.runId }),
    ).rejects.toThrow('unavailable');
    cancellation.abort();
    await third;
    await runs.stop('main', {
      workspaceId: 'workspace',
      runId: active[1]?.runId,
    });
    await second;
    expect((await list()).map(({ running }) => running)).toEqual([
      false,
      false,
    ]);
  } finally {
    await runs.close();
    await rm(root, { recursive: true });
  }
});
