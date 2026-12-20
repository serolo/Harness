import { createHash } from 'node:crypto';
import type * as FileSystem from 'node:fs/promises';
import {
  mkdtemp,
  open,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { scenarios } from './scenarios.mjs';
import * as coordinator from '../tauri-workflow-compare.mjs';
import { compare, publicationIdentity } from './observations.mjs';
import { rustReceipt } from './rust-evidence.mjs';
import { publishReport, renderMarkdown } from './report.mjs';

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof FileSystem>();
  return { ...fs, open: vi.fn(fs.open) };
});

const electron =
  'selected readme clean browser-terminal disconnected menu-only create-enabled both offered offered loaded loaded cli-and-key editable managed persisted-once completed-reloaded selected readme modified'.split(
    ' ',
  );
const tauri =
  'selected capability-error error-zero terminal-only reads-denied registration-denied create-enabled worktree-only absent absent capability-error capability-error preferences-only restricted restricted persisted-once composer-disabled selected capability-error error-zero'.split(
    ' ',
  );
type Claim = 'agents' | 'environment' | 'integrations';
function sample(claim?: Claim, reviewed = false) {
  const records = (side: string[]) =>
    scenarios.map(({ id }: { id: string }, i: number) => ({
      id,
      outcome: side[i],
    }));
  const catalogDigest = createHash('sha256')
    .update(JSON.stringify(scenarios))
    .digest('hex');
  const right = records(tauri).map(
    (row: { id: string; outcome: string }, i: number) =>
      row.id === 'clean.' + claim ? { ...row, outcome: electron[i] } : row,
  );
  const baseline = reviewed
    ? {
        schemaVersion: 1,
        catalogDigest,
        rows: right.map(
          ({ id, outcome }: { id: string; outcome: string }, i: number) => ({
            id,
            electron: electron[i],
            tauri: outcome,
          }),
        ),
      }
    : null;
  return {
    schemaVersion: 1,
    mode: reviewed ? 'normal' : 'candidate',
    head: 'a'.repeat(40),
    sourceDigest: 'b'.repeat(64),
    catalogDigest,
    baselineDigest: baseline
      ? createHash('sha256').update(JSON.stringify(baseline)).digest('hex')
      : null,
    expectations: baseline?.rows ?? null,
    inventoryDigest: 'c'.repeat(64),
    architecture: 'arm64',
    node: process.version,
    overlap: true,
    cleanup: true,
    offline: true,
    rust: { status: 'not-requested' },
    failures: [],
    ...compare(records(electron), right, baseline),
  };
}

describe('local comparison evidence', () => {
  function grantedSample(claim: Claim, reviewed = false) {
    const publication = publicationIdentity(sample(claim, reviewed));
    const grant = vi
      .spyOn(coordinator, 'consumePairedEvidence')
      .mockReturnValueOnce({ [claim]: true, publication });
    try {
      const data = sample(claim, reviewed);
      const index = { agents: 12, environment: 13, integrations: 14 }[claim];
      expect(data.rows[index].comparison).toBe('equivalent');
      expect(data.exitCode).toBe(0);
      return data;
    } finally {
      grant.mockRestore();
    }
  }

  it.each([false, true])(
    'publishes a single bounded Jira observation with reviewed=%s',
    async (reviewed) => {
      const root = await mkdtemp(join(tmpdir(), 'workflow-integrations-'));
      try {
        const data = grantedSample('integrations', reviewed);
        await expect(
          publishReport(root, structuredClone(data)),
        ).rejects.toThrow();
        const first = publishReport(root, data);
        await expect(publishReport(root, data)).rejects.toThrow();
        const run = await first;
        const raw = await readFile(join(root, run, 'report.json'), 'utf8');
        const md = await readFile(join(root, run, 'report.md'), 'utf8');
        const json = JSON.parse(raw);
        expect(json.rows[14]).toEqual({
          id: 'clean.integrations',
          electron: 'managed',
          tauri: 'managed',
          comparison: 'equivalent',
          delta: reviewed ? 'unchanged' : 'candidate',
        });
        const { limitation } = json.details[14];
        expect(limitation).toMatch(
          /Electron.*Jira Refresh.*enabled.*Tauri.*simulated Jira sign-in.*cancellation.*renewal.*logout/i,
        );
        expect(limitation).toMatch(
          /real accounts.*GitHub management.*unavailable/i,
        );
        expect(md).toContain(limitation);
        for (const text of [raw, md])
          expect(text).not.toMatch(
            /__harness:offlineIntegrations|tauri-integrations-|markerDigest|challenge|"integrations":|"publication":/,
          );
        await expect(publishReport(root, data)).rejects.toThrow();
        await expect(publishReport(root, json)).rejects.toThrow();
        expect(() => renderMarkdown(json)).toThrow();
        expect(await readdir(root)).toEqual([run]);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it('spends the original Integrations proof when valid metadata from another run is substituted', async () => {
    const root = await mkdtemp(join(tmpdir(), 'workflow-substitution-'));
    try {
      for (const patch of [
        { head: 'f'.repeat(40) },
        { sourceDigest: 'f'.repeat(64) },
        { baselineDigest: 'f'.repeat(64) },
        { inventoryDigest: 'f'.repeat(64) },
        { node: 'v99.8.7' },
        { mode: 'with-rust', rust: rustReceipt },
      ]) {
        const data = grantedSample('integrations', true);
        await expect(
          publishReport(root, { ...data, ...patch }),
        ).rejects.toThrow();
        await expect(publishReport(root, data)).rejects.toThrow();
      }
      expect(await readdir(root)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('retires managed credit on abort, extra private fields, failed cleanup or source drift', async () => {
    const root = await mkdtemp(join(tmpdir(), 'workflow-integrations-failed-'));
    try {
      for (const patch of [
        {},
        { integrations: [1, 5, 5, 2, 2, 'a'.repeat(64)] },
        { cleanup: false, failures: ['cleanup'], exitCode: 2 },
        { failures: ['source-drift'], exitCode: 2 },
      ]) {
        const data = grantedSample('integrations');
        const signal = Object.keys(patch).length
          ? undefined
          : AbortSignal.abort();
        await expect(
          publishReport(root, { ...data, ...patch }, signal),
        ).rejects.toThrow();
        await expect(publishReport(root, data)).rejects.toThrow();
      }
      const data = grantedSample('integrations');
      const getter = vi.fn(() => data.sourceDigest);
      const malformed = Object.defineProperty({ ...data }, 'sourceDigest', {
        get: getter,
      });
      await expect(publishReport(root, malformed)).rejects.toThrow();
      expect(getter).not.toHaveBeenCalled();
      await expect(publishReport(root, data)).rejects.toThrow();
      expect(await readdir(root)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('publishes only the bounded Environment claim once and keeps the private receipt out of both formats', async () => {
    const root = await mkdtemp(join(tmpdir(), 'workflow-environment-'));
    try {
      const data = grantedSample('environment');
      await expect(
        publishReport(root, structuredClone(data)),
      ).rejects.toThrow();
      const run = await publishReport(root, data);
      const raw = await readFile(join(root, run, 'report.json'), 'utf8');
      const md = await readFile(join(root, run, 'report.md'), 'utf8');
      const json = JSON.parse(raw);
      expect(json.rows[13]).toEqual({
        id: 'clean.environment',
        electron: 'editable',
        tauri: 'editable',
        comparison: 'equivalent',
        delta: 'candidate',
      });
      const { limitation } = json.details[13];
      expect(limitation).toMatch(
        /Electron.*both Add.*Tauri.*disposable.*persistence.*removal/i,
      );
      expect(limitation).toMatch(/nothing runs or connects/i);
      expect(md).toContain(limitation);
      for (const text of [raw, md])
        expect(text).not.toMatch(
          /__harness:offlineEnvironment|tauri-environment-|markerDigest|challenge|"environment":/,
        );
      await expect(publishReport(root, data)).rejects.toThrow();
      expect(await readdir(root)).toEqual([run]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('retires Environment proof on interruption, raw proof injection or failed verification metadata', async () => {
    const root = await mkdtemp(join(tmpdir(), 'workflow-environment-failed-'));
    try {
      for (const patch of [
        {},
        { environment: [1, 6, 6, 1, 1, 'a'.repeat(64)] },
        { offline: false },
        { overlap: false },
        { sourceDigest: 'invalid' },
        { cleanup: false, failures: ['cleanup'], exitCode: 2 },
        { failures: ['source-drift'], exitCode: 2 },
      ]) {
        const data = grantedSample('environment');
        const signal = Object.keys(patch).length
          ? undefined
          : AbortSignal.abort();
        await expect(
          publishReport(root, { ...data, ...patch }, signal),
        ).rejects.toThrow();
        await expect(publishReport(root, data)).rejects.toThrow();
      }
      expect(await readdir(root)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('limits the Agents claim to simulated connections and consumes the publication once', async () => {
    const root = await mkdtemp(join(tmpdir(), 'workflow-agents-'));
    try {
      const data = grantedSample('agents');
      await expect(
        publishReport(root, structuredClone(data)),
      ).rejects.toThrow();
      const run = await publishReport(root, data);
      const json = JSON.parse(
        await readFile(join(root, run, 'report.json'), 'utf8'),
      );
      const md = await readFile(join(root, run, 'report.md'), 'utf8');
      expect(json.details[12].limitation).toMatch(
        /Electron.*Claude.*Tauri.*simulat.*Codex.*sign-in/i,
      );
      expect(md).toContain(json.details[12].limitation);
      expect(md).not.toContain('__harness:offlineAgents');
      await expect(publishReport(root, data)).rejects.toThrow();
      expect(await readdir(root)).toEqual([run]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('spends the Agents publication on a rejected envelope or an interrupted write', async () => {
    const root = await mkdtemp(join(tmpdir(), 'workflow-agents-interrupted-'));
    try {
      for (const patch of [
        {},
        { cleanup: false },
        { overlap: false },
        { sourceDigest: 'bad' },
      ]) {
        const data = grantedSample('agents');
        const signal =
          Object.keys(patch).length === 0 ? AbortSignal.abort() : undefined;
        await expect(
          publishReport(root, { ...data, ...patch }, signal),
        ).rejects.toThrow();
        await expect(publishReport(root, data)).rejects.toThrow();
      }
      expect(await readdir(root)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('retains the 17 clean observations but never credits three missing changed results', async () => {
    const root = await mkdtemp(join(tmpdir(), 'workflow-partial-'));
    try {
      const data = sample();
      const rows = data.rows.map((row: { id: string }) =>
        row.id.startsWith('clean.')
          ? row
          : {
              id: row.id,
              electron: 'unverified',
              tauri: 'unverified',
              comparison: 'unverified',
              delta: 'inconclusive',
            },
      );
      const partial = {
        ...data,
        rows,
        failures: ['changed'],
        exitCode: 2,
        offline: false,
        overlap: false,
        cleanup: false,
      };
      const run = await publishReport(root, partial);
      const json = JSON.parse(
        await readFile(join(root, run, 'report.json'), 'utf8'),
      );
      expect(json).toMatchObject({ exitCode: 2, failures: ['changed'] });
      expect(json.rows.slice(0, 17)).toEqual(data.rows.slice(0, 17));
      expect(
        json.rows.slice(17).map((row: { delta: string }) => row.delta),
      ).toEqual(['inconclusive', 'inconclusive', 'inconclusive']);
      await expect(
        publishReport(root, { ...partial, exitCode: 0 }),
      ).rejects.toThrow();
      expect(await readdir(root)).toEqual([run]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('abandons a pending report if interrupted during writing, keeping the previous run intact', async () => {
    const root = await mkdtemp(join(tmpdir(), 'workflow-interrupt-'));
    try {
      const data = sample();
      const previous = await publishReport(root, data);
      const controller = new AbortController();
      const fs = await vi.importActual<typeof FileSystem>('node:fs/promises');
      vi.mocked(open).mockImplementationOnce(async (...args) => {
        const file = await fs.open(...args);
        const write = file.writeFile.bind(file);
        vi.spyOn(file, 'writeFile').mockImplementationOnce(async (...input) => {
          const pending = write(...input);
          controller.abort();
          await pending;
        });
        return file;
      });
      await expect(
        publishReport(root, data, controller.signal),
      ).rejects.toThrow();
      expect(controller.signal.aborted).toBe(true);
      await expect(
        publishReport(root, data, controller.signal),
      ).rejects.toThrow();
      expect(await readdir(root)).toEqual([previous]);
      expect(
        JSON.parse(await readFile(join(root, previous, 'report.json'), 'utf8')),
      ).toMatchObject(data);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('publishes complete and consistent machine and human results without overwriting the previous run', async () => {
    const root = await mkdtemp(join(tmpdir(), 'workflow-report-'));
    try {
      const data = sample();
      const first = await publishReport(root, data);
      const second = await publishReport(root, data);
      expect(first).not.toBe(second);
      expect((await readdir(root)).sort()).toEqual([first, second].sort());
      for (const run of [first, second]) {
        const directory = join(root, run);
        if (process.platform !== 'win32')
          expect((await stat(directory)).mode & 0o077).toBe(0);
        const json = JSON.parse(
          await readFile(join(directory, 'report.json'), 'utf8'),
        );
        const md = await readFile(join(directory, 'report.md'), 'utf8');
        expect(json).toMatchObject(data);
        expect(md.trim()).toEqual(renderMarkdown(json).trim());
        expect(md).toContain('NO-GO');
        expect(md).toContain(
          '64/214 commands, 7/24 events, 6/11 streams. 172 routes are unavailable.',
        );
        expect(json.inventory).toMatchObject({
          commands: { restricted: 64, shared: 214 },
          unavailable: 172,
        });
        for (const row of data.rows) {
          expect(md).toContain(row.id);
          expect(md).toContain(row.tauri);
          expect(md).toContain(row.electron);
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('rejects raw diagnostics, forged proof, and unsafe parent links before publishing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'workflow-report-'));
    try {
      const data = sample();
      const secret = '/private/report-canary';
      for (const forged of [
        { ...data, raw: secret },
        { ...data, sourceDigest: secret },
        { ...data, failures: [secret] },
        { ...data, rust: { ...data.rust, stdin: secret } },
        { ...data, cleanup: false },
        { ...data, offline: false },
        { ...data, overlap: false },
        {
          ...data,
          rows: data.rows.map((r: object, i: number) =>
            i ? r : { ...r, tauri: secret },
          ),
        },
      ]) {
        const attempt = publishReport(root, forged);
        await expect(attempt).rejects.toThrow();
        await expect(attempt).rejects.not.toThrow(/report-canary/);
      }
      expect(await readdir(root)).toEqual([]);
      const alias = join(root, 'alias');
      await symlink(root, alias, 'junction');
      await expect(publishReport(alias, data)).rejects.toThrow();
      expect(await readdir(root)).toEqual(['alias']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
