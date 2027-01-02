import { afterEach, beforeEach, expect, it, describe, vi } from 'vitest';
import { createConnection } from 'node:net';
import {
  mkdtempSync,
  chmodSync,
  existsSync,
  statSync,
  symlinkSync,
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
} from 'node:fs';
import { join } from 'node:path';
import type { BatchChild } from './batches';
import { createControlServer } from './server';

describe.skipIf(process.platform === 'win32')(
  'CLI control profile isolation',
  () => {
    let root: string;
    let dir: string;
    let server: ReturnType<typeof createControlServer>;
    const projects = vi.fn(async () => ({ projectId: 'p', name: 'Example' }));
    beforeEach(() => {
      root = mkdtempSync('/tmp/cli-');
      dir = join(root, '.harness', 'control');
      server = createControlServer({
        dir,
        approve: async () => true,
        projects,
      });
      projects.mockClear();
    });
    afterEach(() => {
      vi.restoreAllMocks();
      server.close();
      rmSync(root, { force: true, recursive: true });
    });
    async function call(
      method: string,
      params: object,
      token?: string,
      requestId = 'test',
    ) {
      const socket = createConnection(join(dir, 'default.sock'));
      socket.setTimeout(3000, () => socket.destroy(new Error('timeout')));
      socket.write(
        JSON.stringify({
          version: 1,
          requestId,
          method,
          params,
          token,
        }) + '\n',
      );
      let line = '';
      for await (const chunk of socket) line += chunk.toString();
      return JSON.parse(line);
    }
    const pair = () =>
      call('pair', {
        label: 'Agent',
        projectIds: [],
        expiresIn: 60,
        scopes: ['register', 'metadata'],
        code: '123456',
      });
    it('does not create directories while disabled and refuses symlinked profiles', async () => {
      expect(existsSync(dir)).toBe(false);
      mkdirSync(join(root, '.harness'), { mode: 0o700 });
      symlinkSync(root, dir);
      await expect(server.enable()).rejects.toThrow('Unsafe CLI directory');
      expect(existsSync(join(root, 'default.sock'))).toBe(false);
    });
    it('keeps bearer and payload out of persistent storage, and clears grants on disable', async () => {
      await Promise.all([server.enable(), server.enable()]);
      const {
        data: { token },
      } = await pair();
      const path = join(root, 'example-repo');
      expect(await call('project.add', { path }, token)).toMatchObject({
        ok: true,
      });
      const file = join(dir, 'default.electron.json');
      expect(statSync(file).mode & 0o777).toBe(0o600);
      const json = readFileSync(file, 'utf8');
      expect(json).not.toContain(token);
      expect(json).not.toContain(path);
      expect(JSON.parse(json).audit).toContainEqual(
        expect.objectContaining({
          method: 'project.add',
          projectId: 'p',
          outcome: 'ok',
        }),
      );
      server.disable();
      await server.enable();
      expect(await call('project.list', {}, token)).toMatchObject({
        error: { code: 'denied' },
      });
    });
    const day = 86_400_000;
    const now = Date.UTC(2026, 0, 1);
    const discover = async (token: string) =>
      (await call('doctor', { includeScopes: true }, token)).data;
    const restart = async () => {
      server.close();
      server = createControlServer({
        dir,
        projects,
        approve: async () => true,
      });
      await server.enable();
    };
    describe('live approval policy', () => {
      const denied = { ok: false, error: { code: 'denied' } };
      const ids = { projectId: 'p', workspaceId: 'w' };
      const workspace = { ...ids, name: 'Example', status: 'idle' };
      const grant = async (scopes: string[]) => {
        const response = await call('pair', {
          label: 'Agent',
          scopes,
          code: '123456',
          expiresIn: 60,
          projectIds: ['p'],
        });
        expect(response.ok).toBe(true);
        return response.data as { token: string; clientId: string };
      };
      function trust(
        clientId: string,
        actions: string[],
        mode = 'unattended',
        expectedRevision = 0,
      ) {
        server.updateGrant({
          clientId,
          expectedRevision,
          policy: { version: 1, mode, actions },
        });
      }
      function pendingDialog() {
        let release!: (choice: boolean) => void;
        let opened!: () => void;
        const shown = new Promise<void>((resolve) => {
          opened = resolve;
        });
        const answer = new Promise<boolean>((resolve) => {
          release = resolve;
        });
        return {
          shown,
          release,
          wait: () => {
            opened();
            return answer;
          },
        };
      }
      it('applies Desktop pairing choices without allowing clients to gain extra scopes', async () => {
        const policy = {
          version: 1,
          mode: 'unattended',
          actions: ['workspace.open'],
        } as const;
        const approve = vi
          .fn<Parameters<typeof createControlServer>[0]['approve']>()
          .mockResolvedValue({
            policy: { ...policy, actions: [...policy.actions] },
            lifetime: 'until-revoked',
          });
        server = createControlServer({
          dir,
          projects,
          approve,
          workspaces: async () => workspace,
        });
        await server.enable();
        expect((await pair()).ok).toBe(false);
        expect(server.grantDetails()).toEqual([]);
        const { clientId, token } = await grant(['workspace']);
        expect(approve).toHaveBeenLastCalledWith(
          expect.stringContaining('123456'),
          expect.objectContaining({
            kind: 'pair',
            code: '123456',
            scopes: ['workspace'],
            projectIds: ['p'],
          }),
        );
        await restart();
        expect(server.grantDetails()).toMatchObject([
          { clientId, policy, lifetime: 'until-revoked' },
        ]);
        expect((await discover(token)).scopes).toEqual(['workspace']);
      });
      it('remembers only the selected action and leaves the other same-label key interactive', async () => {
        const approve = vi
          .fn<Parameters<typeof createControlServer>[0]['approve']>()
          .mockResolvedValue(true);
        const workspaces = vi.fn(async () => workspace);
        server = createControlServer({ dir, projects, approve, workspaces });
        await server.enable();
        const first = await grant(['workspace']);
        const second = await grant(['workspace']);
        const open = (token: string, id: string) =>
          call('workspace.open', ids, token, id);
        approve
          .mockClear()
          .mockResolvedValueOnce(true)
          .mockResolvedValueOnce('always')
          .mockResolvedValue(false);
        expect(await open(first.token, 'once')).toMatchObject({ ok: true });
        expect(await open(first.token, 'remember')).toMatchObject({ ok: true });
        expect(await open(first.token, 'trusted')).toMatchObject({ ok: true });
        expect(approve).toHaveBeenCalledTimes(2);
        expect(approve).toHaveBeenLastCalledWith(
          expect.any(String),
          expect.objectContaining({
            kind: 'operation',
            method: 'workspace.open',
            canRemember: true,
            grant: expect.objectContaining({
              clientId: first.clientId,
              projectIds: ['p'],
            }),
          }),
        );
        expect(JSON.stringify(approve.mock.calls)).not.toContain(first.token);
        expect(await open(second.token, 'other')).toMatchObject(denied);
        expect(workspaces).toHaveBeenCalledTimes(3);
        await restart();
        expect(server.grantDetails()).toMatchObject([
          {
            clientId: first.clientId,
            revision: 1,
            policy: { mode: 'custom', actions: ['workspace.open'] },
          },
          {
            clientId: second.clientId,
            revision: 0,
            policy: { mode: 'ask', actions: [] },
          },
        ]);
      });
      it('rejects attempts to remember composite registration as one action', async () => {
        const approve = vi
          .fn<Parameters<typeof createControlServer>[0]['approve']>()
          .mockResolvedValueOnce(true)
          .mockResolvedValue('always');
        server = createControlServer({ dir, projects, approve });
        await server.enable();
        const {
          data: { token },
        } = await pair();
        expect(await call('project.add', { path: root }, token)).toMatchObject(
          denied,
        );
        expect(approve).toHaveBeenLastCalledWith(
          expect.any(String),
          expect.objectContaining({ canRemember: false }),
        );
        expect(server.grantDetails()).toMatchObject([
          { revision: 0, projectIds: [], policy: { mode: 'ask' } },
        ]);
        expect(projects).not.toHaveBeenCalled();
      });
      it('discards a late pairing answer after the requesting socket disconnects', async () => {
        const dialog = pendingDialog();
        let active: (() => boolean) | undefined;
        server = createControlServer({
          dir,
          projects,
          approve: async (_message, context) => {
            if (context?.kind === 'pair') active = context.active;
            return dialog.wait();
          },
        });
        await server.enable();
        const socket = createConnection(join(dir, 'default.sock'));
        try {
          socket.write(
            JSON.stringify({
              version: 1,
              method: 'pair',
              requestId: 'abandon',
              params: {
                label: 'Agent',
                code: '123456',
                scopes: ['metadata'],
                projectIds: ['p'],
                expiresIn: 60,
              },
            }) + '\n',
          );
          await dialog.shown;
          expect(active?.()).toBe(true);
          socket.destroy();
          await vi.waitFor(() => expect(active?.()).toBe(false));
        } finally {
          socket.destroy();
          dialog.release(true);
        }
        expect(await pair()).toMatchObject({ ok: true });
        expect(server.grantDetails()).toHaveLength(1);
      });
      it('allows 13 trusted writes and discovery during another key’s pending dialog without consuming prompt quota', async () => {
        const approve = vi.fn(async () => true);
        const workspaces = vi.fn(async () => workspace);
        server = createControlServer({ dir, projects, approve, workspaces });
        await server.enable();
        const trusted = await grant(['workspace']);
        const normal = await grant(['workspace']);
        trust(trusted.clientId, ['workspace.open'], 'custom');
        expect(approve).toHaveBeenCalledTimes(2);
        const open = (token: string, id: string) =>
          call('workspace.open', ids, token, id);
        const dialog = pendingDialog();
        approve.mockImplementationOnce(dialog.wait);
        const pending = open(normal.token, 'waiting');
        await dialog.shown;
        try {
          expect(await discover(trusted.token)).toMatchObject({ paired: true });
          for (let i = 0; i < 13; i++)
            expect(await open(trusted.token, 'open-' + i)).toMatchObject({
              ok: true,
            });
          expect(await open(trusted.token, 'open-0')).toMatchObject({
            ok: true,
          });
          expect(workspaces).toHaveBeenCalledTimes(13);
          expect(approve).toHaveBeenCalledTimes(3);
        } finally {
          dialog.release(false);
          expect(await pending).toMatchObject(denied);
        }
        expect(await open(normal.token, 'waiting')).toMatchObject({ ok: true });
        expect(approve).toHaveBeenCalledTimes(4);
      });
      it('requires expansion consent for unattended registration and keeps pairing interactive', async () => {
        const approve = vi.fn(async () => true);
        server = createControlServer({ dir, projects, approve });
        await server.enable();
        const {
          data: { clientId, token },
        } = await pair();
        const add = () => call('project.add', { path: '/new-project' }, token);
        trust(clientId, ['project.add']);
        expect(await add()).toMatchObject(denied);
        expect(projects).not.toHaveBeenCalled();
        trust(clientId, ['project.add', 'project.expand'], 'unattended', 1);
        expect(await add()).toMatchObject({ ok: true });
        expect(await add()).toMatchObject({ ok: true });
        expect(projects).toHaveBeenCalledTimes(1);
        expect(server.grantDetails()[0]?.projectIds).toEqual(['p']);
        expect(approve).toHaveBeenCalledTimes(1);
        approve.mockResolvedValueOnce(false);
        expect(await pair()).toMatchObject(denied);
      });
      it('checks actual chat ownership, redacts audit decisions and permits retry after a policy denial', async () => {
        const approve = vi.fn(async () => true);
        const sent = vi.fn();
        let owner = 'other';
        server = createControlServer({
          dir,
          projects,
          approve,
          chats: async (_m, _p, _ids, confirm, check) => {
            check(owner);
            await confirm('private prompt');
            check(owner);
            sent();
            return { turnId: 't' };
          },
        });
        await server.enable();
        const { clientId, token } = await grant(['submit']);
        const send = (id = 'send') =>
          call(
            'chat.send',
            { chatId: 'c', message: 'private prompt' },
            token,
            id,
          );
        trust(clientId, []);
        expect(await send()).toMatchObject(denied);
        owner = 'p';
        expect(await send()).toMatchObject(denied);
        trust(clientId, ['chat.send'], 'custom', 1);
        owner = 'other';
        expect(await send()).toMatchObject(denied);
        owner = 'p';
        expect(await send()).toMatchObject({ ok: true, data: { turnId: 't' } });
        expect(await send()).toMatchObject({ ok: true, data: { turnId: 't' } });
        expect(sent).toHaveBeenCalledTimes(1);
        expect(approve).toHaveBeenCalledTimes(1);
        trust(clientId, [], 'custom', 2);
        approve.mockResolvedValueOnce(false);
        expect(await send('interactive')).toMatchObject(denied);
        expect(approve).toHaveBeenCalledTimes(2);
        const { audit } = JSON.parse(
          readFileSync(join(dir, 'default.electron.json'), 'utf8'),
        );
        for (const [revision, outcome] of [
          [1, 'deny'],
          [2, 'allow'],
          [3, 'ask'],
        ]) {
          expect(audit).toContainEqual(
            expect.objectContaining({
              clientId,
              method: 'chat.send',
              revision,
              outcome,
            }),
          );
          expect(audit).toContainEqual(
            expect.objectContaining({
              clientId,
              method: 'grant.update',
              revision,
              outcome: 'updated',
            }),
          );
        }
        expect(JSON.stringify(audit)).not.toContain(token);
        expect(JSON.stringify(audit)).not.toContain('private prompt');
      });
      it('bounds policy edits and automated decisions in the same rolling audit trail', async () => {
        await server.enable();
        const {
          data: { clientId, token },
        } = await pair();
        server.close();
        const file = join(dir, 'default.electron.json');
        const profile = JSON.parse(readFileSync(file, 'utf8'));
        profile.audit = Array.from({ length: 256 }, (_, start) => ({
          ...profile.audit[0],
          start,
        }));
        writeFileSync(file, JSON.stringify(profile));
        await restart();
        trust(clientId, ['project.add', 'project.expand']);
        expect(JSON.parse(readFileSync(file, 'utf8')).audit).toHaveLength(256);
        expect(
          await call('project.add', { path: '/new' }, token),
        ).toMatchObject({ ok: true });
        const { audit } = JSON.parse(readFileSync(file, 'utf8'));
        expect(audit).toHaveLength(256);
        expect(audit[0].start).toBeGreaterThanOrEqual(3);
        expect(audit.at(-1)).toMatchObject({
          clientId,
          method: 'project.add',
          outcome: 'ok',
        });
      });
      it('rechecks setup and archive script consent before reserving a resolved preview', async () => {
        const approve = vi.fn(async () => true);
        const mutate = vi.fn();
        server = createControlServer({
          dir,
          projects,
          approve,
          workspaces: async (
            method,
            _params,
            check,
            preview,
            _progress,
            _setup,
            _save,
            begin,
          ) => {
            await preview(
              'private preview',
              method === 'workspace.archive'
                ? { archiveScript: true }
                : undefined,
            );
            check();
            begin?.();
            mutate();
            return workspace;
          },
        });
        await server.enable();
        const { clientId, token } = await grant([
          'archive',
          'workspace',
          'setup',
        ]);
        const actions = ['workspace.archive', 'workspace.create'];
        trust(clientId, actions);
        const archive = () => call('workspace.archive', ids, token, 'archive');
        const create = () =>
          call(
            'workspace.create',
            { projectId: 'p', pr: 2, setup: ['secret-script'] },
            token,
          );
        expect(await archive()).toMatchObject(denied);
        expect(await create()).toMatchObject(denied);
        expect(mutate).not.toHaveBeenCalled();
        trust(clientId, [...actions, 'workspace.setup'], 'unattended', 1);
        expect(await archive()).toMatchObject(denied);
        expect(await create()).toMatchObject({ ok: true });
        expect(await create()).toMatchObject({ ok: true });
        expect(mutate).toHaveBeenCalledTimes(1);
        expect(approve).toHaveBeenCalledTimes(1);
        const profile = readFileSync(
          join(dir, 'default.electron.json'),
          'utf8',
        );
        expect(profile).not.toContain('secret-script');
        expect(profile).not.toContain('private preview');
      });
      it('rejects archive if the peer abandons a custom grant prompt', async () => {
        const dialog = pendingDialog();
        const mutate = vi.fn();
        const approve = vi.fn(async () => true);
        let finished!: () => void;
        const done = new Promise<void>((resolve) => {
          finished = resolve;
        });
        server = createControlServer({
          dir,
          projects,
          approve,
          workspaces: async (
            _m,
            _p,
            check,
            preview,
            _progress,
            _setup,
            _save,
            begin,
          ) => {
            try {
              await preview('retained', { archiveScript: false });
              begin?.();
              check();
              mutate();
              return { ...workspace, status: 'archived' };
            } finally {
              finished();
            }
          },
        });
        await server.enable();
        const { token, clientId } = await grant(['archive']);
        trust(clientId, ['workspace.archive'], 'custom');
        approve.mockImplementationOnce(dialog.wait);
        const socket = createConnection(join(dir, 'default.sock'));
        socket.write(
          JSON.stringify({
            version: 1,
            requestId: 'lost',
            method: 'workspace.archive',
            params: ids,
            token,
          }) + '\n',
        );
        await dialog.shown;
        await new Promise<void>((resolve) => {
          socket.once('close', () => resolve());
          socket.end();
        });
        dialog.release(true);
        await done;
        expect(mutate).not.toHaveBeenCalled();
      });
      it.each(['edit', 'expire', 'revoke', 'expand'])(
        'ignores late approval after %s during archive preview',
        async (change) => {
          const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
          const approve = vi.fn(async () => true);
          const mutate = vi.fn();
          const add = vi.fn(async () => ({ projectId: 'new', name: 'New' }));
          server = createControlServer({
            dir,
            projects: add,
            approve,
            workspaces: async (
              _method,
              _params,
              _check,
              preview,
              _progress,
              _setup,
              _save,
              begin,
            ) => {
              await preview('preview', { archiveScript: false });
              begin?.();
              mutate();
              return workspace;
            },
          });
          await server.enable();
          const { clientId, token } = await grant(['archive', 'register']);
          trust(clientId, ['project.add', 'project.expand'], 'custom');
          const dialog = pendingDialog();
          approve.mockImplementationOnce(dialog.wait);
          const pending = call('workspace.archive', ids, token);
          await dialog.shown;
          try {
            if (change === 'edit') trust(clientId, [], 'unattended', 1);
            if (change === 'expire') clock.mockReturnValue(now + 60000);
            if (change === 'revoke') server.revoke(clientId);
            if (change === 'expand')
              expect(
                await call('project.add', { path: '/another' }, token),
              ).toMatchObject({ ok: true });
          } finally {
            dialog.release(true);
            expect(await pending).toMatchObject(denied);
          }
          expect(mutate).not.toHaveBeenCalled();
        },
      );
      it('requires all child permissions before an unattended batch starts and handles its nested preview without a dialog', async () => {
        const approve = vi.fn(async () => true);
        const child = vi.fn<BatchChild>(async () => ({
          chatId: 'chat',
          turnId: 'turn',
        }));
        const checkout = vi.fn();
        server = createControlServer({
          dir,
          projects,
          approve,
          batches: {
            child,
            answered: async () => false,
            createWorkspace: async (_item, check, save, preview) => {
              if (!(await preview('nested preview'))) throw new Error('denied');
              check();
              checkout();
              save('ws');
              return 'ws';
            },
          },
        });
        await server.enable();
        const { clientId, token } = await grant([
          'orchestrate',
          'workspace',
          'chat',
          'submit',
        ]);
        const {
          data: { planId },
        } = await call(
          'run.plan',
          {
            manifest: {
              items: [
                {
                  id: 'job',
                  projectId: 'p',
                  source: { jira: 'TEST-1' },
                  provider: 'codex',
                  instructions: 'Inspect issue',
                },
              ],
            },
          },
          token,
        );
        const start = () => call('run.start', { planId }, token, 'start');
        const actions = ['run.start', 'workspace.create', 'chat.create'];
        trust(clientId, actions);
        expect(await start()).toMatchObject(denied);
        expect(checkout).not.toHaveBeenCalled();
        trust(clientId, [...actions, 'chat.send'], 'unattended', 1);
        const started = await start();
        expect(started).toMatchObject({ ok: true });
        expect(await start()).toMatchObject({
          ok: true,
          data: { runId: started.data.runId },
        });
        expect(checkout).toHaveBeenCalledTimes(1);
        expect(child).toHaveBeenCalledTimes(1);
        expect(approve).toHaveBeenCalledTimes(1);
      });
    });
    it('keeps v1 pairing bounded and prevents clients from selecting their own policy', async () => {
      const approve = vi.fn(async () => true);
      server = createControlServer({ dir, projects, approve });
      await server.enable();
      const request = {
        label: 'Agent',
        projectIds: [],
        scopes: ['metadata'],
        expiresIn: 2592000,
        code: '123456',
      };
      for (const extra of [
        { expiresIn: 2592001 },
        { lifetime: 'until-revoked' },
        { policy: { version: 1, mode: 'unattended', actions: [] } },
      ]) {
        expect(await call('pair', { ...request, ...extra })).toMatchObject({
          error: { code: 'invalid_request' },
        });
      }
      expect(approve).not.toHaveBeenCalled();
      expect(await call('pair', request)).toMatchObject({ ok: true });
      expect(approve).toHaveBeenCalledOnce();
    });
    it('preserves the original deadline and prompts when loading a pre-policy grant', async () => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      await server.enable();
      const {
        data: { token, clientId },
      } = await pair();
      server.close();
      const file = join(dir, 'default.electron.json');
      const stored = JSON.parse(readFileSync(file, 'utf8'));
      const { label, hash, scopes, projectIds, expiresAt } = stored.grants[0];
      stored.grants = [
        { label, hash, scopes, projectIds, expiresAt, clientId },
      ];
      writeFileSync(file, JSON.stringify(stored));
      const approve = vi.fn(async () => false);
      server = createControlServer({ dir, projects, approve });
      await server.enable();
      expect(server.grantDetails()).toMatchObject([
        {
          clientId,
          revision: 0,
          lifetime: 'finite',
          expiresAt: now + 60000,
          policy: { mode: 'ask' },
        },
      ]);
      expect(await call('project.add', { path: root }, token)).toMatchObject({
        error: { code: 'denied' },
      });
      expect(approve).toHaveBeenCalledOnce();
      expect(projects).not.toHaveBeenCalled();
      clock.mockReturnValue(now + 60000);
      expect((await discover(token)).paired).toBe(false);
    });
    it.each([1, 30, 90, 180, 365] as const)(
      'expires a %i-day key at the exact deadline across restart',
      async (lifetime) => {
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
        await server.enable();
        const {
          data: { token, clientId },
        } = await pair();
        server.updateGrant({ clientId, expectedRevision: 0, lifetime });
        const deadline = now + lifetime * day;
        clock.mockReturnValue(lifetime > 30 ? now + 31 * day : now + day - 1);
        await restart();
        expect(await discover(token)).toMatchObject({
          paired: true,
          scopes: ['register', 'metadata'],
        });
        clock.mockReturnValue(deadline - 1);
        expect(server.status().clients).toMatchObject([
          { clientId, expiresAt: deadline },
        ]);
        clock.mockReturnValue(deadline);
        expect(server.status().clients).toEqual([]);
        expect((await discover(token)).paired).toBe(false);
        expect(() =>
          server.updateGrant({
            clientId,
            expectedRevision: 1,
            lifetime: 'until-revoked',
          }),
        ).toThrow();
      },
    );
    it('keeps indefinite consent private to one key across restart, pruning and revocation', async () => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      await server.enable();
      const {
        data: { token, clientId },
      } = await pair();
      const other = await pair();
      const policy = {
        version: 1,
        mode: 'unattended',
        actions: ['project.add', 'project.expand'],
      } as const;
      server.updateGrant({
        clientId,
        expectedRevision: 0,
        lifetime: 'until-revoked',
        policy,
      });
      const rollback = server
        .status()
        .clients.find((c) => c.clientId === clientId)!.expiresAt;
      expect(rollback).toBeGreaterThan(now);
      expect(rollback).toBeLessThanOrEqual(now + 30 * day);
      expect(server.grantDetails()).toMatchObject([
        { clientId, policy, revision: 1 },
        { clientId: other.data.clientId, policy: { mode: 'ask' }, revision: 0 },
      ]);
      clock.mockReturnValue(now + 366 * day);
      await restart();
      await pair();
      expect(server.grantDetails()).toContainEqual(
        expect.objectContaining({
          clientId,
          policy,
          lifetime: 'until-revoked',
          revision: 1,
        }),
      );
      expect(await discover(token)).toMatchObject({
        paired: true,
        scopes: ['register', 'metadata'],
      });
      expect((await discover(other.data.token)).paired).toBe(false);
      expect(JSON.stringify(server.grantDetails())).not.toContain(token);
      expect(server.grantDetails()[0]).not.toHaveProperty('hash');
      server.revoke(clientId);
      await restart();
      expect((await discover(token)).paired).toBe(false);
      expect(() =>
        server.updateGrant({ clientId, expectedRevision: 1, lifetime: 365 }),
      ).toThrow();
    });
    it('invalidates a pending grant edit when project.add expands the project set', async () => {
      await server.enable();
      const {
        data: { clientId, token },
      } = await pair();
      const pending = {
        clientId,
        expectedRevision: 0,
        lifetime: 'until-revoked',
      };
      expect(await call('project.add', { path: root }, token)).toMatchObject({
        ok: true,
      });
      expect(() => server.updateGrant(pending)).toThrow('conflict');
      await restart();
      expect(server.grantDetails()).toMatchObject([
        { clientId, projectIds: ['p'], revision: 1, lifetime: 'finite' },
      ]);
    });
    it('does not let a stale revision, bad duration or ungranted action overwrite a trusted edit', async () => {
      await server.enable();
      const {
        data: { clientId },
      } = await pair();
      const policy = {
        version: 1,
        mode: 'custom',
        actions: ['project.add', 'project.expand'],
      } as const;
      const edited = server.updateGrant({
        clientId,
        expectedRevision: 0,
        policy,
      });
      edited.scopes.push('submit');
      edited.policy.actions.length = 0;
      const before = server.grantDetails();
      expect(before).toMatchObject([
        { scopes: ['register', 'metadata'], policy, revision: 1 },
      ]);
      expect(() =>
        server.updateGrant({ clientId, expectedRevision: 0, lifetime: 365 }),
      ).toThrow('conflict');
      for (const invalid of [
        { lifetime: 0 },
        { lifetime: 366 },
        { lifetime: null },
        { policy: { ...policy, actions: ['chat.send'] } },
        { policy: { ...policy, actions: ['new.action'] } },
        { scopes: ['submit'] },
      ]) {
        expect(() =>
          server.updateGrant({ clientId, expectedRevision: 1, ...invalid }),
        ).toThrow();
      }
      await restart();
      expect(server.grantDetails()).toEqual(before);
    });
    it('fails closed on an unsafe save and reloads only the last committed grant', async () => {
      await server.enable();
      const {
        data: { clientId },
      } = await pair();
      const before = server.grantDetails();
      chmodSync(dir, 0o755);
      try {
        expect(() =>
          server.updateGrant({
            clientId,
            expectedRevision: 0,
            lifetime: 'until-revoked',
          }),
        ).toThrow('unavailable');
        expect(server.status().enabled).toBe(false);
      } finally {
        chmodSync(dir, 0o700);
      }
      await restart();
      expect(server.grantDetails()).toEqual(before);
    });
    it.each([
      { policy: { version: 2, mode: 'ask', actions: [] } },
      { policy: null },
      { policy: { version: 1, mode: 'unattended', actions: ['chat.send'] } },
      { expiresAt: 1e20 },
      { expiresAt: 123.5 },
      { lifetime: 'forever' },
      { revision: -1 },
    ])(
      'refuses a malformed stored grant without rewriting it (%j)',
      async (invalid) => {
        await server.enable();
        await pair();
        server.close();
        const file = join(dir, 'default.electron.json');
        const stored = JSON.parse(readFileSync(file, 'utf8'));
        Object.assign(stored.grants[0], invalid);
        const damaged = JSON.stringify(stored);
        writeFileSync(file, damaged);
        server = createControlServer({
          dir,
          projects,
          approve: async () => true,
        });
        expect(server.status()).toEqual({ enabled: false, clients: [] });
        await expect(server.enable()).rejects.toThrow();
        expect(readFileSync(file, 'utf8')).toBe(damaged);
      },
    );
    it('requires project and execution grants over the socket and aborts a running child on revoke', async () => {
      const createWorkspace = vi.fn(async () => 'ws1');
      const child = vi.fn<BatchChild>(
        ({ signal }) =>
          new Promise<never>((_, reject) => {
            signal.addEventListener(
              'abort',
              () => reject(new Error('revoked')),
              { once: true },
            );
          }),
      );
      server = createControlServer({
        dir,
        projects,
        approve: async () => true,
        batches: { createWorkspace, child, answered: async () => false },
      });
      await server.enable();
      async function grant(scopes: string[]) {
        const reply = await call('pair', {
          label: 'Agent',
          projectIds: ['p'],
          expiresIn: 60,
          scopes,
          code: '123456',
        });
        expect(reply.ok).toBe(true);
        return reply.data as { token: string; clientId: string };
      }
      const plan = (token: string, projectId = 'p') =>
        call(
          'run.plan',
          {
            manifest: {
              items: [
                {
                  id: 'job',
                  projectId,
                  source: { jira: 'TEST-1' },
                  provider: 'codex',
                  instructions: 'Inspect issue',
                },
              ],
            },
          },
          token,
          'plan',
        );
      const start = (token: string, planId: string) =>
        call('run.start', { planId }, token, 'start');
      const denied = { ok: false, error: { code: 'denied' } };
      const execution = ['workspace', 'chat', 'submit'];
      const actor = await grant(execution);
      expect(await plan(actor.token)).toMatchObject(denied);
      const planner = await grant(['orchestrate']);
      const preview = await plan(planner.token);
      expect(preview.ok).toBe(true);
      expect(await start(planner.token, preview.data.planId)).toMatchObject(
        denied,
      );
      const owner = await grant(['orchestrate', ...execution]);
      expect(await plan(owner.token, 'ungranted')).toMatchObject(denied);
      expect(await start(owner.token, preview.data.planId)).toMatchObject(
        denied,
      );
      const approved = await plan(owner.token);
      expect(approved.ok).toBe(true);
      expect(createWorkspace).not.toHaveBeenCalled();
      const run = await start(owner.token, approved.data.planId);
      expect(run).toMatchObject({ ok: true, data: { status: 'running' } });
      const status = (token: string) =>
        call('run.status', { runId: run.data.runId }, token, 'status');
      expect(await status(planner.token)).toMatchObject(denied);
      expect(await status(owner.token)).toMatchObject({
        ok: true,
        data: { items: [{ workspaceId: 'ws1', status: 'running' }] },
      });
      expect(child).toHaveBeenCalledTimes(1);
      const input = child.mock.calls[0]![0];
      server.revoke(planner.clientId);
      expect(input.signal.aborted).toBe(false);
      expect(() => input.check()).not.toThrow();
      server.revoke(owner.clientId);
      expect(input.signal.aborted).toBe(true);
      expect(() => input.check()).toThrow();
      expect(await status(owner.token)).toMatchObject(denied);
    });
    it('fails closed after an ambiguous project mutation without echoing internal errors', async () => {
      await server.enable();
      const {
        data: { token },
      } = await pair();
      projects.mockRejectedValueOnce(new Error('internal secret'));
      const add = () => call('project.add', { path: root }, token);
      const first = await add();
      expect(first.ok).toBe(false);
      expect(JSON.stringify(first)).not.toContain('internal secret');
      server.close();
      await server.enable();
      expect(await add()).toMatchObject({ error: { code: 'outcome_unknown' } });
      expect(projects).toHaveBeenCalledTimes(1);
    });
  },
);
