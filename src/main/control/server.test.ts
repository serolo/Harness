import { afterEach, beforeEach, expect, it, describe, vi } from 'vitest';
import { createConnection } from 'node:net';
import {
  mkdtempSync,
  existsSync,
  statSync,
  symlinkSync,
  readFileSync,
  rmSync,
  mkdirSync,
} from 'node:fs';
import { join } from 'node:path';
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
      server.close();
      rmSync(root, { force: true, recursive: true });
    });
    async function call(method: string, params: object, token?: string) {
      const socket = createConnection(join(dir, 'default.sock'));
      socket.setTimeout(3000, () => socket.destroy(new Error('timeout')));
      socket.write(
        JSON.stringify({
          version: 1,
          requestId: 'test',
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
