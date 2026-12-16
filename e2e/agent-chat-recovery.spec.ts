import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron as electron } from '@playwright/test';
import type { Api } from '../src/preload/api';

test('a killed chat waits for Resume, then continues the same session once', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-chat-recovery-'));
  const repo = join(root, 'repo');
  const launch = () =>
    electron.launch({
      args: [resolve('out/main/index.js'), `--user-data-dir=${root}`],
      env: {
        ...process.env,
        AGENTAPP_USER_DATA: root,
        AGENTAPP_E2E: '1',
        ELECTRON_RENDERER_URL: '',
      },
    });
  let app;
  try {
    execFileSync('git', ['init', '-b', 'main', repo]);
    execFileSync('git', [
      '-C',
      repo,
      '-c',
      'user.name=E2E',
      '-c',
      'user.email=e2e@example.com',
      'commit',
      '--allow-empty',
      '-m',
      'initial',
    ]);
    writeFileSync(
      join(root, 'onboarding.json'),
      JSON.stringify({ version: 3, acknowledged: true }),
    );
    app = await launch();
    const first = await app.firstWindow();
    await first.waitForLoadState('domcontentloaded');
    const chat = await first.evaluate(async (localPath) => {
      const api: Api = window.api;
      const project = await api.invoke('project:add', { localPath });
      let workspaceId = '';
      await api.stream(
        'workspace:create',
        { projectId: project.id },
        (chunk) => {
          if (chunk.kind === 'created') workspaceId = chunk.workspace.id;
        },
        { id: crypto.randomUUID() },
      );
      const [context] = await api.invoke('chat:contexts:list', { workspaceId });
      if (!context) throw new Error('Missing default chat');
      const contextId = context.id;

      // The mock echoes this distinctive ID only if the next launch actually resumes it.
      const sessionId = 'recovery-test-session';
      await new Promise<void>((working, reject) => {
        api
          .stream(
            'turn:start',
            {
              workspaceId,
              contextId,
              sessionId,
              attachments: [],
              // The E2E adapter delays each step after its todo update for this phrase.
              prompt: 'Review this workspace and show activity',
            },
            (frame) => {
              if (frame.kind === 'event' && frame.event.kind === 'todo_update')
                working();
            },
            { id: crypto.randomUUID() },
          )
          .catch(reject);
      });
      return { workspaceId, contextId, sessionId };
    }, repo);

    // Kill only this disposable Electron main process, bypassing before-quit.
    const child = app.process();
    const exited = once(child, 'exit');
    expect(child.kill('SIGKILL')).toBe(true);
    await exited;
    app = undefined;

    app = await launch();
    const page = await app.firstWindow();
    await page
      .locator(
        `[data-testid="workspace-item"][data-workspace-id="${chat.workspaceId}"]`,
      )
      .click();
    const resume = page.getByRole('button', { name: 'Resume', exact: true });
    await expect(resume).toBeVisible();
    // Viewing the recovered workspace acknowledges its attention marker.
    await expect
      .poll(() =>
        page.evaluate(async (id) => {
          const api: Api = window.api;
          return (await api.invoke('workspace:get', { id }))?.status;
        }, chat.workspaceId),
      )
      .toBe('idle');
    const history = () =>
      page.evaluate(async (workspaceId) => {
        const api: Api = window.api;
        const { turns } = await api.invoke('chat:history', { workspaceId });
        return turns.map(({ contextId, sessionId, status }) => ({
          workspaceId,
          contextId,
          sessionId,
          status,
        }));
      }, chat.workspaceId);
    await expect.poll(history).toEqual([{ ...chat, status: 'interrupted' }]);
    await resume.click();
    await expect.poll(history).toEqual([
      { ...chat, status: 'interrupted' },
      { ...chat, status: 'completed' },
    ]);
    await expect(resume).toHaveCount(0);
  } finally {
    await app?.close();
    rmSync(root, { recursive: true, force: true });
  }
});
