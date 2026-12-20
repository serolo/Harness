import type { spawn, SpawnOptions } from 'node:child_process';
import {
  appendFile,
  link,
  mkdir,
  mkdtemp,
  realpath,
  readdir,
  readFile,
  rename,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDbAtPath } from '../db/openAtPath';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { TurnsRepo } from '../db/repos/turns';
import { removeTestDirectory } from '../test-utils';
import {
  DevShellFrameDecoder,
  encodeDevShellFrame,
  runDevShellSidecar,
  type DevShellFrame,
  type SyntheticDevShellBootstrap,
} from './devShellSidecar';

// Run the real launcher seeder against the Electron ABI used by this suite.
vi.mock('node:child_process', async (load) => {
  const actual = await load<{ spawn: typeof spawn }>();
  return {
    ...actual,
    spawn: (file: string, args: string[], options: SpawnOptions) =>
      file === 'fixture-electron-node'
        ? actual.spawn(process.execPath, args, {
            ...options,
            env: { ...options.env, ELECTRON_RUN_AS_NODE: '1' },
          })
        : actual.spawn(file, args, options),
  };
});

const key = Buffer.alloc(32, 9);
const selected = { localPath: 'synthetic://dev-shell/project-registration' };
const failed = { kind: 'error', payload: { __appError: true } };
const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

async function fixture() {
  const temp = await mkdtemp(join(tmpdir(), 'harness-tauri-dev-shell-'));
  cleanup.push(() => removeTestDirectory(temp));
  const root = await realpath(temp);
  const { createSyntheticFixture } = await vi.importActual<{
    createSyntheticFixture(options: Record<string, unknown>): Promise<{
      repositoryRoot: string;
      worktreeRoot: string;
      controlRoot: string;
      sourceProfileRoot: string;
      runtimeProfileRoot: string;
      managedWorktreeRoot: string;
      lifecycleJournalRoot: string;
      registrationRoot?: string;
      registrationDigest?: string;
    }>;
  }>('../../../scripts/tauri-dev-shell.mjs');
  const seed = await createSyntheticFixture({
    ordinaryReview: true,
    sessionRoot: root,
    stagePlan: {
      externalBinaryTarget: 'fixture-electron-node',
      resourceTarget: process.cwd(),
    },
  });
  const checkout = join(seed.controlRoot, 'onboarding-repository');
  expect(seed.registrationRoot).toBe(checkout);
  expect(seed.registrationDigest).toMatch(/^[a-f0-9]{64}$/);
  const { prepareWorkspaceReview } = await vi.importActual<{
    prepareWorkspaceReview(root: string): Promise<string>;
  }>('../../../scripts/tauri-dev-shell-workspace-review.mjs');
  const bootstrap: SyntheticDevShellBootstrap & {
    ordinaryRegistration?: string;
  } = {
    version: 1,
    profileMode: 'synthetic',
    generation: 1,
    keyBase64: key.toString('base64'),
    sourceProfileRoot: seed.sourceProfileRoot,
    destinationParent: seed.controlRoot,
    runtimeProfileRoot: seed.runtimeProfileRoot,
    repositoryRoot: seed.repositoryRoot,
    managedWorktreeRoot: seed.managedWorktreeRoot,
    lifecycleJournalRoot: seed.lifecycleJournalRoot,
    projectId: 'dev-project',
    initialWorkspaceId: 'dev-workspace',
    gitExecutable: '/usr/bin/git',
    workspaceRoots: [{ id: 'dev-workspace', path: seed.worktreeRoot }],
    githubFixture: null,
    workspaceReview: await prepareWorkspaceReview(root),
    ordinaryRegistration: seed.registrationDigest,
  };
  return {
    checkout,
    bootstrap,
    dbPath: join(seed.runtimeProfileRoot, 'app.db'),
  };
}

async function connect(bootstrap: SyntheticDevShellBootstrap) {
  const input = new PassThrough(),
    output = new PassThrough();
  const decoder = new DevShellFrameDecoder(key, bootstrap.generation);
  const frames: DevShellFrame[] = [];
  output.on('data', (bytes: Buffer) => frames.push(...decoder.push(bytes)));
  const running = runDevShellSidecar(input, output);
  const close = async () => {
    if (input.writableEnded) return;
    input.end();
    await running;
  };
  const body = Buffer.from(JSON.stringify(bootstrap));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(body.length);
  const ready = new Promise<void>((resolve) =>
    output.once('data', () => resolve()),
  );
  input.write(Buffer.concat([prefix, body]));
  try {
    await Promise.race([ready, running]);
  } catch (error) {
    input.end();
    throw error;
  }
  cleanup.push(close);
  expect(frames[0]?.kind).toBe('ready');
  let sequence = 0;
  const send = (kind: 'request' | 'workspace_retire', payload: unknown) => {
    sequence++;
    const requestId =
      kind === 'workspace_retire' ? 'workspace-retire' : 'offline-' + sequence;
    input.write(
      encodeDevShellFrame(
        {
          version: 1,
          generation: bootstrap.generation,
          sequence,
          requestId,
          kind,
          payload,
        },
        key,
      ),
    );
    return requestId;
  };
  async function request(route: string, request: unknown, owner = 'main:1') {
    const id = send('request', { owner, route, request });
    return vi.waitFor(
      () => {
        const reply = frames.find((f) => f.requestId === id);
        if (!reply) throw Error('no response');
        expect(JSON.stringify(reply)).not.toContain(
          bootstrap.destinationParent,
        );
        return reply;
      },
      { interval: 5 },
    );
  }
  return {
    close,
    request,
    retire: (owner: string) => send('workspace_retire', { owner }),
    events: () =>
      frames.filter((f) => f.kind === 'event').map((f) => f.payload),
  };
}

describe.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64')(
  'ordinary offline registration through the authenticated sidecar',
  () => {
    it('keeps one active identity across concurrent adds and restart, then isolates both Settings layers after re-registration', async () => {
      const { bootstrap, dbPath, checkout } = await fixture();
      const source = join(bootstrap.sourceProfileRoot, 'app.db');
      const before = await readFile(source);
      const first = await connect(bootstrap);
      const [a, b] = await Promise.all([
        first.request('project:add', selected),
        first.request('project:add', selected),
      ]);
      expect(a).toMatchObject({
        kind: 'response',
        payload: {
          id: expect.any(String),
          name: 'Onboarding Repository',
          repoPath: selected.localPath,
          defaultBranch: 'main',
          originUrl: '',
        },
      });
      expect(b).toMatchObject({ kind: 'response', payload: a.payload });
      const projectId = (a.payload as { id: string }).id;
      expect(first.events()).toEqual([
        { event: 'settings:changed', payload: {} },
      ]);
      expect(
        await first.request('workspace:list', { projectId }),
      ).toMatchObject({ kind: 'response', payload: [] });
      expect(
        await first.request('settings:setProject', {
          projectId,
          keyPath: 'scripts.run_mode',
          value: 'concurrent',
        }),
      ).toMatchObject({ kind: 'response' });
      expect(
        await first.request('settings:setProjectLayer', {
          projectId,
          layer: 'project-local',
          keyPath: 'delegation.bulkReader.minLines',
          value: 800,
        }),
      ).toMatchObject({ kind: 'response' });
      await first.close();
      const second = await connect({ ...bootstrap, generation: 2 });
      expect(await second.request('project:list', null)).toMatchObject({
        kind: 'response',
        payload: [a.payload, { id: 'dev-project' }],
      });
      expect(
        await second.request('settings:getProject', { projectId }),
      ).toMatchObject({
        kind: 'response',
        payload: {
          settings: {
            scripts: { run_mode: 'concurrent' },
            delegation: { bulkReader: { minLines: 800 } },
          },
        },
      });
      expect(
        await second.request('project:remove', { projectId }),
      ).toMatchObject({ kind: 'response', payload: null });
      const fresh = await second.request('project:add', selected);
      expect(fresh.kind).toBe('response');
      const nextId = (fresh.payload as { id: string }).id;
      expect(nextId).not.toBe(projectId);
      expect(
        await second.request('settings:getProject', { projectId: nextId }),
      ).toMatchObject({
        kind: 'response',
        payload: {
          settings: {
            scripts: { run_mode: 'single' },
            delegation: { bulkReader: { minLines: 350 } },
          },
        },
      });
      expect(
        await second.request('settings:getProject', { projectId }),
      ).toMatchObject(failed);
      expect(
        await second.request('project:remove', { projectId }),
      ).toMatchObject(failed);
      expect(second.events()).toHaveLength(2);
      await second.close();
      const db = openDbAtPath(dbPath);
      cleanup.push(() => db.destroy());
      const rows = await db
        .selectFrom('projects')
        .selectAll()
        .where('repo_path', '=', checkout)
        .orderBy('created_at', 'asc')
        .orderBy('id', 'asc')
        .execute();
      expect(rows).toMatchObject([
        { id: projectId, archived_at: expect.any(Number) },
        { id: nextId, archived_at: null },
      ]);
      expect(rows[0].directory_name).not.toBe(rows[1].directory_name);
      expect(await readFile(source)).toEqual(before);
    });
    it('requires archiving live workspaces and never deletes their chat or checkout on removal', async () => {
      const { checkout, bootstrap, dbPath } = await fixture();
      const file = join(checkout, 'README.md');
      const before = await readFile(file);
      const session = await connect(bootstrap);
      const added = await session.request('project:add', selected);
      expect(added.kind).toBe('response');
      const projectId = (added.payload as { id: string }).id;
      const db = openDbAtPath(dbPath);
      cleanup.push(() => db.destroy());
      const workspaces = new WorkspacesRepo(db);
      const turns = new TurnsRepo(db);
      const live = await workspaces.create({
        projectId,
        name: 'synthetic',
        branch: 'main',
        baseBranch: 'main',
        harness: 'codex',
        status: 'idle',
      });
      const turn = await turns.create({
        workspaceId: live.id,
        idx: 1,
        status: 'completed',
      });
      expect(
        await session.request('project:remove', { projectId }),
      ).toMatchObject({ kind: 'error', payload: { code: 'conflict' } });
      expect(session.events()).toHaveLength(1);
      const archived = await workspaces.update(live.id, {
        status: 'archived',
        archivedAt: 100,
      });
      expect(archived).not.toBeNull();
      expect(
        await session.request('project:remove', { projectId }),
      ).toMatchObject({ kind: 'response', payload: null });
      expect(await session.request('project:list', null)).toMatchObject({
        kind: 'response',
        payload: [{ id: 'dev-project' }],
      });
      expect(await workspaces.getById(live.id)).toEqual(archived);
      expect(await turns.listByWorkspace(live.id)).toEqual([turn]);
      expect(await readFile(file)).toEqual(before);
      expect(session.events()).toHaveLength(2);
    });
    it('requires the seed root on first launch and on restart with a live seed', async () => {
      const { bootstrap } = await fixture();
      const absent = { ...bootstrap, workspaceRoots: [] };
      await expect(connect(absent)).rejects.toMatchObject({
        name: 'DevShellProtocolError',
      });
      const first = await connect(bootstrap);
      await first.close();
      await expect(connect({ ...absent, generation: 2 })).rejects.toMatchObject(
        {
          name: 'DevShellProtocolError',
        },
      );
    });
    it('rejects an omitted seed root after an archive retains the worktree', async () => {
      const { bootstrap } = await fixture();
      const first = await connect(bootstrap);
      expect(
        await first.request(
          'settings:set',
          {
            layer: 'user',
            keyPath: 'git.deleteWorktreeOnArchive',
            value: false,
          },
          'main',
        ),
      ).toMatchObject({ kind: 'response' });
      const id = bootstrap.initialWorkspaceId;
      for (const route of ['workspace:archivePreview', 'workspace:archive']) {
        expect(await first.request(route, { id })).toMatchObject({
          kind: 'response',
        });
      }
      await first.close();
      expect(
        await readFile(join(bootstrap.workspaceRoots[0].path, 'README.md')),
      ).not.toHaveLength(0);
      await expect(
        connect({ ...bootstrap, generation: 2, workspaceRoots: [] }),
      ).rejects.toMatchObject({ name: 'DevShellProtocolError' });
    });
    it('allows a missing seed root only on restart after archiving without retention', async () => {
      const { bootstrap } = await fixture();
      const first = await connect(bootstrap);
      const added = await first.request('project:add', selected);
      expect(added.kind).toBe('response');
      const id = bootstrap.initialWorkspaceId;
      for (const route of ['workspace:archivePreview', 'workspace:archive']) {
        expect(await first.request(route, { id })).toMatchObject({
          kind: 'response',
        });
      }
      await first.close();
      await expect(
        readFile(join(bootstrap.workspaceRoots[0].path, 'README.md')),
      ).rejects.toMatchObject({ code: 'ENOENT' });
      const restarted = await connect({
        ...bootstrap,
        generation: 2,
        workspaceRoots: [],
      });
      expect(await restarted.request('project:list', null)).toMatchObject({
        kind: 'response',
        payload: expect.arrayContaining([added.payload]),
      });
    });
    it('rejects a replaced control ancestor even with the original checkout and marker', async () => {
      const { bootstrap, dbPath } = await fixture();
      const session = await connect(bootstrap);
      const control = bootstrap.destinationParent;
      const prior = control + '-saved';
      await rename(control, prior);
      await mkdir(control, { mode: 0o700 });
      for (const name of await readdir(prior)) {
        await rename(join(prior, name), join(control, name));
      }
      expect(await session.request('project:add', selected)).toMatchObject(
        failed,
      );
      expect(session.events()).toEqual([]);
      await session.close();
      const db = openDbAtPath(dbPath);
      cleanup.push(() => db.destroy());
      expect(await db.selectFrom('projects').select('id').execute()).toEqual([
        { id: 'dev-project' },
      ]);
    });
    it.each(['symlink', 'hard link', 'replacement', 'edit', 'config', 'ref'])(
      'rejects %s substitution between picker and commit even when the checkout still looks valid',
      async (kind) => {
        const { checkout, bootstrap, dbPath } = await fixture();
        const session = await connect(bootstrap);
        const file = join(checkout, 'README.md');
        const prior = join(bootstrap.destinationParent, 'prior');
        if (kind === 'symlink') {
          await rename(checkout, prior);
          await symlink(prior, checkout);
        } else if (kind === 'hard link') await link(file, prior);
        else if (kind === 'replacement') {
          await rename(file, prior);
          await writeFile(file, await readFile(prior), {
            mode: 0o600,
            flag: 'wx',
          });
        } else if (kind === 'edit') await appendFile(file, 'changed');
        else if (kind === 'config')
          await appendFile(join(checkout, '.git', 'config'), '\n');
        else
          await writeFile(
            join(checkout, '.git', 'refs', 'heads', 'main'),
            'a'.repeat(40) + '\n',
          );
        expect(await session.request('project:add', selected)).toMatchObject(
          failed,
        );
        expect(session.events()).toEqual([]);
        await session.close();
        const db = openDbAtPath(dbPath);
        cleanup.push(() => db.destroy());
        expect(await db.selectFrom('projects').select('id').execute()).toEqual([
          { id: 'dev-project' },
        ]);
      },
    );
    it('rejects a stale picker handoff from the retired feed and denies forged paths without membership changes', async () => {
      const { bootstrap, checkout } = await fixture();
      const session = await connect(bootstrap);
      await session.request('project:list', null);
      session.retire('main:1');
      expect(
        await session.request('project:list', null, 'main:2'),
      ).toMatchObject({ kind: 'response', payload: [{ id: 'dev-project' }] });
      expect(
        await session.request('project:add', selected, 'main:1'),
      ).toMatchObject(failed);
      for (const bad of [
        { localPath: checkout },
        { ...selected, extra: true },
        { localPath: '../repository' },
      ]) {
        expect(
          await session.request('project:add', bad, 'main:2'),
        ).toMatchObject(failed);
      }
      expect(
        await session.request(
          'project:remove',
          { projectId: 'dev-project' },
          'main:2',
        ),
      ).toMatchObject(failed);
      expect(
        await session.request('project:list', null, 'main:2'),
      ).toMatchObject({ kind: 'response', payload: [{ id: 'dev-project' }] });
      expect(session.events()).toEqual([]);
    });
  },
);
