import { describe, expect, it } from 'vitest';
import { replay } from '../spikes/tauri-dev-shell/git-staging-rs/replay';
import { independent } from '../spikes/tauri-dev-shell/git-staging-rs/independent.mjs';
import { examples } from '../spikes/tauri-dev-shell/git-staging-rs/fixtures.mjs';
import { heldOut } from '../spikes/tauri-dev-shell/git-staging-rs/heldOut.mjs';
import {
  readStagingGate,
  StagingGateError,
} from './tauri-dev-shell-git-staging-gate.mjs';

describe('offline Git staging parity gate', () => {
  const behavior = { matched: 44, total: 44 };
  const held_out = {
    seed: 33,
    fresh: 40,
    perturbed: 60,
    failed: 0,
    accepted: 0,
    ill_typed: 0,
  };
  const summary = {
    passed: true,
    behavior,
    held_out,
    comparison: { known_diffs: 0, dropped: 0 },
    progress: { known_failing: 0 },
  };
  const errorCheck = { name: 'error cases', passed: true };
  const behaviorCheck = { name: 'behavior', passed: true };
  const green = {
    ...summary,
    failed: [],
    checks: [errorCheck, behaviorCheck],
  };
  const stderr = 'private diagnostic 雪';
  function failure(
    stdout: string,
    status: number | null = 1,
    extra: { error?: Error; signal?: string } = {},
  ) {
    try {
      readStagingGate({ status, stdout, stderr, ...extra });
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      expect(error).toBeInstanceOf(StagingGateError);
      const {
        status: exit,
        outputBytes,
        errorBytes,
        ...checks
      } = JSON.parse(error.message);
      expect(exit).toBe(status);
      expect(outputBytes).toBe(Buffer.byteLength(stdout));
      expect(errorBytes).toBe(Buffer.byteLength(stderr));
      return checks;
    }
    throw new Error('Unexpected gate success');
  }

  it('preserves the clean gate for all subsequent parity comparisons', () => {
    expect(
      readStagingGate({ status: 0, stdout: JSON.stringify(green), stderr: '' }),
    ).toStrictEqual(green);
  });

  it('reports only fixed checks and counts when the CLI exits nonzero', () => {
    const failed = { ...held_out, failed: 2, ill_typed: 1 };
    const stdout = JSON.stringify({
      passed: false,
      behavior: { ...behavior, path: '/private/fixture.txt' },
      held_out: { ...failed, cases: ['private case'], unknown_count: 17 },
      '/private/check': { passed: false, total: 9 },
      reason: 'private reason',
    });
    expect(failure(stdout)).toStrictEqual({
      passed: false,
      behavior,
      held_out: failed,
    });
  });

  it('never lets a passed flag override a failed process or vice versa', () => {
    expect(failure(JSON.stringify(green), 2)).toMatchObject({ passed: true });
    expect(failure(JSON.stringify({ passed: false }), 0)).toStrictEqual({
      passed: false,
    });
    expect(
      failure('', null, { error: new Error('private failure') }),
    ).toStrictEqual({});
    expect(failure('', null, { signal: 'SIGTERM' })).toStrictEqual({});
    expect(
      failure(JSON.stringify(green), 0, {
        error: new Error('private failure'),
      }),
    ).toMatchObject({ passed: true });
  });

  it('reports the error cases check without copying details or arbitrary labels', () => {
    const stdout = JSON.stringify({
      failed: ['error cases', 'private', { name: 'private' }],
      checks: [
        { name: 'error cases', passed: false, detail: 'private' },
        { name: '/private/fixture.txt', passed: false },
        { name: 'error cases\nprivate', passed: true },
        { name: 'error cases', passed: 'private' },
        null,
      ],
    });
    expect(failure(stdout)).toStrictEqual({
      failed: ['error cases'],
      checks: [{ name: 'error cases', passed: false }],
    });
    for (const contradictory of [
      { failed: ['error cases'] },
      { checks: [{ name: 'error cases', passed: false }] },
    ]) {
      expect(
        failure(JSON.stringify({ ...green, ...contradictory }), 0),
      ).toStrictEqual({
        ...summary,
        checks: [errorCheck],
        ...contradictory,
      });
    }
  });

  it.each([
    ['missing failure list', { failed: undefined }],
    ['non-array failure list', { failed: 'private' }],
    ['missing checks', { checks: undefined }],
    ['non-array checks', { checks: errorCheck }],
    ['empty checks', { checks: [] }],
    ['missing error cases check', { checks: [behaviorCheck] }],
    [
      'failed behavior check',
      { checks: [errorCheck, { ...behaviorCheck, passed: false }] },
    ],
    ['duplicate check', { checks: [...green.checks, behaviorCheck] }],
    [
      'contradictory duplicate',
      { checks: [...green.checks, { ...errorCheck, passed: false }] },
    ],
    ['null entry', { checks: [...green.checks, null] }],
    ['missing name', { checks: [...green.checks, { passed: true }] }],
    [
      'non-boolean outcome',
      { checks: [...green.checks, { name: 'private', passed: 'true' }] },
    ],
  ] as const)('rejects a claimed success (%s)', (_reason, invalid) => {
    const result = failure(JSON.stringify({ ...green, ...invalid }), 0);
    expect(result).toMatchObject(summary);
    expect(JSON.stringify(result)).not.toContain('private');
  });

  it('never echoes parser errors or invents missing checks', () => {
    for (const stdout of ['', '{"private":', 'null', '[]', '{}']) {
      expect(failure(stdout)).toStrictEqual({});
      expect(failure(stdout, 0)).toStrictEqual({});
    }
  });

  it('requires evidence for zero held-out failures even when the CLI claims success', () => {
    for (const field of ['failed', 'accepted', 'ill_typed']) {
      const stdout = JSON.stringify({
        ...green,
        held_out: { ...held_out, [field]: undefined },
      });
      expect(failure(stdout, 0)).toMatchObject({ passed: true });
    }
  });

  it('retains partial counts without coercing malformed fields', () => {
    const stdout = JSON.stringify({
      passed: 'true',
      behavior: { matched: '44', total: 44 },
      held_out: {
        seed: null,
        fresh: -1,
        perturbed: 1.5,
        failed: 0,
        accepted: Number.MAX_SAFE_INTEGER + 1,
        ill_typed: { reason: 'private case' },
      },
    });
    expect(failure(stdout, 0)).toStrictEqual({
      behavior: { total: 44 },
      held_out: { failed: 0 },
    });
  });
});

const scope = { workspaceId: 'dev-workspace' };
const path = 'partial.txt';
const blob = (id: string) => [path, '100644', id.repeat(40)];
const names = 'M\0partial.txt\0',
  stats = '1\t1\tpartial.txt\0';
const row = [path, null, 'modified', 1, 1];
const before = [names, stats, names, stats, ''];
const partial = {
  operation: 'git:stage',
  arg: scope,
  area: 'staged',
  path,
  head: [blob('1')],
  current: [blob('2')],
  worktree: [blob('3')],
  blobs: [
    ['1'.repeat(40), 'HEAD\n'],
    ['2'.repeat(40), 'middle\n'],
    ['3'.repeat(40), 'final'],
  ],
  before,
  after: ['', '', names, stats, ''],
};
const events = [['diff:changed', scope]];
const run = (input: unknown) => JSON.parse(replay(JSON.stringify(input)));
describe('verification-only Git staging replay', () => {
  it('keeps independent selections separate from recorded and held-out actions', () => {
    const recorded = new Set(
      [...examples, ...heldOut].flat().map((item) => JSON.stringify(item)),
    );
    const cases = new Set(independent.map((item) => JSON.stringify(item)));
    expect(cases.size).toBeGreaterThanOrEqual(4);
    expect(cases.size).toBe(independent.length);
    for (const item of cases) expect(recorded.has(item)).toBe(false);
  });
  it('stages the working blob without adding a newline and preserves omitted All', () => {
    expect(run(partial)).toStrictEqual([
      null,
      null,
      [blob('3')],
      [[row], [row]],
      [[], [row]],
      ['staged', path, 'HEAD\n', 'final'],
      events,
    ]);
  });
  it('deduplicates the selected destination and reselects the surviving unstaged row after reset', () => {
    expect(
      run({
        ...partial,
        operation: 'git:unstage',
        arg: { ...scope, paths: [path, path] },
        after: [names, stats, '', '', ''],
      }),
    ).toStrictEqual([
      null,
      [path],
      [blob('1')],
      [[row], [row]],
      [[row], []],
      ['unstaged', path, 'HEAD\n', 'final'],
      events,
    ]);
  });
  it('retains the intermediate index and emits nothing on invalid requests', () => {
    for (const paths of [
      [],
      null,
      [null],
      ['../outside'],
      ['missing'],
      Array(65).fill(path),
    ]) {
      expect(
        run({ ...partial, arg: { ...scope, paths }, after: before }),
      ).toStrictEqual([
        'invalid_input',
        null,
        [blob('2')],
        [[row], [row]],
        [[row], [row]],
        ['staged', path, 'HEAD\n', 'middle\n'],
        [],
      ]);
    }
  });
  it('preserves empty content, final newlines and the exact UTF-8 byte limit', () => {
    for (const text of ['', 'final\n', 'é'.repeat(32768)]) {
      const blobs = [
        partial.blobs[0],
        partial.blobs[1],
        ['3'.repeat(40), text],
      ];
      expect(run({ ...partial, blobs })[5]).toStrictEqual([
        'staged',
        path,
        'HEAD\n',
        text,
      ]);
    }
  });
  it('rejects missing, binary or oversized blobs on either preview side', () => {
    for (const id of ['1'.repeat(40), '3'.repeat(40)]) {
      for (const text of [
        undefined,
        'before\0after',
        'é'.repeat(32768) + 'x',
      ]) {
        const blobs = partial.blobs.filter(([key]) => key !== id);
        if (text !== undefined) blobs.push([id, text]);
        expect(replay(JSON.stringify({ ...partial, blobs }))).toBe('');
      }
    }
  });
  it('refuses truncated lists, substituted modes, duplicate entries and unbounded input', () => {
    for (const encoded of [
      '{',
      'null',
      'x'.repeat(524289),
      ...[
        { head: {} },
        { current: [null] },
        { worktree: [{}] },
        { before: null },
        { before: before.slice(0, 4) },
        { after: ['', '', names, stats, 0] },
        { before: ['', '', '', '', ''] },
        { after: before },
        { current: [[path, '120000', '2'.repeat(40)]] },
        { current: [blob('2'), blob('2')] },
        { area: 'index' },
        { path: 'missing' },
        { blobs: [] },
        { blobs: [null, ...partial.blobs] },
      ].map((extra) => JSON.stringify({ ...partial, ...extra })),
    ])
      expect(replay(encoded)).toBe('');
  });
});
