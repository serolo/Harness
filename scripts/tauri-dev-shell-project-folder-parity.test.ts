import { describe, expect, it } from 'vitest';
import { loadReplay } from '../spikes/tauri-dev-shell/project-folder-rs/reference.mjs';
import {
  projectFolderDecision,
  type ProjectFolderInput,
} from '../src/main/tauri/devShellProjectFolderPolicy';
import { CITY_NAMES } from '../src/main/workspace/naming';

const replay = await loadReplay();
const base: ProjectFolderInput = {
  action: 'create',
  branch: 'feature/local',
  occupied: false,
  liveNames: ['Development'],
  deleteOnArchive: true,
};
function project(patch: Partial<ProjectFolderInput>) {
  const input = { ...base, ...patch };
  const actual = JSON.parse(
    replay(JSON.stringify({ ...input, location: 'project' })),
  );
  expect(actual).toStrictEqual(projectFolderDecision(input));
  return actual;
}
describe('offline project-folder decision replay', () => {
  it('uses the checked-out branch and the first free live name', () => {
    for (const [liveNames, name] of [
      [[], 'current'],
      [['current', 'paris'], 'tokyo'],
      [['current', ...CITY_NAMES, 'paris-2'], 'tokyo-2'],
    ] as const) {
      expect(project({ liveNames: [...liveNames] })).toStrictEqual({
        ok: true,
        name,
        branch: 'feature/local',
        location: 'project',
        willDeleteWorktree: false,
      });
    }
    expect(project({ name: '  Café folder  ' })).toMatchObject({
      name: 'Café folder',
    });
    expect(project({ name: 'é'.repeat(64) })).toMatchObject({ ok: true });
    for (const name of ['', '  ', '●', 'A\u200bB', 'é'.repeat(65)])
      expect(project({ name })).toEqual({ ok: false, code: 'invalid_input' });
  });
  it.each(['create', 'restore'] as const)(
    'rejects unavailable checkouts and live conflicts on %s',
    (action) => {
      const input = { action, name: 'Current' };
      expect(project(input)).toMatchObject({
        ok: true,
        branch: 'feature/local',
      });
      for (const branch of [
        null,
        'HEAD',
        '-unsafe',
        '../escape',
        'branch.lock',
        'feature//local',
      ])
        expect(project({ ...input, branch })).toEqual({
          ok: false,
          code: 'conflict',
        });
      expect(project({ ...input, occupied: true })).toEqual({
        ok: false,
        code: 'conflict',
      });
      expect(project({ ...input, liveNames: ['Current'] })).toEqual({
        ok: false,
        code: 'conflict',
      });
    },
  );
  it.each([true, false])(
    'applies the deletion preference only to a managed worktree (%s)',
    (deleteOnArchive) => {
      const input = {
        action: 'archive' as const,
        name: 'Existing',
        deleteOnArchive,
      };
      expect(project(input)).toMatchObject({
        ok: true,
        location: 'project',
        willDeleteWorktree: false,
      });
      expect(
        JSON.parse(
          replay(JSON.stringify({ ...base, ...input, location: 'worktree' })),
        ),
      ).toStrictEqual({
        location: 'worktree',
        willDeleteWorktree: deleteOnArchive,
      });
    },
  );
  it('fails closed on malformed inputs, mixed locations and byte limits', () => {
    const valid = { ...base, location: 'project' };
    for (const patch of [
      { branch: undefined },
      { name: null },
      { occupied: 1 },
      { liveNames: ['main', null] },
      { liveNames: Array(129).fill('n') },
      { location: 'worktree' },
      { location: 'repository' },
      { action: 'delete' },
      { deleteOnArchive: 'false' },
      { path: 'private-canary' },
      { name: '\ud800' },
    ])
      expect(replay(JSON.stringify({ ...valid, ...patch }))).toBe('');
    for (const value of ['[', '{}', 'null', '[]', 'true'])
      expect(replay(value)).toBe('');
    const encoded = JSON.stringify({ ...valid, liveNames: ['🧪'] });
    const limit = encoded + ' '.repeat(4096 - Buffer.byteLength(encoded));
    expect(replay(limit)).not.toBe('');
    expect(replay(limit + ' ')).toBe('');
  });
});
