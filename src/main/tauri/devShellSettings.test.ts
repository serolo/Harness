import { createHash } from 'node:crypto';
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sql } from 'kysely';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openDbAtPath } from '../db/openAtPath';
import { ProjectSettingsRepo } from '../db/repos/projectSettings';
import { DevShellSettings } from './devShellSettings';

const slotNames = [
  '.tauri-settings-user-a',
  '.tauri-settings-user-b',
  '.tauri-settings-local-a',
  '.tauri-settings-local-b',
] as const;
const managedProject = { projectId: 'dev-project' };
const usingFixtures = new Set<() => Promise<void>>();

afterEach(async () => {
  for (const cleanup of usingFixtures) await cleanup();
  usingFixtures.clear();
});

async function fixture() {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'harness-tauri-settings-test-')),
  );
  const removeRoot = () => rm(root, { recursive: true, force: true });
  usingFixtures.add(removeRoot);
  const runtimeProfileRoot = join(root, 'runtime-profile');
  await mkdir(runtimeProfileRoot, { mode: 0o700 });
  const slots = slotNames.map((name) => join(runtimeProfileRoot, name));
  await Promise.all(
    slots.map((path) => writeFile(path, '', { mode: 0o600, flag: 'wx' })),
  );
  const database = openDbAtPath(join(runtimeProfileRoot, 'app.db'));
  usingFixtures.delete(removeRoot);
  const sessions = new Set<DevShellSettings>();
  usingFixtures.add(async () => {
    try {
      for (const session of sessions) await session.close();
    } finally {
      try {
        await database.destroy();
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  });
  for (const id of ['dev-project', 'other-project']) {
    await database
      .insertInto('projects')
      .values({
        id,
        name: id,
        origin_url: '',
        default_branch: 'main',
        repo_path: join(root, id),
        created_at: 1,
        directory_name: id,
        archived_at: null,
      })
      .execute();
  }
  const emitChanged = vi.fn();
  async function open(knowledgeGeneration?: number) {
    const settings = await DevShellSettings.open({
      runtimeProfileRoot,
      database,
      emitChanged,
      ...(knowledgeGeneration === undefined
        ? {}
        : { fixtureKnowledge: true, generation: knowledgeGeneration }),
    });
    sessions.add(settings);
    return settings;
  }
  async function close(settings: DevShellSettings) {
    await settings.close();
    sessions.delete(settings);
  }
  return {
    root,
    runtimeProfileRoot,
    slots,
    database,
    emitChanged,
    open,
    close,
  };
}

const userSet = (keyPath: string, value: unknown) => ({
  layer: 'user',
  keyPath,
  value,
});
const projectWrite = (keyPath: string, value: unknown) => ({
  ...managedProject,
  keyPath,
  value,
});
const readUser = (settings: DevShellSettings) =>
  settings.invoke('settings:getEffective', null, 'main');
const readProject = (settings: DevShellSettings) =>
  settings.invoke('settings:getProject', managedProject, 'main');
const setUser = (settings: DevShellSettings, keyPath: string, value: unknown) =>
  settings.invoke('settings:set', userSet(keyPath, value), 'main');
const setProject = (
  settings: DevShellSettings,
  keyPath: string,
  value: unknown,
) =>
  settings.invoke('settings:setProject', projectWrite(keyPath, value), 'main');
const setLocal = (
  settings: DevShellSettings,
  keyPath: string,
  value: unknown,
) =>
  settings.invoke(
    'settings:setProjectLayer',
    { ...projectWrite(keyPath, value), layer: 'project-local' },
    'main',
  );

describe('offline Knowledge project preferences', () => {
  const wiki = 'knowledge.enabled';
  const search = 'knowledge.search.enabled';
  const provider = 'knowledge.search.provider';
  const limit = 'knowledge.search.max_results';
  const seed = { knowledge: { enabled: true } };
  const initial = {
    settings: {
      knowledge: {
        enabled: true,
        search: { enabled: true, provider: 'basic', max_results: 12 },
      },
    },
    provenance: {
      [wiki]: 'project-shared',
      [search]: 'default',
      [provider]: 'default',
      [limit]: 'default',
    },
    issues: [],
  };

  it('seeds only the active shared wiki flag, honors local overrides per leaf and publishes only commits', async () => {
    const f = await fixture();
    const repo = new ProjectSettingsRepo(f.database);
    const session = await f.open(1);
    await expect(repo.get('dev-project')).resolves.toEqual(seed);
    await expect(repo.get('other-project')).resolves.toBeNull();
    await expect(readProject(session)).resolves.toMatchObject(initial);
    await expect(readUser(session)).resolves.toMatchObject({
      knowledge: { enabled: false },
    });
    await setProject(session, wiki, true);
    expect(f.emitChanged).not.toHaveBeenCalled();
    await setProject(session, 'knowledge.inject_context', false);
    await setProject(session, wiki, false);
    await setProject(session, search, false);
    await setProject(session, provider, 'none');
    await session.invoke(
      'settings:setProjectLayer',
      {
        ...projectWrite(limit, 1),
        layer: 'project-shared',
      },
      'main',
    );
    await setLocal(session, limit, 100);
    await expect(setProject(session, limit, 2)).resolves.toMatchObject({
      settings: {
        knowledge: {
          enabled: false,
          search: { enabled: false, provider: 'none', max_results: 100 },
        },
      },
      provenance: {
        [wiki]: 'project-shared',
        [search]: 'project-shared',
        [provider]: 'project-shared',
        [limit]: 'project-local',
      },
    });
    await setLocal(session, wiki, true);
    await setLocal(session, search, true);
    await setLocal(session, provider, 'basic');
    await setLocal(session, provider, 'basic');
    await setProject(session, limit, 2);
    await expect(repo.get('dev-project')).resolves.toEqual({
      knowledge: {
        enabled: false,
        inject_context: false,
        search: { enabled: false, provider: 'none', max_results: 2 },
      },
    });
    await f.close(session);
    await expect(readProject(await f.open(2))).resolves.toMatchObject({
      settings: {
        knowledge: {
          enabled: true,
          inject_context: false,
          search: { enabled: true, provider: 'basic', max_results: 100 },
        },
      },
      provenance: {
        [wiki]: 'project-local',
        [search]: 'project-local',
        [provider]: 'project-local',
        [limit]: 'project-local',
      },
      issues: [],
    });
    expect(f.emitChanged.mock.calls).toEqual(
      Array.from({ length: 10 }, () => []),
    );
    const fresh = await fixture();
    await expect(readProject(await fresh.open(1))).resolves.toMatchObject(
      initial,
    );
    expect(fresh.emitChanged).not.toHaveBeenCalled();
  });

  it('never re-enables a saved false on reopen or restart, even with an interrupted local write', async () => {
    const f = await fixture();
    const session = await f.open(1);
    await setProject(session, wiki, false);
    await setLocal(session, search, false);
    await f.close(session);
    const slots = f.slots.slice(2);
    const bytes = await Promise.all(slots.map((path) => readFile(path)));
    await writeFile(
      slots[bytes.findIndex((value) => value.length === 0)],
      '{"version":1,"sequence":2,',
    );
    for (const generation of [1, 2]) {
      const next = await f.open(generation);
      await expect(readProject(next)).resolves.toMatchObject({
        settings: { knowledge: { enabled: false, search: { enabled: false } } },
        provenance: { [wiki]: 'project-shared', [search]: 'project-local' },
        issues: [],
      });
      await f.close(next);
    }
    expect(f.emitChanged.mock.calls).toEqual([[], []]);
  });

  it('does not backfill existing unrelated preferences or seed an archived project', async () => {
    const f = await fixture();
    const repo = new ProjectSettingsRepo(f.database);
    const sibling = { scripts: { run_mode: 'concurrent' } };
    await repo.save('dev-project', sibling);
    await expect(readProject(await f.open(1))).resolves.toMatchObject({
      settings: { knowledge: { enabled: false }, ...sibling },
      provenance: { [wiki]: 'default' },
    });
    await expect(repo.get('dev-project')).resolves.toEqual(sibling);
    expect(f.emitChanged).not.toHaveBeenCalled();
    const archived = await fixture();
    await archived.database
      .updateTable('projects')
      .set({ archived_at: 1 })
      .execute();
    await expect(archived.open(1)).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      new ProjectSettingsRepo(archived.database).get('dev-project'),
    ).resolves.toBeNull();
    expect(archived.emitChanged).not.toHaveBeenCalled();
  });

  it('reports invalid stored leaves and a missing shared row on restart without auto-repair', async () => {
    const f = await fixture();
    const repo = new ProjectSettingsRepo(f.database);
    const bad = { knowledge: { search: { provider: 'qmd' } } };
    await repo.save('dev-project', bad);
    const record = {
      version: 1,
      sequence: 1,
      layer: 'project-local',
      contents: { knowledge: { search: { max_results: 0 } } },
    };
    const corrupt = JSON.stringify({
      ...record,
      checksum: createHash('sha256')
        .update(JSON.stringify(record))
        .digest('hex'),
    });
    await writeFile(f.slots[2], corrupt);
    const session = await f.open(1);
    await expect(readProject(session)).resolves.toMatchObject({
      settings: { knowledge: { enabled: false } },
      issues: [
        { file: '/synthetic/settings/Project shared' },
        { file: '/synthetic/settings/Project local' },
      ],
    });
    for (const write of [setProject, setLocal])
      await expect(write(session, wiki, true)).rejects.toMatchObject({
        code: 'settings',
      });
    await expect(repo.get('dev-project')).resolves.toEqual(bad);
    expect(await readFile(f.slots[2], 'utf8')).toBe(corrupt);
    await f.close(session);
    await f.database.deleteFrom('project_settings').execute();
    await writeFile(f.slots[2], '');
    await expect(readProject(await f.open(2))).resolves.toMatchObject({
      settings: { knowledge: { enabled: false } },
      issues: [{ file: '/synthetic/settings/Project shared' }],
    });
    await expect(repo.get('dev-project')).resolves.toBeNull();
    expect(f.emitChanged).not.toHaveBeenCalled();
  });

  it('keeps ordinary shared preferences and rejects grant-only keys and stored leaves without authority', async () => {
    const f = await fixture();
    const session = await f.open();
    await setProject(session, limit, 25);
    await setProject(session, 'knowledge.inject_context', false);
    await setProject(session, 'knowledge.extract_after_turn', false);
    for (const [key, value] of [
      [wiki, true],
      [search, false],
      [provider, 'none'],
      [limit, 1],
    ] as const) {
      if (key !== limit)
        await expect(setProject(session, key, value)).rejects.toMatchObject({
          code: 'invalid_input',
        });
      await expect(setLocal(session, key, value)).rejects.toMatchObject({
        code: 'invalid_input',
      });
    }
    await new ProjectSettingsRepo(f.database).save('dev-project', seed);
    await expect(readProject(session)).resolves.toMatchObject({
      settings: { knowledge: { enabled: false } },
      issues: [{ file: '/synthetic/settings/Project shared' }],
    });
    expect(f.emitChanged.mock.calls).toEqual([[], [], []]);
  });

  it('rejects user writes, unsupported fields, coercion and omitted values without changing any layer', async () => {
    const f = await fixture();
    const session = await f.open(1);
    const invalid = { code: 'invalid_input' };
    for (const [key, value] of [
      [wiki, false],
      [search, false],
      [provider, 'none'],
      [limit, 1],
    ] as const) {
      await expect(setUser(session, key, value)).rejects.toMatchObject(invalid);
      await expect(
        session.invoke(
          'settings:setProject',
          { ...managedProject, keyPath: key },
          'main',
        ),
      ).rejects.toMatchObject(invalid);
      await expect(
        session.invoke(
          'settings:setProjectLayer',
          { ...projectWrite(key, value), layer: 'project-local', extra: true },
          'main',
        ),
      ).rejects.toMatchObject(invalid);
    }
    for (const [key, value] of [
      [wiki, null],
      [wiki, 'false'],
      [search, 0],
      [search, undefined],
      [provider, 'qmd'],
      [provider, 'Basic'],
      [provider, null],
      [limit, '1'],
      [limit, 0],
      [limit, -1],
      [limit, 1.5],
      [limit, 101],
      ['knowledge.search.rerank', false],
      ['knowledge.storage', 'github'],
    ] as const) {
      for (const write of [setLocal, setProject])
        await expect(write(session, key, value)).rejects.toMatchObject(invalid);
    }
    await expect(
      session.invoke(
        'settings:setProject',
        { ...projectWrite(wiki, false), projectId: 'other-project' },
        'main',
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      session.invoke('settings:setProject', projectWrite(wiki, false), 'aux'),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      new ProjectSettingsRepo(f.database).get('dev-project'),
    ).resolves.toEqual(seed);
    for (const slot of f.slots) expect(await readFile(slot, 'utf8')).toBe('');
    expect(f.emitChanged).not.toHaveBeenCalled();
  });

  it('keeps the committed flag and publishes nothing on a failed update or after archival', async () => {
    const f = await fixture();
    const session = await f.open(1);
    await sql`CREATE TRIGGER reject_knowledge BEFORE UPDATE ON project_settings BEGIN SELECT RAISE(ABORT, 'fixture error'); END`.execute(
      f.database,
    );
    await expect(setProject(session, wiki, false)).rejects.toMatchObject({
      code: 'internal',
    });
    await expect(readProject(session)).resolves.toMatchObject(initial);
    await f.database.updateTable('projects').set({ archived_at: 1 }).execute();
    for (const write of [setProject, setLocal])
      await expect(write(session, wiki, false)).rejects.toMatchObject({
        code: 'not_found',
      });
    expect(f.emitChanged).not.toHaveBeenCalled();
  });
});

describe('Tauri disposable Settings storage', () => {
  it('validates the Claude auto-compact enum in the user layer and restores provenance on restart', async () => {
    const key = 'agent.claudeAutoCompactWindow';
    const f = await fixture();
    const session = await f.open();
    const invalid = { code: 'invalid_input' };
    await expect(readUser(session)).resolves.toMatchObject({
      agent: { claudeAutoCompactWindow: 'inherit' },
    });
    await expect(
      session.invoke('settings:getProvenance', null, 'main'),
    ).resolves.toMatchObject({ [key]: 'default' });
    for (const value of ['1M', '200K', '400k ', 200000, null, false, {}, []]) {
      await expect(setUser(session, key, value)).rejects.toMatchObject(invalid);
    }
    await expect(setLocal(session, key, '200k')).rejects.toMatchObject(invalid);
    await expect(setProject(session, key, '400k')).rejects.toMatchObject(
      invalid,
    );
    expect(f.emitChanged).not.toHaveBeenCalled();
    for (const value of ['200k', 'inherit', '1m', '400k']) {
      await expect(setUser(session, key, value)).resolves.toMatchObject({
        agent: { claudeAutoCompactWindow: value },
      });
    }
    await f.close(session);
    const restored = await f.open();
    await expect(readUser(restored)).resolves.toMatchObject({
      agent: { claudeAutoCompactWindow: '400k' },
    });
    await expect(
      restored.invoke('settings:getProvenance', null, 'main'),
    ).resolves.toMatchObject({ [key]: 'user' });
    await f.close(restored);

    // A complete but invalid latest slot must fail closed, not silently replay
    // an older value. The checksum still matches the invalid payload.
    const record = {
      version: 1,
      sequence: 5,
      layer: 'user',
      contents: { agent: { claudeAutoCompactWindow: '4m' } },
    };
    const invalidSlot = JSON.stringify({
      ...record,
      checksum: createHash('sha256')
        .update(JSON.stringify(record))
        .digest('hex'),
    });
    await writeFile(f.slots[0], invalidSlot);
    const corrupted = await f.open();
    await expect(readUser(corrupted)).resolves.toMatchObject({
      agent: { claudeAutoCompactWindow: 'inherit' },
    });
    await expect(
      corrupted.invoke('settings:getIssues', null, 'main'),
    ).resolves.toEqual([
      expect.objectContaining({ file: '/synthetic/settings/User' }),
    ]);
    await expect(setUser(corrupted, key, '1m')).rejects.toMatchObject({
      code: 'settings',
    });
    expect(await readFile(f.slots[0], 'utf8')).toBe(invalidSlot);
    expect(f.emitChanged).toHaveBeenCalledTimes(4);
  });

  it('keeps user, shared, and local values separate and restores provenance after re-open', async () => {
    const f = await fixture();
    const session = await f.open();
    await expect(readUser(session)).resolves.toMatchObject({
      appearance: { theme: 'dark' },
    });
    await expect(readProject(session)).resolves.toMatchObject({
      provenance: { 'delegation.bulkReader.minLines': 'default' },
      issues: [],
    });

    await expect(
      setUser(session, 'appearance.theme', 'light'),
    ).resolves.toMatchObject({ appearance: { theme: 'light' } });
    await setProject(session, 'delegation.bulkReader.minLines', 550);
    await expect(
      setLocal(session, 'delegation.bulkReader.minLines', 850),
    ).resolves.toMatchObject({
      settings: { delegation: { bulkReader: { minLines: 850 } } },
      provenance: { 'delegation.bulkReader.minLines': 'project-local' },
    });
    await expect(
      setProject(session, 'delegation.bulkReader.minLines', 650),
    ).resolves.toMatchObject({
      settings: { delegation: { bulkReader: { minLines: 850 } } },
    });
    await expect(
      setProject(session, 'delegation.bulkReader.minLines', 650),
    ).resolves.toBeDefined();
    expect(f.emitChanged).toHaveBeenCalledTimes(4);
    expect(f.emitChanged.mock.calls).toEqual([[], [], [], []]);
    await expect(
      new ProjectSettingsRepo(f.database).get('dev-project'),
    ).resolves.toEqual({ delegation: { bulkReader: { minLines: 650 } } });
    await expect(readUser(session)).resolves.toMatchObject({
      delegation: { bulkReader: { minLines: 350 } },
    });

    await f.close(session);
    const restarted = await f.open();
    await expect(readProject(restarted)).resolves.toMatchObject({
      settings: {
        appearance: { theme: 'light' },
        delegation: { bulkReader: { minLines: 850 } },
      },
      provenance: {
        'appearance.theme': 'user',
        'delegation.bulkReader.minLines': 'project-local',
      },
      issues: [],
    });
    expect(f.emitChanged).toHaveBeenCalledTimes(4);
  });

  it('serializes concurrent writes even when multiple requests start from one snapshot', async () => {
    const f = await fixture();
    const session = await f.open();
    await Promise.all([
      setUser(session, 'appearance.theme', 'light'),
      setUser(session, 'notifications.onError', false),
      setUser(session, 'git.branchPrefix', 'harness_15'),
      setProject(session, 'delegation.bulkReader.minLines', 650),
      setProject(session, 'scripts.run_mode', 'concurrent'),
    ]);
    expect(f.emitChanged).toHaveBeenCalledTimes(5);
    await f.close(session);
    const restarted = await f.open();
    await expect(readProject(restarted)).resolves.toMatchObject({
      settings: {
        appearance: { theme: 'light' },
        notifications: { onError: false },
        git: { branchPrefix: 'harness_15' },
        delegation: { bulkReader: { minLines: 650 } },
        scripts: { run_mode: 'concurrent' },
      },
    });
  });

  it('loads the default harness and recovers an edited preference after a restart', async () => {
    const f = await fixture();
    const session = await f.open();
    await expect(session.getDefaultHarness()).resolves.toBe('claude_code');
    await setUser(session, 'agent.defaultHarness', 'cursor');
    await f.close(session);
    const restarted = await f.open();
    await expect(restarted.getDefaultHarness()).resolves.toBe('cursor');
  });

  it('advances the archive revision only on a committed policy change, including away and back', async () => {
    const f = await fixture();
    const session = await f.open();
    const policy = () => session.getArchivePolicy();
    const key = 'git.deleteWorktreeOnArchive';
    await expect(policy()).resolves.toEqual({
      willDeleteWorktree: true,
      revision: 0,
    });
    await setUser(session, key, true);
    await setUser(session, 'appearance.theme', 'light');
    await expect(policy()).resolves.toEqual({
      willDeleteWorktree: true,
      revision: 0,
    });
    await setUser(session, key, false);
    await expect(policy()).resolves.toEqual({
      willDeleteWorktree: false,
      revision: 1,
    });
    await setUser(session, key, true);
    await expect(policy()).resolves.toEqual({
      willDeleteWorktree: true,
      revision: 2,
    });
    await expect(setUser(session, key, 'false')).rejects.toMatchObject({
      code: 'invalid_input',
    });
    await expect(policy()).resolves.toEqual({
      willDeleteWorktree: true,
      revision: 2,
    });
    await setUser(session, key, false);
    await f.close(session);
    const restarted = await f.open();
    await expect(restarted.getArchivePolicy()).resolves.toEqual({
      willDeleteWorktree: false,
      revision: 0,
    });
    await expect(
      restarted.invoke('settings:getProvenance', null, 'main'),
    ).resolves.toMatchObject({ [key]: 'user' });
  });

  it('unsets only optional watchdogs and replaces Jira arrays without merging entries', async () => {
    const f = await fixture();
    const session = await f.open();
    await setUser(session, 'agent.claudeCodeIdleWatchdogMinutes', 45);
    await expect(
      session.invoke(
        'settings:set',
        {
          layer: 'user',
          keyPath: 'agent.claudeCodeIdleWatchdogMinutes',
          value: null,
        },
        'main',
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await session.invoke(
      'settings:set',
      {
        layer: 'user',
        keyPath: 'agent.claudeCodeIdleWatchdogMinutes',
      },
      'main',
    );
    expect(await readUser(session)).not.toHaveProperty(
      'agent.claudeCodeIdleWatchdogMinutes',
    );
    await expect(
      session.invoke(
        'settings:set',
        { layer: 'user', keyPath: 'appearance.theme' },
        'main',
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });

    await setProject(session, 'jira.projectKeys', ['DEV', 'WEB']);
    await expect(
      setProject(session, 'jira.projectKeys', ['API']),
    ).resolves.toMatchObject({
      settings: { jira: { projectKeys: ['API'] } },
      provenance: { 'jira.projectKeys': 'project-shared' },
    });
    await expect(
      setProject(session, 'jira.projectKeys', []),
    ).resolves.toMatchObject({ settings: { jira: { projectKeys: [] } } });
  });

  it('rejects disallowed layers, values, and selectors before changing state or broadcasting', async () => {
    const f = await fixture();
    const session = await f.open();
    const before = await Promise.all(f.slots.map((path) => readFile(path)));
    const canary = '/private/disallowed-test-value';
    const invalidUserWrites = [
      userSet('agent.mode', 'auto_accept'),
      userSet('agent.harnessImpl', 'mock'),
      userSet('agent.claudeChromeEnabled', true),
      userSet('agent.planTurnWatchdogMinutes', 0),
      userSet('agent.idleWatchdogMinutes', 1441),
      userSet('git.branchPrefix', canary),
      userSet('git.branchPrefix', 'a'.repeat(33)),
      userSet('git.branchPrefix', 'équipe'),
      userSet('scripts.run', [{ name: 'fixture', command: canary }]),
      userSet('env.PATH', canary),
      userSet('mcp', []),
      userSet('agent.__proto__.mode', 'plan'),
      { ...userSet('appearance.theme', 'light'), layer: 'project-local' },
      { ...userSet('appearance.theme', 'light'), path: canary },
    ];
    for (const request of invalidUserWrites) {
      const result = session.invoke('settings:set', request, 'main');
      await expect(result).rejects.toMatchObject({ code: 'invalid_input' });
      await expect(result).rejects.not.toThrow(canary);
    }
    await expect(
      setLocal(session, 'scripts.run_mode', 'concurrent'),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      setProject(session, 'knowledge.enabled', true),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      setProject(session, 'jira.statusColors', [
        { status: 'Ready', color: 'gray', extra: canary },
      ]),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      session.invoke(
        'settings:getProject',
        { projectId: 'other-project' },
        'main',
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      session.invoke(
        'settings:set',
        userSet('appearance.theme', 'light'),
        'other-window',
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    await f.database
      .updateTable('projects')
      .set({ archived_at: 2 })
      .where('id', '=', 'dev-project')
      .execute();
    await expect(
      setProject(session, 'scripts.run_mode', 'concurrent'),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      new ProjectSettingsRepo(f.database).get('dev-project'),
    ).resolves.toBeNull();
    expect(await Promise.all(f.slots.map((path) => readFile(path)))).toEqual(
      before,
    );
    expect(f.emitChanged).not.toHaveBeenCalled();
  });

  it('recovers a committed value from the intact slot after an interrupted write without replay', async () => {
    const f = await fixture();
    const session = await f.open();
    await setUser(session, 'appearance.theme', 'light');
    await f.close(session);
    const slots = await Promise.all(
      f.slots.slice(0, 2).map((path) => readFile(path)),
    );
    const inactiveSlot = slots.findIndex((value) => value.length === 0);
    expect(inactiveSlot).toBeGreaterThanOrEqual(0);
    await writeFile(f.slots[inactiveSlot], '{"version":1,"sequence":2,');

    const restarted = await f.open();
    await expect(readUser(restarted)).resolves.toMatchObject({
      appearance: { theme: 'light' },
    });
    expect(f.emitChanged).toHaveBeenCalledTimes(1);
    await expect(
      setUser(restarted, 'appearance.theme', 'dark'),
    ).resolves.toMatchObject({ appearance: { theme: 'dark' } });
    await f.close(restarted);
    await expect(readUser(await f.open())).resolves.toMatchObject({
      appearance: { theme: 'dark' },
    });
    expect(f.emitChanged).toHaveBeenCalledTimes(2);
  });

  it('reports corruption without exposing or replacing invalid stored layers', async () => {
    const f = await fixture();
    const canary = '/private/settings-canary-value';
    const record = {
      version: 1,
      sequence: 1,
      layer: 'user',
      contents: { env: { VALUE: canary } },
    };
    const corrupt = JSON.stringify({
      ...record,
      checksum: createHash('sha256')
        .update(JSON.stringify(record))
        .digest('hex'),
    });
    await Promise.all(
      f.slots.slice(0, 2).map((path) => writeFile(path, corrupt)),
    );
    await new ProjectSettingsRepo(f.database).save('dev-project', {
      mcp: [{ name: canary, command: canary }],
    });
    const session = await f.open();
    const userIssues = await session.invoke('settings:getIssues', null, 'main');
    expect(userIssues).toEqual([
      expect.objectContaining({ file: '/synthetic/settings/User' }),
    ]);
    const project = await readProject(session);
    expect(project).toMatchObject({
      settings: { env: {}, mcp: [] },
      issues: expect.arrayContaining([
        expect.objectContaining({ file: '/synthetic/settings/Project shared' }),
      ]),
    });
    expect(JSON.stringify({ userIssues, project })).not.toContain(canary);
    expect(JSON.stringify({ userIssues, project })).not.toContain(
      f.runtimeProfileRoot,
    );
    await expect(
      setUser(session, 'appearance.theme', 'light'),
    ).rejects.toMatchObject({ code: 'settings' });
    await expect(
      setProject(session, 'scripts.run_mode', 'concurrent'),
    ).rejects.toMatchObject({ code: 'settings' });
    for (const path of f.slots.slice(0, 2))
      expect(await readFile(path, 'utf-8')).toBe(corrupt);
    expect(f.emitChanged).not.toHaveBeenCalled();
  });

  it('does not publish a failed project transaction and accepts the subsequent retry', async () => {
    const f = await fixture();
    const session = await f.open();
    await sql`CREATE TRIGGER reject_settings BEFORE INSERT ON project_settings BEGIN SELECT RAISE(ABORT, 'disposable test error'); END`.execute(
      f.database,
    );
    const failed = setProject(session, 'scripts.run_mode', 'concurrent');
    await expect(failed).rejects.toMatchObject({ code: 'internal' });
    await expect(failed).rejects.not.toThrow('disposable test error');
    await expect(readProject(session)).resolves.toMatchObject({
      settings: { scripts: { run_mode: 'single' } },
    });
    expect(f.emitChanged).not.toHaveBeenCalled();
    await sql`DROP TRIGGER reject_settings`.execute(f.database);
    await expect(
      setProject(session, 'scripts.run_mode', 'concurrent'),
    ).resolves.toMatchObject({
      settings: { scripts: { run_mode: 'concurrent' } },
    });
    expect(f.emitChanged).toHaveBeenCalledTimes(1);
  });

  it.each(['symlink', 'hardlink'] as const)(
    'rejects a %s in a fixed slot before opening storage',
    async (type) => {
      const f = await fixture();
      const canary = join(f.root, 'outside-runtime-canary');
      await writeFile(canary, 'unchanged', { mode: 0o600 });
      await unlink(f.slots[0]);
      await (type === 'symlink' ? symlink : link)(canary, f.slots[0]);
      await expect(f.open()).rejects.toMatchObject({ code: 'conflict' });
      expect(await readFile(canary, 'utf-8')).toBe('unchanged');
    },
  );

  it('does not write through a relocated profile path after opening its slots', async () => {
    const f = await fixture();
    const session = await f.open();
    const original = join(f.root, 'displaced-profile');
    const replacement = join(f.root, 'outside-runtime');
    await mkdir(replacement, { mode: 0o700 });
    await Promise.all(
      slotNames.map((name) =>
        writeFile(join(replacement, name), 'external fixture bytes', {
          mode: 0o600,
        }),
      ),
    );
    await rename(f.runtimeProfileRoot, original);
    await symlink(replacement, f.runtimeProfileRoot, 'dir');
    try {
      await expect(
        setUser(session, 'appearance.theme', 'light'),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(f.emitChanged).not.toHaveBeenCalled();
      for (const name of slotNames)
        expect(await readFile(join(replacement, name), 'utf-8')).toBe(
          'external fixture bytes',
        );
    } finally {
      await unlink(f.runtimeProfileRoot);
      await rename(original, f.runtimeProfileRoot);
    }
  });
});
