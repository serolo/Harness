import * as child from 'node:child_process';
import fs from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import * as net from 'node:net';
import { clipboard, safeStorage, shell } from 'electron';
import { execa } from 'execa';
import { isDeepStrictEqual } from 'node:util';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'kysely';
import { describe, it, expect, onTestFinished, vi } from 'vitest';
import {
  integrationsRecord,
  offlineIntegrationsProfile,
} from '../../test/tauriOfflineIntegrations';
import { openDbAtPath } from '../db/openAtPath';
import { ClaudeCodeHarness } from '../harness/claude-code';
import { CodexHarness } from '../harness/codex';
import { JiraCliService } from '../integrations/jira';
import * as jira from '../integrations/jira/cli';
import { SecretStore } from '../integrations/secrets';
import { DevShellOfflineAgents } from './devShellOfflineAgents';
import { DevShellOfflineEnvironment } from './devShellOfflineEnvironment';
import {
  DevShellOfflineIntegrations,
  parseOfflineIntegrations,
  transitionOfflineIntegrations,
} from './devShellOfflineIntegrations';
import { openOrdinaryChat } from './devShellOrdinaryChat';
import { DevShellPtyRegistry, type DevShellNativePty } from './devShellPty';
import { DevShellSettings } from './devShellSettings';

// Block the live adapters at their entry points as well as at process and
// network boundaries. Check call counts too, so caught failures cannot hide.
const blocked = vi.hoisted(() => {
  const fail = () =>
    vi.fn(() => {
      throw Error('unexpected external effect');
    });
  return {
    cli: fail(),
    provider: fail(),
    pty: fail(),
    network: fail(),
    oauth: fail(),
    keys: fail(),
    clipboard: fail(),
    settings: fail(),
    file: fail(),
  };
});
vi.mock('../integrations/jira', () => ({ JiraCliService: blocked.provider }));
vi.mock('../integrations/jira/cli', () => ({
  jiraCliExecutable: blocked.cli,
  jiraCliStatus: blocked.provider,
  jiraCliLogout: blocked.provider,
  listJiraIssues: blocked.provider,
  getJiraIssue: blocked.provider,
  getJiraIssueDetails: blocked.provider,
  commentOnJiraIssue: blocked.provider,
  transitionJiraIssue: blocked.provider,
}));
vi.mock('execa', () => ({ execa: blocked.cli }));
vi.mock('node:child_process', () => ({
  spawn: blocked.cli,
  spawnSync: blocked.cli,
  exec: blocked.cli,
  execSync: blocked.cli,
  execFile: blocked.cli,
  execFileSync: blocked.cli,
  fork: blocked.cli,
}));
vi.mock('node:https', () => ({
  request: blocked.network,
  get: blocked.network,
}));
vi.mock('node:http', () => ({
  request: blocked.network,
  get: blocked.network,
}));
vi.mock('node:net', () => ({
  connect: blocked.network,
  createConnection: blocked.network,
}));
vi.mock('../integrations/secrets', () => ({ SecretStore: blocked.keys }));
vi.mock('../harness/claude-code', () => ({
  ClaudeCodeHarness: blocked.provider,
}));
vi.mock('../harness/codex', () => ({ CodexHarness: blocked.provider }));
vi.mock('electron', () => ({
  shell: { openExternal: blocked.oauth },
  safeStorage: { encryptString: blocked.keys, decryptString: blocked.keys },
  clipboard: { readText: blocked.clipboard, writeText: blocked.clipboard },
}));

// Never exercise an entry point unless it is the exact installed double.
function challenge(
  entry: unknown,
  observer: (typeof blocked)[keyof typeof blocked],
  installed: unknown = observer,
  args: unknown[] = [],
) {
  expect(entry).toBe(installed);
  if (typeof entry !== 'function' || !vi.isMockFunction(entry))
    throw Error('Missing isolation double');
  expect(observer).not.toHaveBeenCalled();
  expect(() => entry(...args)).toThrow('unexpected external effect');
  expect(observer).toHaveBeenCalledOnce();
  observer.mockClear();
}

const owner = 'main:1';
const read = { action: 'read' };
const initial = { version: 1, revision: 0, status: 0, pending: false };
const conflict = {
  code: 'conflict',
  message: 'Refresh the offline integration simulation.',
};
type Lease = { revision: number; token: string };
function request(action: string, { revision, token }: Lease, sample?: number) {
  return {
    action,
    revision,
    token,
    ...(sample === undefined ? {} : { sample }),
  };
}
async function launch() {
  const profile = await offlineIntegrationsProfile();
  const open = () => {
    const session = new DevShellOfflineIntegrations(
      profile.root,
      profile.digest,
    );
    onTestFinished(() => session.close());
    return session;
  };
  const session = open();
  const send = (payload: unknown, source = owner) =>
    session.request(source, payload);
  const connect = async (state: Lease) =>
    send(request('complete', await send(request('begin', state))));
  return { ...profile, open, session, send, connect };
}

describe('Integrations private grammar', () => {
  const lease = { revision: 1_000_000, token: 'a'.repeat(32) };
  it('bounds the largest request and reply and permits only a closed numeric sample', () => {
    const largest = request('sample', lease, 3);
    expect(parseOfflineIntegrations(largest)).toStrictEqual(largest);
    expect(Buffer.byteLength(JSON.stringify(largest))).toBe(92);
    for (const action of ['begin', 'complete', 'cancel', 'logout', 'refresh']) {
      const value = request(action, lease);
      expect(parseOfflineIntegrations(value)).toStrictEqual(value);
      expect(Buffer.byteLength(JSON.stringify(value))).toBeLessThan(92);
    }
    const reply = { version: 1, ...lease, status: 4, pending: false };
    expect(Buffer.byteLength(JSON.stringify(reply))).toBe(102);
  });

  it('ignores no extra field and never evaluates inherited fields, getters, proxies or serialization hooks', () => {
    const hook = vi.fn(() => {
      throw Error('private-canary');
    });
    const sample = request('sample', lease, 1);
    for (const value of [
      Object.create(sample),
      Object.assign(Object.create(null), sample),
      Object.assign(Object.create({ provider: 'hidden' }), sample),
      Object.defineProperty({ ...sample }, 'toJSON', { value: hook }),
      Object.assign({ ...sample }, { [Symbol.iterator]: hook }),
      new Proxy(sample, {
        ownKeys: hook,
        get: hook,
        getOwnPropertyDescriptor: hook,
      }),
      ...Object.keys(sample).map((key) =>
        Object.defineProperty({ ...sample }, key, {
          enumerable: true,
          get: hook,
        }),
      ),
    ])
      expect(parseOfflineIntegrations(value)).toBeUndefined();
    expect(hook).not.toHaveBeenCalled();
  });

  it('admits only legal transitions, including recovery from missing, unsupported and failed inspections', () => {
    for (const status of [0, 1, 2, 3, 4]) {
      const state = { revision: 9, status };
      const act = (action: string, pending = false, sample?: number) =>
        transitionOfflineIntegrations(
          state,
          pending,
          parseOfflineIntegrations(
            action === 'read'
              ? read
              : request(action, { ...lease, revision: 9 }, sample),
          )!,
        );
      const settled = { state, pending: false };
      const next = (status: number) => ({
        state: { revision: 10, status },
        pending: false,
      });
      expect(act('refresh')).toStrictEqual(settled);
      expect(act('begin')).toStrictEqual(
        status === 1 ? undefined : { state, pending: true },
      );
      expect(act('logout')).toStrictEqual(status === 4 ? next(0) : undefined);
      expect(act('cancel')).toBeUndefined();
      expect(act('complete')).toBeUndefined();
      for (const sample of [0, 1, 2, 3]) {
        expect(act('sample', false, sample)).toStrictEqual(
          status === 4 || status === sample ? undefined : next(sample),
        );
        expect(act('sample', true, sample)).toBeUndefined();
      }
      for (const action of ['refresh', 'begin', 'logout'])
        expect(act(action, true)).toBeUndefined();
      for (const action of ['cancel', 'read'])
        expect(act(action, true)).toStrictEqual(
          status === 1 ? undefined : settled,
        );
      expect(act('complete', true)).toStrictEqual(
        status === 1 ? undefined : next(4),
      );
    }
    for (const status of [-0, -1, 1.5, 5, NaN, Infinity]) {
      expect(
        transitionOfflineIntegrations({ revision: 1, status }, false, {
          action: 'read',
        }),
      ).toBeUndefined();
    }
  });
});

describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'private Integrations lifecycle',
  () => {
    it('rotates every lease, snapshots both directions and restores only committed state after renewal and logout', async () => {
      const { send, session, open, a, b, digest } = await launch();
      const tokens = new Set<string>();
      const step = async (
        payload: unknown,
        revision: number,
        status: number,
        pending = false,
      ) => {
        const result = send(payload);
        if (payload && typeof payload === 'object' && 'sample' in payload)
          payload.sample = 4;
        const reply = await result;
        expect(reply).toStrictEqual({
          version: 1,
          revision,
          status,
          pending,
          token: expect.stringMatching(/^[a-f0-9]{32}$/),
        });
        expect(tokens.has(reply.token)).toBe(false);
        tokens.add(reply.token);
        const lease = { revision, token: reply.token };
        reply.status = 1;
        reply.token = '';
        reply.pending = !pending;
        return lease;
      };
      let state = await step(read, 0, 0);
      state = await step(request('refresh', state), 0, 0);
      for (const [revision, sample] of [
        [1, 1],
        [2, 0],
        [3, 2],
        [4, 3],
      ]) {
        state = await step(request('sample', state, sample), revision, sample);
        state = await step(request('refresh', state), revision, sample);
      }
      state = await step(request('begin', state), 4, 3, true);
      state = await step(request('cancel', state), 4, 3);
      for (const revision of [5, 6]) {
        const status = revision === 5 ? 3 : 4;
        state = await step(request('begin', state), revision - 1, status, true);
        state = await step(request('complete', state), revision, 4);
        state = await step(request('refresh', state), revision, 4);
        state = await step(read, revision, 4);
        state = await step(request('begin', state), revision, 4, true);
        state = await step(request('cancel', state), revision, 4);
      }
      state = await step(request('logout', state), 7, 0);
      state = await step(request('refresh', state), 7, 0);
      await expect(send(request('logout', state))).rejects.toMatchObject(
        conflict,
      );
      session.close();
      expect(await open().request(owner, read)).toMatchObject({
        ...initial,
        revision: 7,
      });
      expect(await readFile(a, 'utf8')).toBe(
        integrationsRecord(digest, { revision: 7, status: 0 }),
      );
      expect(await readFile(b, 'utf8')).toBe(
        integrationsRecord(digest, { revision: 6, status: 4 }),
      );
    });

    it('rejects provider data, malformed values and direct connection without disclosing input or writing slots', async () => {
      const { send, a, b } = await launch();
      const state = await send(read);
      const valid = request('sample', state, 1);
      for (const invalid of [
        null,
        undefined,
        [],
        {},
        { ...read, owner },
        { ...read, provider: 'jira' },
        { ...read, projectId: 'dev-project' },
        { ...read, token: state.token },
        { action: 'begin' },
        request('sample', state),
        request('logout', state, 0),
        request('oauth', state),
        request('jira:cliStatus', state),
        { ...valid, site: 'https://invalid.example' },
        { ...valid, email: 'invalid@invalid.example' },
        { ...valid, credential: 'private-canary' },
        { ...valid, status: 4 },
        { ...valid, pending: true },
        ...[
          null,
          -0,
          -1,
          4,
          1.5,
          '1',
          NaN,
          Infinity,
          [1],
          { code: 1 },
          true,
          'x'.repeat(513),
        ].map((sample) => ({ ...valid, sample })),
        ...[null, -0, -1, 0.5, '0', 1_000_001, Number.MAX_SAFE_INTEGER + 1].map(
          (revision) => ({ ...valid, revision }),
        ),
        ...[
          'a'.repeat(31),
          '1'.repeat(33),
          'A'.repeat(32),
          'g'.repeat(32),
          1,
          null,
        ].map((token) => ({ ...valid, token })),
      ]) {
        await expect(send(invalid)).rejects.toMatchObject({
          code: 'invalid_input',
          message: 'Invalid offline integrations request.',
          details: undefined,
        });
      }
      for (const path of [a, b]) expect(await readFile(path, 'utf8')).toBe('');
    });

    it('refuses stale revisions, consumed tokens, concurrent mutations and duplicate completion', async () => {
      const { send } = await launch();
      const start = await send(read);
      const fresh = await send(request('refresh', start));
      await expect(send(request('begin', start))).rejects.toMatchObject(
        conflict,
      );
      await expect(
        send(request('begin', { ...fresh, revision: 1 })),
      ).rejects.toMatchObject(conflict);
      const [pending] = await Promise.all([
        send(request('begin', fresh)),
        expect(send(request('sample', fresh, 1))).rejects.toMatchObject(
          conflict,
        ),
      ]);
      const finish = request('complete', pending);
      await Promise.all([
        expect(send(finish)).resolves.toMatchObject({ revision: 1, status: 4 }),
        expect(send(finish)).rejects.toMatchObject(conflict),
      ]);
      await expect(send(request('cancel', pending))).rejects.toMatchObject(
        conflict,
      );
      await expect(
        send(request('sample', await send(read), 2)),
      ).rejects.toMatchObject(conflict);
      expect(await send(read)).toMatchObject({ revision: 1, status: 4 });
    });

    it.each(['cancel', 'read', 'retire', 'close'])(
      'supersedes a held renewal with %s and never replays the abandoned request',
      async (action) => {
        const { send, session, connect, open, b } = await launch();
        const pending = await send(
          request('begin', await connect(await send(read))),
        );
        const finish = request('complete', pending);
        const late = expect(send(finish)).rejects.toMatchObject(conflict);
        const connected = { revision: 1, status: 4, pending: false };
        if (action === 'cancel') {
          const cancel = request('cancel', pending);
          const result = send(cancel);
          await expect(send(cancel)).rejects.toMatchObject(conflict);
          expect(await result).toMatchObject(connected);
        }
        if (action === 'read')
          expect(await send(read)).toMatchObject(connected);
        if (action === 'retire') session.retire(owner);
        if (action === 'close') session.close();
        await late;
        await expect(send(finish)).rejects.toMatchObject(conflict);
        if (action === 'close' || action === 'retire')
          await expect(send(read)).rejects.toMatchObject(conflict);
        session.close();
        const restart = open();
        await expect(restart.request(owner, finish)).rejects.toMatchObject(
          conflict,
        );
        expect(await restart.request(owner, read)).toMatchObject(connected);
        expect(await readFile(b, 'utf8')).toBe('');
      },
    );

    it.each(['before', 'after'])(
      'ignores old feed retirement %s a replacement read finishes',
      async (timing) => {
        const { send, session } = await launch();
        const abandoned = await send(request('begin', await send(read)));
        const incoming = send(read, 'main:2');
        if (timing === 'before') session.retire(owner);
        const current = await incoming;
        if (timing === 'after') session.retire(owner);
        await expect(
          send(request('complete', abandoned)),
        ).rejects.toMatchObject(conflict);
        await expect(send(read)).rejects.toMatchObject(conflict);
        const pending = await send(request('begin', current), 'main:2');
        expect(
          await send(request('complete', pending), 'main:2'),
        ).toMatchObject({ revision: 1, status: 4 });
      },
    );

    it('forces readback after publication wins a retirement race or delivery fails', async () => {
      const { send, session, open } = await launch();
      const pending = await send(request('begin', await send(read)));
      const finish = request('complete', pending);
      await expect(
        session.request(owner, finish, () => session.retire(owner)),
      ).rejects.toMatchObject(conflict);
      await expect(send(finish, 'main:2')).rejects.toMatchObject(conflict);
      const connected = await send(read, 'main:2');
      expect(connected).toMatchObject({ revision: 1, status: 4 });
      const logout = request('logout', connected);
      await expect(
        session.request('main:2', logout, () => {
          throw Error('private-delivery-canary');
        }),
      ).rejects.toMatchObject(conflict);
      await expect(send(logout, 'main:2')).rejects.toMatchObject(conflict);
      session.close();
      expect(await open().request(owner, read)).toMatchObject({
        ...initial,
        revision: 2,
      });
    });

    it('expires held requests at four seconds and pending attempts at two minutes with no surviving timer', async () => {
      const { send, session } = await launch();
      vi.useFakeTimers({
        toFake: ['performance', 'setTimeout', 'clearTimeout'],
      });
      try {
        for (const [delay, held] of [
          [120000, false],
          [119999, true],
          [0, true],
        ] as const) {
          const pending = await send(request('begin', await send(read)));
          vi.advanceTimersByTime(delay);
          const finish = send(request('complete', pending));
          if (held) vi.advanceTimersByTime(delay === 0 ? 4000 : 1);
          await expect(finish).rejects.toMatchObject(conflict);
          expect(await send(read)).toMatchObject(initial);
        }
        await send(request('begin', await send(read)));
        session.close();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('isolates concurrent launches, foreign feeds and simultaneous Agents and Environment proposals', async () => {
      const [left, right] = await Promise.all([launch(), launch()]);
      const agents = new DevShellOfflineAgents(left.root, left.digest);
      const environment = new DevShellOfflineEnvironment(
        left.root,
        left.digest,
      );
      onTestFinished(() => {
        agents.close();
        environment.close();
      });
      for (const source of [
        'main',
        'main:0',
        'main:01',
        'foreign:1',
        'main:9007199254740992',
      ])
        await expect(left.send(read, source)).rejects.toMatchObject(conflict);
      const provider = 'codex';
      const agent = await agents.request(owner, { ...read, provider });
      const other = await agents.request(owner, {
        ...request('begin', agent),
        provider,
      });
      const draft = await environment.request(owner, {
        ...request('prepare', await environment.request(owner, read)),
        env: [[1, 1]],
      });
      const [one, two] = await Promise.all([
        left.send(request('begin', await left.send(read))),
        right.send(request('begin', await right.send(read))),
      ]);
      for (const foreign of [other, draft, two])
        await expect(
          left.send(request('complete', foreign)),
        ).rejects.toMatchObject(conflict);
      await expect(right.send(request('cancel', one))).rejects.toMatchObject(
        conflict,
      );
      await expect(
        left.send(request('complete', one), 'main:2'),
      ).rejects.toMatchObject(conflict);
      expect(await left.send(request('complete', one))).toMatchObject({
        revision: 1,
        status: 4,
      });
      expect(await right.send(request('cancel', two))).toMatchObject(initial);
      expect(
        await agents.request(owner, { ...request('cancel', other), provider }),
      ).toMatchObject({ revision: 0, authenticated: false });
      expect(
        await environment.request(owner, request('cancel', draft)),
      ).toMatchObject({ revision: 0, env: [], mcp: [] });
      for (const slot of [
        'agents-a',
        'agents-b',
        'environment-a',
        'environment-b',
      ])
        expect(
          await readFile(join(left.profile, '.tauri-' + slot), 'utf8'),
        ).toBe('');
    });

    it('reads and refreshes an exhausted revision but never begins or publishes again', async () => {
      const { send, a, b, digest } = await launch();
      await writeFile(
        a,
        integrationsRecord(digest, { revision: 999999, status: 4 }),
      );
      await writeFile(
        b,
        integrationsRecord(digest, { revision: 1000000, status: 4 }),
      );
      const result = await send(request('refresh', await send(read)));
      expect(Buffer.byteLength(JSON.stringify(result))).toBe(102);
      for (const action of ['begin', 'logout'])
        await expect(
          send(request(action, await send(read))),
        ).rejects.toMatchObject(conflict);
      expect(await send(read)).toMatchObject({ revision: 1000000, status: 4 });
    });
  },
);

it.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'leaves real settings and provenance, SQLite, associations, caches and terminal environment unchanged',
  async () => {
    const { profile, root, marker, a, b, send, connect } = await launch();
    const cache = join(profile, 'account-cache-canary');
    await writeFile(cache, 'unchanged', { mode: 0o600, flag: 'wx' });
    for (const suffix of ['user-a', 'user-b', 'local-a', 'local-b'])
      await writeFile(join(profile, '.tauri-settings-' + suffix), '', {
        mode: 0o600,
        flag: 'wx',
      });
    const database = openDbAtPath(join(profile, 'app.db'));
    onTestFinished(() => database.destroy());
    const projectId = 'dev-project';
    const workspaceId = 'dev-workspace';
    await sql`INSERT INTO projects (id,name,origin_url,default_branch,repo_path,created_at,directory_name)
      VALUES (${projectId},'Development','','main',${join(root, 'repository')},100,'dev')`.execute(
      database,
    );
    await sql`INSERT INTO workspaces (id,project_id,name,branch,base_branch,worktree_path,status,source_kind,source_ref,harness,created_at,is_pinned,jira_site,jira_issue_key,jira_issue_title,jira_issue_status,jira_attached_at,jira_refreshed_at)
      VALUES (${workspaceId},${projectId},'Development','feature','main',${join(root, 'development')},'idle','branch','feature','codex',200,1,'inert','TEST-1','canary','sample',1,1)`.execute(
      database,
    );
    const emitChanged = vi.fn();
    const settings = await DevShellSettings.open({
      database,
      runtimeProfileRoot: profile,
      emitChanged,
    });
    onTestFinished(() => settings.close());
    await settings.invoke(
      'settings:set',
      { layer: 'user', keyPath: 'appearance.theme', value: 'light' },
      'main',
    );
    await settings.invoke(
      'settings:setProject',
      { projectId, keyPath: 'delegation.bulkReader.minLines', value: 550 },
      'main',
    );
    expect(emitChanged).toHaveBeenCalledTimes(2);
    emitChanged.mockClear();
    const snapshot = async () => ({
      effective: await settings.invoke('settings:getEffective', null, 'main'),
      provenance: await settings.invoke('settings:getProvenance', null, 'main'),
      project: await settings.invoke(
        'settings:getProject',
        { projectId },
        'main',
      ),
      workspaces: await database.selectFrom('workspaces').selectAll().execute(),
      files: await Promise.all(
        (await readdir(profile))
          .sort()
          .filter(
            (name) =>
              ![a, b].includes(join(profile, name)) && name !== 'app.db-shm',
          )
          .map(async (name) => [name, await readFile(join(profile, name))]),
      ),
    });
    const terminal = () => {
      // Capture actual registry options and stop at the native spawn boundary.
      const spawn = vi.fn<DevShellNativePty['spawn']>(() => {
        throw Error('captured');
      });
      const registry = new DevShellPtyRegistry(
        new Map([[workspaceId, join(root, 'development')]]),
        { spawn },
      );
      expect(() =>
        registry.open(
          'main',
          { workspaceId },
          {
            started: vi.fn(),
            data: vi.fn(),
            end: vi.fn(),
            error: vi.fn(),
          },
        ),
      ).toThrow('captured');
      expect(spawn).toHaveBeenCalledOnce();
      return structuredClone(spawn.mock.calls[0]);
    };
    const before = await snapshot();
    const options = terminal();
    expect(options[2].env).toStrictEqual({
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      LANG: 'en_US.UTF-8',
      LC_ALL: 'en_US.UTF-8',
      TERM: 'xterm-256color',
    });
    const env = { ...process.env };
    try {
      vi.stubGlobal('fetch', blocked.network);
      const ptyOpen = vi
        .spyOn(DevShellPtyRegistry.prototype, 'open')
        .mockImplementation(blocked.pty);
      const settingsInvoke = vi
        .spyOn(DevShellSettings.prototype, 'invoke')
        .mockImplementation(blocked.settings);
      const open = fs.openSync;
      const permitted = new Set([
        root,
        join(root, 'control'),
        profile,
        marker,
        a,
        b,
      ]);
      const fileOpen = vi
        .spyOn(fs, 'openSync')
        .mockImplementation((path, flags, mode) => {
          if (!permitted.has(String(path))) blocked.file();
          return open(path, flags, mode);
        });
      for (const entry of [
        JiraCliService,
        jira.jiraCliStatus,
        jira.jiraCliLogout,
        jira.listJiraIssues,
        jira.getJiraIssue,
        jira.getJiraIssueDetails,
        jira.commentOnJiraIssue,
        jira.transitionJiraIssue,
        ClaudeCodeHarness,
        CodexHarness,
      ])
        challenge(entry, blocked.provider);
      for (const entry of [
        jira.jiraCliExecutable,
        execa,
        child.spawn,
        child.spawnSync,
        child.exec,
        child.execSync,
        child.execFile,
        child.execFileSync,
        child.fork,
      ])
        challenge(entry, blocked.cli);
      for (const entry of [
        globalThis.fetch,
        http.get,
        http.request,
        https.get,
        https.request,
        net.connect,
        net.createConnection,
      ])
        challenge(entry, blocked.network);
      challenge(shell.openExternal, blocked.oauth);
      for (const entry of [
        SecretStore,
        safeStorage.encryptString,
        safeStorage.decryptString,
      ])
        challenge(entry, blocked.keys);
      for (const entry of [clipboard.readText, clipboard.writeText])
        challenge(entry, blocked.clipboard);
      challenge(DevShellPtyRegistry.prototype.open, blocked.pty, ptyOpen);
      challenge(settings.invoke, blocked.settings, settingsInvoke);
      challenge(fs.openSync, blocked.file, fileOpen, [cache, 'r']);
      let state = await send(read);
      for (const sample of [1, 0, 2, 3])
        state = await send(request('sample', state, sample));
      state = await connect(state);
      state = await send(request('refresh', state));
      const pending = await send(request('begin', state));
      state = await send(request('cancel', pending));
      state = await connect(state);
      state = await send(request('logout', state));
      expect(await send(request('refresh', state))).toMatchObject({
        revision: 7,
        status: 0,
      });
      for (const observer of Object.values(blocked))
        expect(observer).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
    expect(emitChanged).not.toHaveBeenCalled();
    expect(isDeepStrictEqual({ ...process.env }, env)).toBe(true);
    expect(terminal()).toStrictEqual(options);
    expect(isDeepStrictEqual(await snapshot(), before)).toBe(true);

    // Launch chat only after comparing the database. The ordinary synthetic
    // stream creates its own tab and turns even with no provider enabled.
    await connect(await send(read));
    const chat = await openOrdinaryChat(
      database,
      {
        withFixtureWorkspace<T>(
          id: string,
          run: (path: string, verify: () => Promise<void>) => Promise<T>,
        ) {
          expect(id).toBe(workspaceId);
          return run(join(root, 'development'), async () => {});
        },
      },
      vi.fn(),
      1,
    );
    const tabs = await chat.read(workspaceId, true);
    if (!Array.isArray(tabs)) throw Error('Missing chat');
    await chat.read(workspaceId, false);
    const frames = vi.fn();
    vi.useFakeTimers();
    try {
      const done = chat.start(
        'main',
        '00000000-0000-4000-8000-000000000001',
        {
          workspaceId,
          contextId: tabs[0].id,
          prompt: 'inert',
          sessionId: null,
          attachments: [],
        },
        new AbortController().signal,
        frames,
      );
      await vi.advanceTimersByTimeAsync(10000);
      await done;
    } finally {
      vi.useRealTimers();
    }
    expect(frames.mock.calls.map(([frame]) => frame)).toStrictEqual([
      {
        kind: 'started',
        mode: 'default',
        sessionId: '',
        turnId: expect.any(String),
      },
      ...['Development ', 'offline ', 'reply ', 'ready.'].map((delta) => ({
        kind: 'event',
        event: { kind: 'text', delta },
      })),
      { kind: 'event', event: { kind: 'turn_end' } },
    ]);
    for (const observer of Object.values(blocked))
      expect(observer).not.toHaveBeenCalled();
  },
);
