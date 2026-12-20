import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { execa } from 'execa';
import { sql } from 'kysely';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openDbAtPath } from '../db/openAtPath';
import { TurnsRepo } from '../db/repos/turns';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { DEV_SHELL_SETTINGS_FILES } from './devShellSettings';
import {
  DevShellFrameDecoder,
  encodeDevShellFrame,
  runDevShellSidecar,
  type DevShellFrame,
  type SyntheticDevShellBootstrap,
} from './devShellSidecar';

const selection = { localPath: 'synthetic://dev-shell/project-registration' };
const key = Buffer.alloc(32, 7);
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function git(repository: string, ...args: string[]): Promise<void> {
  await execa(
    '/usr/bin/git',
    [
      '-C',
      repository,
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      ...args,
    ],
    {
      extendEnv: false,
      env: {
        PATH: '/usr/bin:/bin',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
      },
      stdin: 'ignore',
    },
  );
}

async function initializeRepository(path: string): Promise<void> {
  await mkdir(path, { mode: 0o700 });
  await git(path, 'init', '-b', 'main');
  await writeFile(join(path, 'README.md'), 'disposable repository\n');
  await git(path, 'add', 'README.md');
  await git(path, 'commit', '-m', 'fixture');
}

async function snapshot(path: string): Promise<Array<[string, string]>> {
  const entries = await readdir(path, { withFileTypes: true });
  const result: Array<[string, string]> = [];
  for (const entry of entries.sort((left, right) =>
    left.name.localeCompare(right.name),
  )) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) {
      for (const [name, digest] of await snapshot(child)) {
        result.push([join(entry.name, name), digest]);
      }
    } else {
      expect(entry.isFile()).toBe(true);
      result.push([
        entry.name,
        createHash('sha256')
          .update(await readFile(child))
          .digest('hex'),
      ]);
    }
  }
  return result;
}

async function fixture() {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'harness-tauri-registration-test-')),
  );
  roots.push(root);
  const runtimeProfileRoot = join(root, 'runtime-profile');
  const destinationParent = join(root, 'control');
  const onboarding = join(destinationParent, 'onboarding-repository');
  const lifecycleJournalRoot = join(destinationParent, 'lifecycle-journal');
  const repositoryRoot = join(root, 'repository');
  const sourceProfileRoot = join(root, 'profile-source');
  const managedWorktreeRoot = join(root, 'managed-worktrees');
  for (const path of [
    runtimeProfileRoot,
    destinationParent,
    lifecycleJournalRoot,
    sourceProfileRoot,
    managedWorktreeRoot,
  ]) {
    await mkdir(path, { mode: 0o700 });
  }
  await Promise.all([
    initializeRepository(repositoryRoot),
    initializeRepository(onboarding),
  ]);
  await Promise.all(
    [
      ...DEV_SHELL_SETTINGS_FILES,
      '.tauri-settings-registered-local-a',
      '.tauri-settings-registered-local-b',
    ].map((name) =>
      writeFile(join(runtimeProfileRoot, name), '', {
        mode: 0o600,
        flag: 'wx',
      }),
    ),
  );
  const dbPath = join(runtimeProfileRoot, 'app.db');
  const db = openDbAtPath(dbPath);
  try {
    await db
      .insertInto('projects')
      .values({
        id: 'dev-project',
        name: 'Existing synthetic project',
        origin_url: '',
        default_branch: 'main',
        repo_path: repositoryRoot,
        created_at: 1,
        directory_name: 'existing',
        archived_at: null,
      })
      .execute();
  } finally {
    await db.destroy();
  }

  const bootstrap: SyntheticDevShellBootstrap & { projectRegistration: true } =
    {
      version: 1,
      profileMode: 'synthetic',
      generation: 1,
      keyBase64: key.toString('base64'),
      sourceProfileRoot,
      destinationParent,
      runtimeProfileRoot,
      repositoryRoot,
      managedWorktreeRoot,
      lifecycleJournalRoot,
      projectId: 'dev-project',
      initialWorkspaceId: 'dev-workspace',
      gitExecutable: '/usr/bin/git',
      workspaceRoots: [],
      githubFixture: null,
      projectRegistration: true,
    };
  return { root, onboarding, dbPath, bootstrap };
}

async function openSidecar(bootstrap: SyntheticDevShellBootstrap) {
  const input = new PassThrough();
  const output = new PassThrough();
  const decoder = new DevShellFrameDecoder(key, bootstrap.generation);
  const frames: DevShellFrame[] = [];
  const ignoredReplies = new Set<string>();
  output.on('data', (bytes: Buffer) => {
    frames.push(
      ...decoder
        .push(bytes)
        .filter(({ requestId }) => !ignoredReplies.has(requestId)),
    );
  });
  const running = runDevShellSidecar(input, output);
  void running.catch(() => undefined);
  const body = Buffer.from(JSON.stringify(bootstrap));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(body.length);
  input.write(Buffer.concat([prefix, body]));
  const close = async () => {
    if (!input.writableEnded) input.end();
    await running;
  };
  try {
    await vi.waitFor(() =>
      expect(frames.some(({ kind }) => kind === 'ready')).toBe(true),
    );
  } catch (error) {
    await close();
    throw error;
  }
  let sequence = 0;
  const send = (
    route: string,
    request: unknown,
    owner: string,
    ignoreReply = false,
  ): string => {
    sequence += 1;
    const requestId = `registration-${sequence}`;
    if (ignoreReply) ignoredReplies.add(requestId);
    input.write(
      encodeDevShellFrame(
        {
          version: 1,
          generation: bootstrap.generation,
          sequence,
          requestId,
          kind: 'request',
          payload: { route, request, owner },
        },
        key,
      ),
    );
    return requestId;
  };
  return {
    close,
    events: () => frames.filter(({ kind }) => kind === 'event'),
    sendWithoutReply: (route: string, request: unknown) =>
      send(route, request, 'main', true),
    async request(
      route: string,
      request: unknown,
      owner = 'main',
    ): Promise<DevShellFrame> {
      const requestId = send(route, request, owner);
      return vi.waitFor(() => {
        const reply = frames.find(
          (candidate) => candidate.requestId === requestId,
        );
        expect(reply).toBeDefined();
        return reply as DevShellFrame;
      });
    },
  };
}

describe.skipIf(process.platform === 'win32')(
  'development-shell project registration on the authenticated wire',
  () => {
    it('rejects routing, owner, payload and pre-existing project authority outside the synthetic grant', async () => {
      const { bootstrap, onboarding } = await fixture();
      const sidecar = await openSidecar(bootstrap);
      try {
        for (const rejected of [
          await sidecar.request('project:pickDirectory', null),
          await sidecar.request('project:add', selection, 'other-window'),
          await sidecar.request('project:add', { localPath: onboarding }),
          await sidecar.request('project:add', {
            ...selection,
            repositoryPath: onboarding,
          }),
          await sidecar.request('project:remove', { projectId: 'dev-project' }),
        ]) {
          expect(rejected).toMatchObject({
            kind: 'error',
            payload: { __appError: true },
          });
          expect(JSON.stringify(rejected)).not.toContain(onboarding);
        }
        expect(await sidecar.request('project:list', null)).toMatchObject({
          kind: 'response',
          payload: [expect.objectContaining({ id: 'dev-project' })],
        });
      } finally {
        await sidecar.close();
      }
    });

    it('registers once across concurrent requests and a restart without adding workspace authority', async () => {
      const { bootstrap, onboarding } = await fixture();
      const before = await snapshot(onboarding);
      let sidecar = await openSidecar(bootstrap);
      try {
        const [first, second] = await Promise.all([
          sidecar.request('project:add', selection),
          sidecar.request('project:add', selection),
        ]);
        expect(first).toMatchObject({
          kind: 'response',
          payload: { defaultBranch: 'main', id: expect.any(String) },
        });
        expect(second).toMatchObject({
          kind: 'response',
          payload: first.payload,
        });
        const id = (first.payload as { id: string }).id;
        expect(JSON.stringify(first.payload)).not.toContain(onboarding);
        expect(
          await sidecar.request('project:getCurrentBranch', { projectId: id }),
        ).toMatchObject({ kind: 'error', payload: { __appError: true } });

        await sidecar.close();
        sidecar = await openSidecar({ ...bootstrap, generation: 2 });
        const projects = await sidecar.request('project:list', null);
        expect(projects).toMatchObject({
          kind: 'response',
          payload: [
            expect.objectContaining({ id }),
            expect.objectContaining({ id: 'dev-project' }),
          ],
        });
        expect(JSON.stringify(projects.payload)).not.toContain(onboarding);
        expect(await sidecar.request('project:add', selection)).toMatchObject({
          kind: 'response',
          payload: first.payload,
        });
        expect(await snapshot(onboarding)).toEqual(before);
      } finally {
        await sidecar.close();
      }
    });

    it('rejects unknown Settings selectors and resumes committed preferences after a lost renderer connection', async () => {
      const { bootstrap } = await fixture();
      let sidecar = await openSidecar(bootstrap);
      try {
        const fixtureProject = { projectId: 'dev-project' };
        const setTheme = {
          layer: 'user',
          keyPath: 'appearance.theme',
          value: 'light',
        };
        expect(
          await sidecar.request('settings:getEffective', null),
        ).toMatchObject({
          kind: 'response',
          payload: { appearance: { theme: 'dark' } },
        });
        const unknown = { projectId: '00000000-0000-7000-8000-000000000000' };
        for (const frame of [
          await sidecar.request('settings:getProject', unknown),
          await sidecar.request('settings:setProject', {
            ...unknown,
            keyPath: 'scripts.run_mode',
            value: 'concurrent',
          }),
          await sidecar.request('settings:set', setTheme, 'foreign-window'),
          await sidecar.request('settings:set', {
            ...setTheme,
            keyPath: 'env.PATH',
          }),
        ]) {
          expect(frame).toMatchObject({
            kind: 'error',
            payload: { __appError: true },
          });
        }
        expect(sidecar.events()).toHaveLength(0);

        expect(await sidecar.request('settings:set', setTheme)).toMatchObject({
          kind: 'response',
          payload: { appearance: { theme: 'light' } },
        });
        expect(
          await sidecar.request('settings:getProvenance', null),
        ).toMatchObject({
          kind: 'response',
          payload: { 'appearance.theme': 'user' },
        });
        expect(await sidecar.request('settings:getIssues', null)).toMatchObject(
          { kind: 'response', payload: [] },
        );
        expect(
          await sidecar.request('settings:setProject', {
            ...fixtureProject,
            keyPath: 'scripts.run_mode',
            value: 'concurrent',
          }),
        ).toMatchObject({
          kind: 'response',
          payload: { settings: { scripts: { run_mode: 'concurrent' } } },
        });
        expect(
          await sidecar.request('settings:setProjectLayer', {
            ...fixtureProject,
            layer: 'project-local',
            keyPath: 'delegation.bulkReader.minLines',
            value: 500,
          }),
        ).toMatchObject({
          kind: 'response',
          payload: {
            settings: { delegation: { bulkReader: { minLines: 500 } } },
          },
        });
        expect(sidecar.events().map(({ payload }) => payload)).toEqual(
          Array.from({ length: 3 }, () => ({
            event: 'settings:changed',
            payload: {},
          })),
        );

        sidecar.sendWithoutReply('settings:set', {
          layer: 'user',
          keyPath: 'notifications.onError',
          value: false,
        });
        await vi.waitFor(() => expect(sidecar.events()).toHaveLength(4));
        await sidecar.close();
        sidecar = await openSidecar({ ...bootstrap, generation: 2 });
        expect(
          await sidecar.request('settings:getProject', fixtureProject),
        ).toMatchObject({
          kind: 'response',
          payload: {
            settings: {
              appearance: { theme: 'light' },
              notifications: { onError: false },
              scripts: { run_mode: 'concurrent' },
              delegation: { bulkReader: { minLines: 500 } },
            },
            provenance: {
              'appearance.theme': 'user',
              'scripts.run_mode': 'project-shared',
              'delegation.bulkReader.minLines': 'project-local',
            },
            issues: [],
          },
        });
        expect(sidecar.events()).toHaveLength(0);
      } finally {
        await sidecar.close();
      }
    });

    it('isolates both Settings layers through restart, removal, and a fresh registration', async () => {
      const { bootstrap, onboarding } = await fixture();
      const before = await snapshot(onboarding);
      let sidecar = await openSidecar(bootstrap);
      const seeded = { projectId: 'dev-project' };
      const readProject = (projectId: string) =>
        sidecar.request('settings:getProject', { projectId });
      const localEdit = (projectId: string, value: number) => ({
        projectId,
        layer: 'project-local',
        keyPath: 'delegation.bulkReader.minLines',
        value,
      });
      try {
        const result = await sidecar.request('project:add', selection);
        expect(result).toMatchObject({
          kind: 'response',
          payload: { id: expect.any(String) },
        });
        const registered = (result.payload as { id: string }).id;
        const sharedEdit = {
          projectId: registered,
          keyPath: 'scripts.run_mode',
          value: 'concurrent',
        };

        expect(
          await sidecar.request('settings:setProject', sharedEdit),
        ).toMatchObject({
          kind: 'response',
          payload: {
            settings: { scripts: { run_mode: 'concurrent' } },
            provenance: { 'scripts.run_mode': 'project-shared' },
          },
        });
        expect(
          await sidecar.request(
            'settings:setProjectLayer',
            localEdit(seeded.projectId, 500),
          ),
        ).toMatchObject({ kind: 'response' });
        expect(await readProject(registered)).toMatchObject({
          kind: 'response',
          payload: {
            settings: { delegation: { bulkReader: { minLines: 350 } } },
          },
        });
        expect(await readProject(seeded.projectId)).toMatchObject({
          kind: 'response',
          payload: {
            settings: {
              scripts: { run_mode: 'single' },
              delegation: { bulkReader: { minLines: 500 } },
            },
          },
        });

        sidecar.sendWithoutReply(
          'settings:setProjectLayer',
          localEdit(registered, 800),
        );
        await vi.waitFor(() => expect(sidecar.events()).toHaveLength(4));
        await sidecar.close();
        sidecar = await openSidecar({ ...bootstrap, generation: 2 });
        expect(await readProject(registered)).toMatchObject({
          kind: 'response',
          payload: {
            settings: {
              scripts: { run_mode: 'concurrent' },
              delegation: { bulkReader: { minLines: 800 } },
            },
            provenance: {
              'scripts.run_mode': 'project-shared',
              'delegation.bulkReader.minLines': 'project-local',
            },
          },
        });
        expect(await readProject(seeded.projectId)).toMatchObject({
          kind: 'response',
          payload: {
            settings: {
              scripts: { run_mode: 'single' },
              delegation: { bulkReader: { minLines: 500 } },
            },
          },
        });
        expect(sidecar.events()).toHaveLength(0);
        expect(
          await sidecar.request('project:remove', { projectId: registered }),
        ).toMatchObject({ kind: 'response' });
        expect(await readProject(registered)).toMatchObject({ kind: 'error' });
        expect(
          await sidecar.request(
            'settings:setProjectLayer',
            localEdit(registered, 900),
          ),
        ).toMatchObject({ kind: 'error' });

        const fresh = await sidecar.request('project:add', selection);
        expect(fresh).toMatchObject({
          kind: 'response',
          payload: { id: expect.any(String) },
        });
        const newId = (fresh.payload as { id: string }).id;
        expect(newId).not.toBe(registered);
        expect(await readProject(newId)).toMatchObject({
          kind: 'response',
          payload: {
            settings: {
              scripts: { run_mode: 'single' },
              delegation: { bulkReader: { minLines: 350 } },
            },
            provenance: {
              'scripts.run_mode': 'default',
              'delegation.bulkReader.minLines': 'default',
            },
          },
        });
        expect(
          await sidecar.request(
            'settings:setProjectLayer',
            localEdit(newId, 600),
          ),
        ).toMatchObject({
          kind: 'response',
          payload: {
            settings: { delegation: { bulkReader: { minLines: 600 } } },
          },
        });
        expect(await snapshot(onboarding)).toEqual(before);
      } finally {
        await sidecar.close();
      }
    });

    it('denies Settings for a registered row after the fixture is moved or the opt-in is absent', async () => {
      const { bootstrap, onboarding, root } = await fixture();
      let sidecar = await openSidecar(bootstrap);
      try {
        const added = await sidecar.request('project:add', selection);
        expect(added).toMatchObject({
          kind: 'response',
          payload: { id: expect.any(String) },
        });
        const priorEvents = sidecar.events();
        const request = { projectId: (added.payload as { id: string }).id };
        await rename(onboarding, join(root, 'original-onboarding'));
        await initializeRepository(onboarding);
        const write = {
          ...request,
          keyPath: 'scripts.run_mode',
          value: 'concurrent',
        };
        expect(
          await sidecar.request('settings:getProject', request),
        ).toMatchObject({ kind: 'error' });
        expect(
          await sidecar.request('settings:setProject', write),
        ).toMatchObject({ kind: 'error' });
        expect(sidecar.events()).toEqual(priorEvents);
        await sidecar.close();
        const defaultBootstrap: SyntheticDevShellBootstrap = {
          ...bootstrap,
          generation: 2,
        };
        delete defaultBootstrap.projectRegistration;
        sidecar = await openSidecar(defaultBootstrap);
        expect(
          await sidecar.request('settings:getProject', request),
        ).toMatchObject({ kind: 'error' });
        expect(
          await sidecar.request('settings:setProject', write),
        ).toMatchObject({ kind: 'error' });
        expect(sidecar.events()).toEqual([]);
      } finally {
        await sidecar.close();
      }
    });

    it('rejects a Settings write queued behind removal of its registered project', async () => {
      const { bootstrap, onboarding } = await fixture();
      const before = await snapshot(onboarding);
      const sidecar = await openSidecar(bootstrap);
      try {
        const added = await sidecar.request('project:add', selection);
        expect(added).toMatchObject({
          kind: 'response',
          payload: { id: expect.any(String) },
        });
        const projectId = (added.payload as { id: string }).id;
        const priorEvents = sidecar.events().length;
        const [removed, write] = await Promise.all([
          sidecar.request('project:remove', { projectId }),
          sidecar.request('settings:setProject', {
            projectId,
            keyPath: 'scripts.run_mode',
            value: 'concurrent',
          }),
        ]);
        expect(removed).toMatchObject({ kind: 'response' });
        expect(write).toMatchObject({
          kind: 'error',
          payload: { code: 'not_found' },
        });
        expect(sidecar.events()).toHaveLength(priorEvents + 1);
        expect(await snapshot(onboarding)).toEqual(before);
      } finally {
        await sidecar.close();
      }
    });

    it('protects active workspaces and preserves archived history and repository bytes on removal', async () => {
      const { bootstrap, onboarding, dbPath } = await fixture();
      const before = await snapshot(onboarding);
      let sidecar = await openSidecar(bootstrap);
      try {
        const added = await sidecar.request('project:add', selection);
        expect(added).toMatchObject({
          kind: 'response',
          payload: { id: expect.any(String) },
        });
        const projectId = (added.payload as { id: string }).id;
        await sidecar.close();

        const db = openDbAtPath(dbPath);
        const workspaces = new WorkspacesRepo(db);
        const turns = new TurnsRepo(db);
        try {
          const active = await workspaces.create({
            projectId,
            name: 'Existing workspace',
            branch: 'main',
            baseBranch: 'main',
            harness: 'codex',
            status: 'idle',
          });
          const history = await turns.create({
            workspaceId: active.id,
            idx: 1,
            status: 'completed',
          });
          sidecar = await openSidecar({ ...bootstrap, generation: 2 });
          expect(
            await sidecar.request('project:remove', { projectId }),
          ).toMatchObject({
            kind: 'error',
            payload: { __appError: true, code: 'conflict' },
          });
          expect((await sidecar.request('project:list', null)).payload).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ id: projectId }),
            ]),
          );

          const archived = await workspaces.update(active.id, {
            status: 'archived',
            archivedAt: 100,
          });
          expect(archived).not.toBeNull();
          expect(
            await sidecar.request('project:remove', { projectId }),
          ).toMatchObject({ kind: 'response', payload: null });
          expect(await sidecar.request('project:list', null)).toMatchObject({
            kind: 'response',
            payload: [expect.objectContaining({ id: 'dev-project' })],
          });
          expect(await workspaces.getById(active.id)).toEqual(archived);
          expect(await turns.listByWorkspace(active.id)).toEqual([history]);
          const stored = await db
            .selectFrom('projects')
            .selectAll()
            .where('id', '=', projectId)
            .executeTakeFirstOrThrow();
          expect(stored.archived_at).toEqual(expect.any(Number));
          expect(await snapshot(onboarding)).toEqual(before);
        } finally {
          await db.destroy();
        }
      } finally {
        await sidecar.close();
      }
    });

    it('leaves no registration after a failed insert and lets a fresh request succeed', async () => {
      const { bootstrap, dbPath, onboarding } = await fixture();
      const before = await snapshot(onboarding);
      const db = openDbAtPath(dbPath);
      const sidecar = await openSidecar(bootstrap);
      try {
        await sql`CREATE TRIGGER reject_registration_fixture BEFORE INSERT ON projects
          BEGIN SELECT RAISE(ABORT, 'fixture-sqlite-rejection'); END`.execute(
          db,
        );
        const failed = await sidecar.request('project:add', selection);
        expect(failed).toMatchObject({
          kind: 'error',
          payload: { __appError: true },
        });
        expect(JSON.stringify(failed.payload)).not.toContain(
          'fixture-sqlite-rejection',
        );
        expect(await sidecar.request('project:list', null)).toMatchObject({
          kind: 'response',
          payload: [expect.objectContaining({ id: 'dev-project' })],
        });

        await sql`DROP TRIGGER reject_registration_fixture`.execute(db);
        expect(await sidecar.request('project:add', selection)).toMatchObject({
          kind: 'response',
          payload: { defaultBranch: 'main' },
        });
        expect(await snapshot(onboarding)).toEqual(before);
      } finally {
        await db.destroy();
        await sidecar.close();
      }
    });

    it.each(['symlink', 'replacement'])(
      'rejects an onboarding root substituted with a %s after startup',
      async (kind) => {
        const { bootstrap, onboarding, root } = await fixture();
        const sidecar = await openSidecar(bootstrap);
        try {
          await rename(onboarding, join(root, 'original-onboarding'));
          if (kind === 'symlink') {
            await symlink(join(root, 'original-onboarding'), onboarding);
          } else {
            await initializeRepository(onboarding);
          }
          expect(await sidecar.request('project:add', selection)).toMatchObject(
            {
              kind: 'error',
              payload: { __appError: true },
            },
          );
          expect(await sidecar.request('project:list', null)).toMatchObject({
            kind: 'response',
            payload: [expect.objectContaining({ id: 'dev-project' })],
          });
        } finally {
          await sidecar.close();
        }
      },
    );
  },
);
