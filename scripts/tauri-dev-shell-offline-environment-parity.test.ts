import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadReplay } from '../spikes/tauri-dev-shell/offline-environment-rs/reference.mjs';
import { createEnvironmentParityScratch } from './tauri-dev-shell-offline-environment-parity.mjs';

const replay = await loadReplay();
const result = (sample: unknown) => JSON.parse(replay(JSON.stringify(sample)));
const draft = { kind: 'draft', env: [], mcp: [] };
const server = { server: 2, args: [], env: [] };
const state = {
  revision: 4,
  env: [[3, 2]],
  mcp: [{ server: 1, args: [1, 0], env: [[1, 2]] }],
};
const prepare = { action: 'prepare', revision: 4 };
const commit = { action: 'commit', revision: 4 };
const transition = {
  kind: 'transition',
  state,
  pending: null,
  request: prepare,
};

describe('offline Environment parity scratch', () => {
  it('removes nested files from the original directory', () => {
    const scratch = createEnvironmentParityScratch();
    mkdirSync(join(scratch.path, 'bin'));
    writeFileSync(join(scratch.path, 'bin', 'staged'), 'owned');
    scratch.cleanup();
    expect(existsSync(scratch.path)).toBe(false);
  });

  it('rejects a symlink even when it points back to the original directory', () => {
    const scratch = createEnvironmentParityScratch();
    const holder = createEnvironmentParityScratch();
    const moved = join(holder.path, 'original');
    renameSync(scratch.path, moved);
    symlinkSync(moved, scratch.path, 'dir');
    try {
      expect(() => scratch.cleanup()).toThrow();
      expect(readlinkSync(scratch.path)).toBe(moved);
      expect(existsSync(moved)).toBe(true);
    } finally {
      if (existsSync(scratch.path) && readlinkSync(scratch.path) === moved)
        unlinkSync(scratch.path);
      holder.cleanup();
    }
  });

  it('refuses to remove a different private directory at the same path', () => {
    const scratch = createEnvironmentParityScratch();
    const holder = createEnvironmentParityScratch();
    const replacement = createEnvironmentParityScratch();
    writeFileSync(join(replacement.path, 'saved'), 'keep');
    // Keep the original inode alive inside another owned root. A failed
    // cleanup retires the original handle even when the directory survives.
    const moved = join(holder.path, 'original');
    renameSync(scratch.path, moved);
    renameSync(replacement.path, scratch.path);
    try {
      expect(() => scratch.cleanup()).toThrow();
      expect(readFileSync(join(scratch.path, 'saved'), 'utf8')).toBe('keep');
      expect(existsSync(moved)).toBe(true);
    } finally {
      holder.cleanup();
      if (existsSync(scratch.path)) renameSync(scratch.path, replacement.path);
      replacement.cleanup();
    }
  });
});

describe('offline Environment decision replay', () => {
  it('retains first position and final value for top-level duplicates, skipping blanks', () => {
    expect(result(draft)).toEqual({
      env: [],
      live: [],
      mcp: [],
      configs: [],
      duplicates: [],
    });
    expect(
      result({
        ...draft,
        env: [
          [4, 3],
          [0, 2],
          [1, 2],
          [4, 1],
        ],
      }),
    ).toEqual({
      env: [
        [4, 1],
        [1, 2],
      ],
      live: [
        ['D', 'one'],
        ['A', 'two'],
      ],
      duplicates: [],
      mcp: [],
      configs: [],
    });
  });

  it('preserves repeated servers and argument boundaries while omitting empty Electron fields', () => {
    const args = [3, 0, 1, 1];
    const mcp = [
      {
        ...server,
        args,
        env: [
          [3, 1],
          [0, 1],
          [0, 2],
        ],
      },
      { ...server, env: [[3, 2]] },
    ];
    expect(result({ ...draft, mcp })).toEqual({
      env: [],
      live: [],
      duplicates: [[], []],
      mcp: [{ ...server, args, env: [[3, 1]] }, mcp[1]],
      configs: [
        {
          name: 'S2',
          command: 'inert',
          args: ['three', '', 'one two', 'one two'],
          env: { C: 'one' },
        },
        { name: 'S2', command: 'inert', env: { C: 'two' } },
      ],
    });
    expect(
      result({ ...draft, mcp: [server, { ...server, server: 1, args: [0] }] })
        .configs,
    ).toEqual([
      { name: 'S2', command: 'inert' },
      { name: 'S1', command: 'inert', args: [''] },
    ]);
  });

  it('blocks both MCP projections until each server resolves its own duplicate keys', () => {
    const first = {
      ...server,
      env: [
        [1, 1],
        [3, 2],
        [3, 1],
        [1, 2],
      ],
    };
    const second = {
      ...server,
      env: [
        [3, 2],
        [3, 3],
        [3, 1],
      ],
    };
    for (const [mcp, duplicates] of [
      [
        [first, second],
        [[3, 1], [3]],
      ],
      [
        [server, second],
        [[], [3]],
      ],
      [
        [first, server],
        [[3, 1], []],
      ],
    ]) {
      expect(result({ ...draft, env: [[3, 3]], mcp })).toEqual({
        env: [[3, 3]],
        live: [['C', 'three']],
        duplicates,
        mcp: null,
        configs: null,
      });
    }
  });

  it('reveals exactly one sample and remasks on a second toggle or a reset', () => {
    const toggle = (current: number | null, target: number | null) =>
      result({ kind: 'reveal', current, target });
    expect(toggle(null, null)).toBeNull();
    expect(toggle(null, 1)).toBe(1);
    expect(toggle(1, 12)).toBe(12);
    expect(toggle(12, 12)).toBeNull();
    for (const current of [1, 12]) expect(toggle(current, null)).toBeNull();
  });

  it('prepares a single replacement or reset, publishes only on commit and discards on refresh or cancel', () => {
    for (const [change, expected] of [
      [{ env: [[2, 1]] }, { env: [[2, 1]], mcp: state.mcp }],
      [{ mcp: [server] }, { env: state.env, mcp: [server] }],
      [{ env: [] }, { env: [], mcp: state.mcp }],
      [{ mcp: [] }, { env: state.env, mcp: [] }],
      [{ reset: true }, { env: [], mcp: [] }],
    ]) {
      const request = { ...prepare, ...change };
      const pending = { revision: 5, ...expected };
      expect(result({ ...transition, request })).toEqual({ state, pending });
      const prepared = { ...transition, pending };
      expect(result({ ...prepared, request })).toBeNull();
      expect(result({ ...prepared, request: commit })).toEqual({
        state: pending,
      });
      expect(
        result({ ...prepared, request: { ...commit, action: 'cancel' } }),
      ).toEqual({ state });
      expect(result({ ...prepared, request: { action: 'read' } })).toEqual({
        state,
      });
      expect(
        result({ ...prepared, request: { ...commit, revision: 5 } }),
      ).toBeNull();
    }
  });

  it('refuses malformed proposals, stale revisions, no-ops and unprepared or impossible commits', () => {
    for (const request of [
      commit,
      { ...commit, action: 'cancel' },
      prepare,
      { ...prepare, env: state.env },
      { ...prepare, mcp: state.mcp },
      { ...prepare, env: [], mcp: [] },
      { ...prepare, mcp: [], reset: true },
      { ...prepare, reset: false },
      { ...prepare, revision: 3, env: [] },
      { ...prepare, env: [[0, 2]] },
      {
        ...prepare,
        env: [
          [1, 2],
          [1, 1],
        ],
      },
      {
        ...prepare,
        mcp: [
          {
            ...server,
            env: [
              [3, 2],
              [3, 2],
            ],
          },
        ],
      },
      { ...prepare, mcp: [{ ...server, command: 'inert' }] },
    ])
      expect(result({ ...transition, request })).toBeNull();
    for (const pending of [
      { ...state, revision: 5 },
      { ...state, revision: 6, mcp: [] },
      { revision: 5, env: [[1, 3]], mcp: [server] },
    ])
      expect(result({ ...transition, pending, request: commit })).toBeNull();
  });

  it('permits the final revision but never wraps into another proposal', () => {
    const last = { ...state, revision: 999_999 };
    const final = { revision: 1_000_000, env: [], mcp: [] };
    expect(
      result({
        ...transition,
        state: last,
        request: { ...prepare, revision: last.revision, reset: true },
      }),
    ).toEqual({ state: last, pending: final });
    expect(
      result({ ...transition, state: final, request: { action: 'read' } }),
    ).toEqual({ state: final });
    expect(
      result({
        ...transition,
        state: final,
        request: { ...prepare, revision: final.revision, mcp: [server] },
      }),
    ).toBeNull();
  });

  it('excludes malformed envelopes and out-of-catalog selectors from recordings', () => {
    expect(replay('{')).toBe('');
    expect(replay(JSON.stringify(draft).padEnd(1025))).toBe('');
    for (const sample of [
      null,
      [],
      {},
      { ...draft, extra: true },
      { ...draft, env: Array(5).fill([1, 2]) },
      ...[[5, 1], [0, 0], [1, 4], [1.1, 2], ['1', 1], [1], [1, 2, 3]].map(
        (pair) => ({ ...draft, env: [pair] }),
      ),
      { ...draft, mcp: [server, server, server] },
      ...[
        { server: 0 },
        { server: 3 },
        { args: [4] },
        { args: [0, 1, 2, 3, 0] },
        { env: [[1, -1]] },
        { command: 'inert' },
      ].map((fault) => ({ ...draft, mcp: [{ ...server, ...fault }] })),
      ...[0, 13, 1.5, '1', false].flatMap((value) => [
        { kind: 'reveal', current: null, target: value },
        { kind: 'reveal', current: value, target: null },
      ]),
      { ...transition, pending: undefined },
      { ...transition, request: { action: 'read', token: null } },
      ...[-1, 0, 1.5, 1_000_001].map((revision) => ({
        ...transition,
        state: { ...state, revision },
      })),
    ])
      expect(replay(JSON.stringify(sample))).toBe('');
  });
});
