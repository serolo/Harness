import { invoke } from '@tauri-apps/api/core';
import { expect, it, vi } from 'vitest';
import { api } from './transport';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

it('orders navigation and switching, including after a failed save', async () => {
  const send = vi.mocked(invoke);
  let fail!: (reason: Error) => void;
  send.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  const first = api.navigate('repo', 'one', 'src', 'src/index.ts');
  const second = api.navigate('repo', 'one', 'src', '');
  const switchWorkspace = api.selectWorkspace('repo', 'two');
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(1);
  fail(new Error('Save failed'));
  await expect(first).rejects.toThrow('Save failed');
  await Promise.all([second, switchWorkspace]);
  expect(send.mock.calls).toEqual([
    [
      'dev_shell_invoke',
      {
        request: {
          op: 'navigate',
          id: 'repo',
          workspace: 'one',
          folder: 'src',
          file: 'src/index.ts',
        },
      },
    ],
    [
      'dev_shell_invoke',
      {
        request: {
          op: 'navigate',
          id: 'repo',
          workspace: 'one',
          folder: 'src',
          file: '',
        },
      },
    ],
    [
      'dev_shell_invoke',
      { request: { op: 'selectWorkspace', id: 'repo', workspace: 'two' } },
    ],
  ]);
});

it('addresses saves and closes only by edit token', async () => {
  const send = vi.mocked(invoke).mockReset().mockResolvedValueOnce('edit');
  const token = await api.beginEdit('r', 'w', 'a.txt', 'before');
  await Promise.all([api.saveEdit(token, 'after'), api.endEdit(token)]);
  expect(send.mock.calls).toEqual([
    [
      'dev_shell_invoke',
      {
        request: {
          op: 'beginEdit',
          id: 'r',
          workspace: 'w',
          path: 'a.txt',
          expected: 'before',
        },
      },
    ],
    [
      'dev_shell_invoke',
      { request: { op: 'saveEdit', token: 'edit', contents: 'after' } },
    ],
    [
      'dev_shell_invoke',
      { request: { op: 'endEdit', token: 'edit', quit: false } },
    ],
  ]);
});

it('waits for navigation before creating an item in the current folder', async () => {
  const send = vi.mocked(invoke).mockReset();
  let finish!: () => void;
  send.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const navigation = api.navigate('repo', 'ws', 'docs', '');
  const creation = api.createEntry('repo', 'ws', 'docs', 'notes.md', false);
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(1);
  finish();
  await Promise.all([navigation, creation]);
  expect(send).toHaveBeenLastCalledWith('dev_shell_invoke', {
    request: {
      op: 'createEntry',
      id: 'repo',
      workspace: 'ws',
      folder: 'docs',
      name: 'notes.md',
      directory: false,
    },
  });
});

it('binds CLI input to a session without accepting a command or root', async () => {
  const session = {
    id: 'r',
    workspace: 'w',
    provider: 'codex',
    token: 'session',
  };
  const send = vi.mocked(invoke).mockReset().mockResolvedValueOnce(session);
  const handle = await api.startAgent('r', 'w', 'codex', 90, 24);
  await Promise.all([
    api.writeAgent(handle, 'text'),
    api.writeAgent(handle, '\r'),
    api.stopAgent(handle),
  ]);
  expect(send.mock.calls).toEqual([
    [
      'dev_shell_invoke',
      {
        request: {
          op: 'startAgent',
          id: 'r',
          workspace: 'w',
          provider: 'codex',
          cols: 90,
          rows: 24,
        },
      },
    ],
    [
      'dev_shell_invoke',
      { request: { op: 'writeAgent', session, data: 'text' } },
    ],
    [
      'dev_shell_invoke',
      { request: { op: 'writeAgent', session, data: '\r' } },
    ],
    ['dev_shell_invoke', { request: { op: 'stopAgent', session } }],
  ]);
});

it('identifies the workspace on folder and preview requests', async () => {
  const send = vi.mocked(invoke).mockReset();
  await api.list('repo', 'two', 'docs');
  await api.read('repo', 'two', 'docs/note');
  expect(send.mock.calls.map(([, args]) => args)).toEqual([
    { request: { op: 'list', id: 'repo', workspace: 'two', path: 'docs' } },
    {
      request: { op: 'read', id: 'repo', workspace: 'two', path: 'docs/note' },
    },
  ]);
});
