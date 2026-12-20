import {
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createDevShellStagePlan } from './tauri-dev-shell-stage.mjs';
import {
  checkBuildPaths,
  consumePairedEvidence,
  parseArgs,
  runPair,
} from './tauri-workflow-compare.mjs';

describe('comparison build isolation', () => {
  it('allows empty destinations, then blocks a linked renderer output, environment overrides and a redirected ancestor', async () => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), 'workflow-build-')),
    );
    try {
      const plan = createDevShellStagePlan({
        repositoryRoot: root,
        target: 'aarch64-apple-darwin',
      });
      const renderer = join(root, 'src/renderer');
      await mkdir(renderer, { recursive: true });
      await mkdir(plan.spikeRoot, { recursive: true });
      await checkBuildPaths(plan);
      const dist = join(plan.spikeRoot, 'dist');
      await symlink(renderer, dist, 'junction');
      await expect(checkBuildPaths(plan)).rejects.toThrow('destination');
      await rm(dist);
      for (const name of [
        '.env',
        '.env.production',
        '.env.local',
        '.env.production.local',
      ]) {
        const override = join(plan.spikeRoot, name);
        await writeFile(override, 'VITE_TEST=synthetic');
        await expect(checkBuildPaths(plan)).rejects.toThrow('environment');
        await rm(override);
      }
      await checkBuildPaths(plan);
      const ancestor = join(root, 'spikes');
      const moved = join(root, 'moved');
      await rename(ancestor, moved);
      await symlink(moved, ancestor, 'junction');
      await expect(checkBuildPaths(plan)).rejects.toThrow('destination');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('tauri:compare modes', () => {
  it('allows exactly the documented mutually exclusive modes', () => {
    expect(parseArgs([])).toBe('normal');
    expect(parseArgs(['--candidate'])).toBe('candidate');
    expect(parseArgs(['--with-rust'])).toBe('with-rust');
    for (const input of [
      null,
      '--candidate',
      ['--candidate', '--candidate'],
      ['--with-rust', '--candidate'],
      ['--candidate', '--with-rust'],
      ['--fixture-chat'],
      ['--profile', 'imported-read-only'],
      ['--write'],
      ['--output', 'private-canary'],
      ['--debug'],
    ]) {
      expect(() => parseArgs(input)).toThrow();
      expect(() => parseArgs(input)).not.toThrow(/private-canary/);
    }
  });
});

function fakePair() {
  const events: string[] = [];
  const controller = new AbortController();
  const session = (id: string, pid: number) => ({
    pid,
    alive: vi.fn(() => true),
    run: vi.fn(async () => {
      events.push(id + '-run');
      return [{ id: 'changed.workspace', outcome: 'selected' }];
    }),
    close: vi.fn(async () => {
      events.push(id + '-close');
    }),
  });
  const left = session('electron', 13);
  const right = session('tauri', 14);
  const drivers = {
    openElectron: vi.fn(async () => {
      events.push('electron-open');
      return left;
    }),
    openTauri: vi.fn(async () => {
      events.push('tauri-open');
      return right;
    }),
  };
  const compare = (fixture = 'changed') =>
    runPair(fixture, controller.signal, drivers);
  return { events, drivers, controller, left, right, compare };
}
describe('paired lifetime control', () => {
  it('keeps completed observations before teardown when a later peer fails', async () => {
    const clean = fakePair();
    const changed = fakePair();
    const left = [{ id: 'clean.files', outcome: 'readme' }];
    const right = [{ id: 'clean.files', outcome: 'capability-error' }];
    clean.left.run.mockImplementationOnce(async () => {
      clean.events.push('electron-run');
      return left;
    });
    clean.right.run.mockImplementationOnce(async () => {
      clean.events.push('tauri-run');
      return right;
    });
    changed.right.run.mockRejectedValueOnce(Error('lost'));
    const observed = vi.fn();
    function run(fixture: string, pair: ReturnType<typeof fakePair>) {
      return runPair(fixture, pair.controller.signal, {
        ...pair.drivers,
        onObservation(side: string, records: unknown) {
          observed(side, records, pair.events.slice());
        },
      });
    }
    await run('clean', clean);
    await expect(run('changed', changed)).rejects.toThrow('tauri-run');
    const steps = ['electron-open', 'tauri-open', 'electron-run'];
    expect(observed.mock.calls).toEqual([
      ['electron', left, steps],
      ['tauri', right, [...steps, 'tauri-run']],
      ['electron', [{ id: 'changed.workspace', outcome: 'selected' }], steps],
    ]);
    for (const pair of [clean, changed]) {
      expect(pair.events.slice(-2)).toEqual(['tauri-close', 'electron-close']);
    }
  });
  it('overlaps both live peers but serializes observations and exits in reverse order', async () => {
    const { compare, events, drivers } = fakePair();
    await compare();
    expect(events).toEqual([
      'electron-open',
      'tauri-open',
      'electron-run',
      'tauri-run',
      'tauri-close',
      'electron-close',
    ]);
    for (const open of Object.values(drivers))
      expect(open).toHaveBeenCalledWith('changed', expect.any(AbortSignal));
  });
  it('never opens either peer for a foreign fixture or a cancelled launch', async () => {
    const { compare, controller, events } = fakePair();
    await expect(compare('imported-read-only')).rejects.toThrow();
    controller.abort();
    await expect(compare()).rejects.toThrow();
    expect(events).toEqual([]);
  });
  it('cleans a live reference after failed peer launch and discards raw child errors', async () => {
    const { compare, drivers, left, right } = fakePair();
    drivers.openTauri.mockRejectedValueOnce(new Error('private-canary'));
    const attempt = compare();
    await expect(attempt).rejects.toThrow();
    await expect(attempt).rejects.not.toThrow(/private-canary/);
    expect(left.run).not.toHaveBeenCalled();
    expect(left.close).toHaveBeenCalledOnce();
    expect(right.close).not.toHaveBeenCalled();
  });
  it.each(['abort', 'peer lost', 'same pid', 'bad pid', 'first driver failed'])(
    'stops before touching the second window on %s',
    async (failure) => {
      const { compare, left, right, controller } = fakePair();
      if (failure === 'same pid') right.pid = left.pid;
      if (failure === 'bad pid') right.pid = 0;
      left.run.mockImplementationOnce(async () => {
        if (failure === 'abort') controller.abort();
        if (failure === 'peer lost') right.alive.mockReturnValue(false);
        if (failure === 'first driver failed') throw Error('probe');
        return [];
      });
      await expect(compare()).rejects.toThrow();
      expect(right.run).not.toHaveBeenCalled();
      expect(right.close).toHaveBeenCalledOnce();
      expect(left.close).toHaveBeenCalledOnce();
    },
  );
  it('rejects a lost reference even when the second result arrived', async () => {
    const { compare, left, right } = fakePair();
    right.run.mockImplementationOnce(async () => {
      left.alive.mockReturnValue(false);
      return [];
    });
    await expect(compare()).rejects.toThrow();
    expect(left.close).toHaveBeenCalledOnce();
    expect(right.close).toHaveBeenCalledOnce();
  });
  it.each(['neither', 'electron', 'tauri'])(
    'never grants Settings credit to an isolated pair when %s fails to close',
    async (failure) => {
      const { compare, left, right, events } = fakePair();
      const records = [
        { id: 'clean.agents', outcome: 'cli-and-key' },
        { id: 'clean.environment', outcome: 'editable' },
        { id: 'clean.integrations', outcome: 'managed' },
      ];
      left.run.mockResolvedValueOnce(records);
      right.run.mockResolvedValueOnce(structuredClone(records));
      if (failure === 'electron')
        left.close.mockRejectedValueOnce(Error('private-canary'));
      if (failure === 'tauri')
        right.close.mockRejectedValueOnce(Error('private-canary'));
      const run = compare('clean');
      if (failure === 'neither')
        await expect(run).resolves.toMatchObject({
          electron: records,
          tauri: records,
        });
      else await expect(run).rejects.toThrow('cleanup');
      expect(events.slice(0, 2)).toEqual(['electron-open', 'tauri-open']);
      expect(left.close).toHaveBeenCalledOnce();
      expect(right.close).toHaveBeenCalledOnce();
      const [a, b] = await Promise.all([
        left.run.mock.results[0].value,
        right.run.mock.results[0].value,
      ]);
      expect(consumePairedEvidence(a, b, null)).toBe(false);
    },
  );
  it.each([
    'response deadline',
    'Tauri shutdown deadline',
    'Electron shutdown deadline',
    'external abort',
  ])(
    'refuses Environment and Integrations evidence after %s and closes both peers',
    async (fault) => {
      const { compare, left, right, controller } = fakePair();
      const electron = [
        { id: 'clean.environment', outcome: 'editable' },
        { id: 'clean.integrations', outcome: 'managed' },
      ];
      const tauri = structuredClone(electron);
      left.run.mockResolvedValueOnce(electron);
      const deadline = new AbortController();
      const timeout = vi
        .spyOn(AbortSignal, 'timeout')
        .mockReturnValue(deadline.signal);
      try {
        right.run.mockImplementationOnce(async () => {
          if (fault === 'response deadline') deadline.abort();
          return tauri;
        });
        right.close.mockImplementationOnce(async () => {
          if (fault === 'Tauri shutdown deadline') deadline.abort();
          if (fault === 'external abort') controller.abort();
        });
        left.close.mockImplementationOnce(async () => {
          if (fault === 'Electron shutdown deadline') deadline.abort();
        });
        await expect(compare('clean')).rejects.toThrow();
        expect(timeout).toHaveBeenCalledWith(120_000);
        expect(right.run).toHaveBeenCalledOnce();
        expect(right.close).toHaveBeenCalledBefore(left.close);
        expect(right.close).toHaveBeenCalledOnce();
        expect(left.close).toHaveBeenCalledOnce();
        expect(consumePairedEvidence(electron, tauri, null)).toBe(false);
      } finally {
        timeout.mockRestore();
      }
    },
  );
  it('rejects a failed teardown but still closes the other session', async () => {
    const { compare, left, right } = fakePair();
    right.close.mockRejectedValueOnce(Error('private-canary'));
    await expect(compare()).rejects.toThrow('cleanup');
    expect(left.close).toHaveBeenCalledOnce();
    expect(right.close).toHaveBeenCalledOnce();
  });
});
