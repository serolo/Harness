import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron as electron } from '@playwright/test';
import type { Api } from '../src/preload/api';

test('saves a group and runs only its idle scripts in separate terminals', async () => {
  test.skip(process.platform === 'win32', 'Uses POSIX shell commands');
  const root = mkdtempSync(join(tmpdir(), 'harness-script-groups-'));
  const repo = join(root, 'repo');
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
  const app = await electron.launch({
    args: [resolve('out/main/index.js'), `--user-data-dir=${root}`],
    env: {
      ...process.env,
      AGENTAPP_USER_DATA: root,
      AGENTAPP_E2E: '1',
      ELECTRON_RENDERER_URL: '',
    },
  });

  try {
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    const workspace = await page.evaluate(async (localPath) => {
      const api: Api = window.api;
      const project = await api.invoke('project:add', { localPath });
      await api.invoke('settings:setProject', {
        projectId: project.id,
        keyPath: 'env',
        value: { MARK: 'desktop', RESULT: '0' },
      });
      await api.invoke('settings:setProject', {
        projectId: project.id,
        keyPath: 'scripts.setup',
        value: 'echo "$MARK $WORKSPACE_PATH" >> marker && exit "$RESULT"',
      });
      await api.invoke('settings:setProject', {
        projectId: project.id,
        keyPath: 'scripts.run',
        value: [
          { name: 'Server', command: 'echo start >> launches && sleep 45' },
          { name: 'Build', command: 'echo build >> builds' },
          { name: 'Other', command: 'echo other' },
        ],
      });
      const result = { id: '', cwd: '' };
      await api.stream(
        'workspace:create',
        { projectId: project.id },
        (chunk) => {
          if (chunk.kind === 'created') {
            result.id = chunk.workspace.id;
            result.cwd = chunk.workspace.worktreePath ?? '';
          }
        },
        { id: crypto.randomUUID() },
      );
      return result;
    }, repo);
    expect(workspace.cwd).toBeTruthy();
    expect(workspace.cwd).not.toBe(repo);
    expect(readFileSync(join(workspace.cwd, 'marker'), 'utf8')).toBe(
      `desktop ${workspace.cwd}\n`,
    );

    await page.reload();
    await page
      .locator(
        `[data-testid="workspace-item"][data-workspace-id="${workspace.id}"]`,
      )
      .click();
    const terminal = page.getByTestId('right-tool-terminal');
    if ((await terminal.getAttribute('aria-pressed')) !== 'true')
      await terminal.click();
    const run = page.getByTestId('terminal-project-actions');
    await run.click();
    await page.getByTestId('terminal-project-actions-configure').click();
    await page.getByRole('button', { name: 'Add group' }).click();
    const dialog = page.getByRole('dialog', { name: 'New script group' });
    await dialog.getByLabel('Group name').fill('Development');
    await dialog.getByText('Server', { exact: true }).click();
    await dialog.getByText('Build', { exact: true }).click();
    await dialog.getByRole('button', { name: 'Save group' }).click();
    await expect(
      page.getByRole('button', { name: 'Edit group Development' }),
    ).toBeVisible();
    await page.getByTestId('settings-close').click();

    const group = page.getByRole('menuitem', { name: /Development/ });
    await run.click();
    const menu = page.getByRole('menu', { name: 'Project actions' });
    await expect(menu.getByRole('menuitem').first()).toContainText(
      'Development',
    );
    await expect(menu.getByRole('menuitem').nth(1)).toHaveText('Setup script');
    await expect(menu.locator('[role="group"] + [role="separator"]')).toHaveCSS(
      'border-top-width',
      '1px',
    );
    await group.click();
    const terminalTabs = page.getByRole('tablist', {
      name: 'Terminal sessions',
    });
    await expect(terminalTabs.getByRole('tab')).toHaveCount(3);
    const output = (file: string) =>
      existsSync(join(workspace.cwd, file))
        ? readFileSync(join(workspace.cwd, file), 'utf8')
        : '';
    await expect.poll(() => output('launches')).toBe('start\n');
    await run.click();
    await expect(group).toContainText('Build');
    await expect(page.getByRole('menuitem', { name: /Server/ })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: /Other/ })).toBeVisible();
    await group.click();
    await expect.poll(() => output('builds')).toBe('build\nbuild\n');
    expect(output('launches')).toBe('start\n');
    await terminalTabs.getByRole('tab', { name: 'Server' }).click();
    await page.getByRole('button', { name: 'Stop action' }).click();
    await run.click();
    await expect(group).toContainText('Server');
    await expect(
      page.getByTestId('terminal-project-action-custom:0:Server'),
    ).toBeVisible();
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
