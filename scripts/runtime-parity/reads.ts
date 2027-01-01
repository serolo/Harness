// Test-only Node reference. Keep the private fixture and all launch paths local.
import { DevShellOfflineEnvironment } from '../../src/main/tauri/devShellOfflineEnvironment';
import { DevShellOfflineIntegrations } from '../../src/main/tauri/devShellOfflineIntegrations';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DevShellAnalytics } from '../../src/main/tauri/devShellAnalytics';
import { DevShellOfflineGithub } from '../../src/main/tauri/devShellOfflineGithub';
import { DevShellOfflineAgents } from '../../src/main/tauri/devShellOfflineAgents';
import { sql } from 'kysely';
import {
  readFile,
  lstat,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import { openDbAtPath } from '../../src/main/db/openAtPath';
import { ProjectsRepo } from '../../src/main/db/repos/projects';
import { WorkspacesRepo } from '../../src/main/db/repos/workspaces';
import { createReadModelRoutes } from '../../src/main/ipc/readModelRoutes';
import { insertDevelopment } from '../../src/main/tauri/devShellOrdinaryChatSeed';
import { DevShellSettings } from '../../src/main/tauri/devShellSettings';
import {
  projectDevShellProject,
  projectDevShellWorkspace,
} from '../../src/main/tauri/devShellWorkspace';

const root = await realpath(await mkdtemp(join(tmpdir(), 'harness-reads-')));
const runtimeProfileRoot = join(root, 'runtime-profile');
const events: unknown[] = [];
const observations: unknown[] = [];
async function observe(
  channel: string,
  arg: unknown,
  run: () => Promise<unknown>,
) {
  try {
    const value = await run();
    observations.push({ channel, arg, value, events: events.splice(0) });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    assert.equal(events.length, 0);
    observations.push({ channel, arg, error: error.code });
  }
}

// Use the launcher's pinning algorithm to match src/test/tauriOfflineAgents.ts.
async function offline() {
  const control = join(root, 'control');
  const marker = join(control, 'workspace-review.json');
  await mkdir(control, { mode: 0o700 });
  for (const slot of [
    marker,
    ...['environment', 'integrations'].flatMap((name) =>
      ['a', 'b'].map((slot) =>
        join(runtimeProfileRoot, `.tauri-${name}-${slot}`),
      ),
    ),
    join(runtimeProfileRoot, '.tauri-agents-a'),
    join(runtimeProfileRoot, '.tauri-agents-b'),
  ])
    await writeFile(slot, '', { mode: 0o600, flag: 'wx' });
  const launcher = '../tauri-dev-shell-workspace-review.mjs';
  const { offlineAgentPins, offlineIntegrationsPins, offlineEnvironmentPins } =
    await import(launcher);
  const { dev, ino } = await lstat(marker);
  const manifest = [];
  for (const relative of ['', 'control']) {
    const info = await lstat(join(root, relative));
    manifest.push([relative, [info.dev, info.ino, info.mode], null]);
  }
  const raw = JSON.stringify({
    dev,
    ino,
    manifest,
    index: '',
    patch: '',
    offlineAgents: offlineAgentPins(root),
    offlineEnvironment: offlineEnvironmentPins(root),
    offlineIntegrations: offlineIntegrationsPins(root),
  });
  await writeFile(marker, raw);
  const digest = createHash('sha256').update(raw).digest('hex');
  for (const [channel, panel, actions] of [
    [
      '__harness:offlineEnvironment',
      new DevShellOfflineEnvironment(root, digest),
      [{ action: 'prepare', env: [[1, 2]] }, { action: 'commit' }],
    ],
    [
      '__harness:offlineIntegrations',
      new DevShellOfflineIntegrations(root, digest),
      [{ action: 'begin' }, { action: 'complete' }],
    ],
  ] as const) {
    try {
      let lease: { token: string; revision: number } | undefined;
      for (const action of [
        { action: 'read' },
        ...actions,
        { action: 'read' },
      ]) {
        const auth = action.action === 'read' ? undefined : lease;
        await observe(
          channel,
          {
            ...action,
            ...(auth ? { token: 'current', revision: auth.revision } : {}),
          },
          async () => {
            const { token, ...value } = await panel.request('main:1', {
              ...action,
              ...auth,
            });
            assert.match(token, /^[a-f0-9]{32}$/);
            assert.notEqual(token, lease?.token);
            lease = { token, revision: value.revision };
            return value;
          },
        );
      }
    } finally {
      await panel.close();
    }
  }
  const service = new DevShellOfflineAgents(
    root,
    createHash('sha256').update(raw).digest('hex'),
  );
  try {
    for (const arg of [
      { action: 'read', provider: 'codex' },
      { action: 'read', provider: 'unknown' },
      {
        action: 'begin',
        provider: 'codex',
        revision: 1,
        token: '0'.repeat(32),
      },
    ]) {
      await observe('__harness:offlineAgents', arg, async () => {
        const { token, ...value } = await service.request('main:1', arg);
        assert.match(token, /^[a-f0-9]{32}$/);
        return value;
      });
    }
  } finally {
    await service.close();
  }
}

async function dashboard() {
  const analytics = new DevShellAnalytics({
    withVerifiedWorkspace: (use) => use(),
  });
  const day = 86_400_000;
  const epoch = Date.UTC(2026, 0, 1);
  const all = { scope: { kind: 'all' }, comparison: 'previous_period' };
  const workspace = {
    scope: { kind: 'workspace', workspaceId: 'dev-workspace' },
    comparison: 'none',
  };
  try {
    for (const scope of [all, workspace]) {
      // History in previous period, history in range, empty interval excluding epoch.
      for (const [ticket, startAt, endAt] of [
        [1, epoch - 89 * day, epoch + day],
        [2, epoch - 90 * day, epoch + 1],
        [3, epoch - 1, epoch],
      ]) {
        const arg = { ...scope, startAt, endAt };
        const request = { feed: 1, ticket, epoch, arg };
        await observe('observability:dashboard', request, () =>
          analytics.request(request),
        );
      }
    }
    const arg = { ...all, startAt: epoch, endAt: epoch + 1 };
    const next = { feed: 2, ticket: 4, epoch, arg };
    for (const request of [
      next,
      next,
      { ...next, feed: 1, ticket: 5 },
      { ...next, epoch: epoch + 1, ticket: 5 },
      { ...next, arg: { ...arg, endAt: epoch } },
      { ...next, arg: { ...arg, extra: true } },
    ]) {
      await observe('observability:dashboard', request, () =>
        analytics.request(request),
      );
    }
  } finally {
    await analytics.close();
  }
}

async function capture() {
  await mkdir(runtimeProfileRoot, { mode: 0o700 });
  for (const slot of ['user-a', 'user-b', 'local-a', 'local-b'])
    await writeFile(join(runtimeProfileRoot, '.tauri-settings-' + slot), '', {
      mode: 0o600,
      flag: 'wx',
    });
  const database = openDbAtPath(join(runtimeProfileRoot, 'app.db'));
  try {
    await database
      .transaction()
      .execute((tx) =>
        insertDevelopment(
          tx,
          '/synthetic/repository',
          '/synthetic/development',
          'idle',
        ),
      );
    await sql
      .raw(await readFile(new URL('./reads.sql', import.meta.url), 'utf8'))
      .execute(database);
    const routes = createReadModelRoutes({
      ping: () => 'ok',
      projects: new ProjectsRepo(database),
      workspaces: new WorkspacesRepo(database),
      project: projectDevShellProject,
      workspace: projectDevShellWorkspace,
    });
    const project = { projectId: 'dev-project' };
    const workspace = { id: 'dev-workspace' };
    for (const [channel, arg] of [
      ['app:ping', undefined],
      ['project:list', undefined],
      ['workspace:list', project],
      ['workspace:list', { ...project, includeArchived: true }],
      ['workspace:list', { projectId: 'missing' }],
      ['workspace:get', workspace],
      ['workspace:get', { id: 'missing' }],
      ['workspace:get', { id: '😀'.repeat(64) }],
      ['workspace:get', { id: '😀'.repeat(65) }],
      ['workspace:get', { id: ' dev-workspace' }],
      ['workspace:get', { ...workspace, extra: true }],
      ['workspace:list', { ...project, includeArchived: null }],
    ] as const)
      await observe(channel, arg, () => routes[channel](arg));
    const github = new DevShellOfflineGithub({
      withVerifiedWorkspace: (use) => use(),
    });
    try {
      for (const [channel, arg] of [
        ['github:listPrs', project],
        ['github:listIssues', project],
        ['github:getWorkspacePr', { workspaceId: workspace.id }],
      ] as const) {
        const request = { arg, ticket: 1, feed: 1 };
        await observe(channel, request, () => github.request(channel, request));
      }
    } finally {
      await github.close();
    }
    const settings = await DevShellSettings.open({
      runtimeProfileRoot,
      database,
      emitChanged: () => {
        events.push({ channel: 'settings:changed', payload: {} });
      },
    });
    try {
      const user = {
        layer: 'user',
        keyPath: 'appearance.theme',
        value: 'light',
      };
      for (const [channel, arg] of [
        ['settings:getEffective', null],
        ['settings:getProvenance', null],
        ['settings:getIssues', null],
        ['settings:getProject', project],
        ['settings:set', user],
        ['settings:set', user],
        ['settings:set', { ...user, value: 'unknown' }],
        [
          'settings:setProject',
          { ...project, keyPath: 'delegation.bulkReader.minLines', value: 550 },
        ],
        [
          'settings:setProjectLayer',
          {
            ...project,
            keyPath: 'delegation.bulkReader.minLines',
            layer: 'project-local',
            value: 850,
          },
        ],
        ['settings:getProject', project],
        ['settings:getProject', { projectId: 'other-project' }],
        ['settings:getEffective', null],
      ] as const)
        await observe(channel, arg, () =>
          settings.invoke(channel, arg, 'main'),
        );
    } finally {
      await settings.close();
    }
  } finally {
    await database.destroy();
  }
}
try {
  await capture();
  await offline();
  await dashboard();
  const result = JSON.stringify(observations);
  assert(!result.includes(root) && !result.includes('/synthetic/'));
  process.stdout.write(result);
} finally {
  await rm(root, { recursive: true, force: true });
}
