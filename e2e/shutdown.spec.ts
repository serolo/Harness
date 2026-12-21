import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, _electron as electron } from '@playwright/test';

import type { Api } from '../src/preload/api';

test('a cancelled quit leaves database IPC usable until the window closes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-quit-'));
  const app = await electron.launch({
    args: [
      resolve('out/main/index.js'),
      '--use-mock-keychain',
      `--user-data-dir=${root}`,
    ],
    env: {
      ...process.env,
      AGENTAPP_USER_DATA: root,
      AGENTAPP_E2E: '1',
      ELECTRON_RENDERER_URL: '',
    },
  });
  const log = () => readFileSync(join(root, 'logs/main.log'), 'utf8');
  try {
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    const cancelled = await app.evaluate(
      ({ app, BrowserWindow }) =>
        new Promise<boolean>((resolve) => {
          BrowserWindow.getAllWindows()[0].once('close', (event) => {
            event.preventDefault();
            setImmediate(() => resolve(true));
          });
          app.quit();
        }),
    );
    expect(cancelled).toBe(true);
    const projects = await page.evaluate(async () => {
      const api: Api = window.api;
      await api.invoke('onboarding:state', undefined);
      return api.invoke('project:list', undefined);
    });
    expect(projects).toEqual([]);
    if (process.platform === 'darwin') {
      // Closing the last window without quitting must keep Dock reopening functional.
      await page.close();
      const reopened = app.waitForEvent('window');
      await app.evaluate(({ app }) => app.emit('activate', {}, false));
      const next = await reopened;
      await next.waitForLoadState('domcontentloaded');
      expect(
        await next.evaluate(() => window.api.invoke('project:list', undefined)),
      ).toEqual([]);
    }
    expect(log()).not.toContain('[shutdown]');
  } finally {
    await app.close();
    const output = log();
    rmSync(root, { recursive: true, force: true });
    expect(output).not.toContain('driver has already been destroyed');
    expect(
      output.match(/agents interrupted \+ process trees torn down/g),
    ).toHaveLength(1);
  }
});
