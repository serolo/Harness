import { describe, expect, it } from 'vitest';
import { loadReplay } from '../spikes/tauri-dev-shell/project-registration-rs/reference.mjs';

const replay = await loadReplay();
const row = {
  id: '01923456-aaaa-7abc-8bcd-0123456789ab',
  repoPath: 'fixture',
  name: 'Onboarding Repository',
  defaultBranch: 'main',
  originUrl: '',
  createdAt: 200,
  archived: false,
};
const archived = {
  ...row,
  id: '01923456-aaaa-7abc-8bcd-0123456789ac',
  archived: true,
};
const seed = {
  ...row,
  id: 'dev-project',
  name: 'Development',
  repoPath: 'development',
};
const sample = {
  name: 'Café',
  existing: ['CAFE', 'cafe-2'],
  statuses: ['archived'],
  rows: [seed, archived, row],
  target: row.id,
};
const check = (patch: Partial<typeof sample>) =>
  JSON.parse(replay(JSON.stringify({ ...sample, ...patch })));

describe('ordinary registration decision adapter', () => {
  it('uses normalized naming, sorts active ties by descending ID and strips internal fields', () => {
    expect(check({})).toStrictEqual({
      decision: 'reuse',
      directory: 'cafe-3',
      eligible: true,
      removable: true,
      order: [seed.id, row.id],
      projects: [
        {
          id: row.id,
          repoPath: 'synthetic://dev-shell/project-registration',
          name: row.name,
          defaultBranch: 'main',
          originUrl: '',
          createdAt: 200,
        },
      ],
    });
    expect(check({ rows: [{ ...seed, createdAt: 100 }, row] }).order).toEqual([
      row.id,
      seed.id,
    ]);
    expect(
      check({ rows: [archived, seed], name: '', existing: [] }),
    ).toStrictEqual({
      decision: 'create',
      directory: 'project',
      eligible: false,
      removable: false,
      projects: [],
      order: [seed.id],
    });
    expect(
      check({ name: 'a'.repeat(64), existing: ['a'.repeat(63)] }).directory,
    ).toBe('a'.repeat(61) + '-2');
  });
  it('never assigns removal rights to a stale target or a live workspace', () => {
    for (const target of [archived.id, seed.id, ''])
      expect(check({ target })).toMatchObject({
        eligible: false,
        removable: false,
      });
    expect(check({ statuses: [] }).removable).toBe(true);
    for (const status of ['idle', 'working', 'needs_attention', 'unknown', ''])
      expect(check({ statuses: ['archived', status] }).removable).toBe(false);
  });
  it('rejects ambiguous ownership, substituted paths and malformed project metadata', () => {
    for (const rows of [
      [row, { ...archived, archived: false }],
      [{ ...row, repoPath: 'other' }],
      [{ ...row, id: seed.id }],
      [{ ...row, originUrl: 'external' }],
      [{ ...row, defaultBranch: 'changed' }],
      [{ ...row, name: seed.name }],
      [{ ...row, createdAt: 0 }],
    ])
      expect(check({ rows })).toMatchObject({
        decision: 'reject',
        eligible: false,
        removable: false,
        projects: [],
        order: [],
      });
  });
  it('rejects unbounded, malformed and extra fields before recording', () => {
    expect(replay('{')).toBe('');
    for (const input of [
      null,
      [],
      { ...sample, extra: true },
      { ...sample, name: 'é'.repeat(2049) },
      { ...sample, statuses: Array(65).fill('idle') },
      { ...sample, rows: Array(17).fill(row) },
      { ...sample, rows: [{ ...row, archived: 1 }] },
      { ...sample, rows: [{ ...row, id: '\ud800' }] },
    ])
      expect(replay(JSON.stringify(input))).toBe('');
  });
});
