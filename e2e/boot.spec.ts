import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
} from '@playwright/test';

// ESM module (package.json `"type": "module"`) — derive __dirname from import.meta.
const here = dirname(fileURLToPath(import.meta.url));

// Phase 0 DoD boot check: launch the BUILT Electron app and assert the hardened
// renderer completes the IPC round trip AND that no Node/ipcRenderer globals leak
// into the page. This is the end-to-end proof the unit tests structurally cannot
// give (contextBridge + sandboxed CJS preload only exist in a real Electron run).
//
// Regression guard for the sandboxed-preload format bug: a `.mjs`/ESM preload
// under `sandbox: true` never loads, `window.api` stays undefined, and the
// IpcHealth indicator would be red — this test would then fail at `data-state`.

let app: ElectronApplication;
let userDataDir: string;

test.beforeAll(async () => {
  userDataDir = mkdtempSync(join(tmpdir(), 'harness-e2e-'));
  app = await electron.launch({
    args: [
      join(here, '..', 'out', 'main', 'index.js'),
      `--user-data-dir=${userDataDir}`,
    ],
    // Point the app's on-disk data at a throwaway dir (paths.ts test seam) so the
    // boot test never touches the developer's real Application Support data.
    env: {
      ...process.env,
      AGENTAPP_USER_DATA: userDataDir,
      AGENTAPP_E2E: '1',
      ELECTRON_RENDERER_URL: '',
    },
  });
});

test.afterAll(async () => {
  await app?.close();
  if (userDataDir) rmSync(userDataDir, { recursive: true, force: true });
});

test('boots, exposes window.api, and completes the IPC health round trip', async () => {
  const window = await app.firstWindow();
  await window.waitForLoadState('domcontentloaded');

  // Exercise the bridge directly. The old visual indicator is intentionally absent
  // from the production layout, but this still proves renderer → preload → main → back.
  const result = await window.evaluate(async () => {
    const api = (
      window as unknown as {
        api?: {
          invoke?: (channel: string, request: unknown) => Promise<unknown>;
        };
      }
    ).api;
    return {
      apiIsFn: typeof api?.invoke === 'function',
      pong: await api?.invoke?.('app:ping', undefined),
    };
  });
  expect(result).toEqual({ apiIsFn: true, pong: 'ok' });
});

test('does not leak ipcRenderer or Node globals into the renderer', async () => {
  const window = await app.firstWindow();
  const leaked = await window.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    return {
      ipcRenderer: w['ipcRenderer'] !== undefined,
      require: w['require'] !== undefined,
      process: w['process'] !== undefined,
    };
  });
  expect(leaked).toEqual({
    ipcRenderer: false,
    require: false,
    process: false,
  });
});

test('macOS application menu opens the update dialog below About', async () => {
  test.skip(process.platform !== 'darwin', 'macOS application menu');
  const page = await app.firstWindow();
  await page.locator('#root > *').first().waitFor({ state: 'attached' });
  const label = await app.evaluate(({ Menu, BrowserWindow }) => {
    const menu = Menu.getApplicationMenu()?.items[0].submenu;
    const item = menu?.items[1];
    if (
      menu?.items[0].role !== 'about' ||
      item?.id !== 'checkForUpdates' ||
      !item.enabled
    )
      return null;
    item.click(item, BrowserWindow.getAllWindows()[0], {});
    return item.label;
  });
  expect(label).toBe('Check for Updates…');
  await expect(page.getByTestId('update-modal')).toContainText(
    'Automatic updates are unavailable in this build',
  );
});

test('keeps the right panel close button in view with large saved widths', async () => {
  const page = await app.firstWindow();
  writeFileSync(
    join(userDataDir, 'onboarding.json'),
    JSON.stringify({ version: 3, acknowledged: true }),
  );
  await page.evaluate(() => {
    localStorage.setItem('harness.layout.leftPaneWidth', '540');
    localStorage.setItem('harness.layout.rightPaneWidth', '950');
    localStorage.setItem('harness.layout.rightPaneOpen', 'true');
  });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(1202, 800),
  );
  await page.reload();
  const close = page.getByTestId('close-right-pane');
  await expect(close).toBeVisible();
  const assertFits = async () => {
    const panes = page.getByTestId('app-panes');
    expect(await panes.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
      0,
    );
    await expect(close).toBeInViewport({ ratio: 1 });
    expect(
      await page.getByTestId('center-pane').evaluate((el) => el.clientWidth),
    ).toBeGreaterThanOrEqual(560);
  };
  await assertFits();
  for (const tool of ['git', 'terminal']) {
    await page.getByTestId('right-tool-' + tool).click();
    await assertFits();
    await close.click();
    await expect(close).toBeHidden();
  }
  await page.getByTestId('toggle-left-pane').click();
  await page.getByTestId('right-tool-git').click();
  await page.getByTestId('toggle-left-pane').click();
  await assertFits();
  expect(
    await page.evaluate(() =>
      localStorage.getItem('harness.layout.rightPaneWidth'),
    ),
  ).toBe('950');
  const right = page.getByTestId('right-pane');
  const width = await right.evaluate((el) => el.clientWidth);
  await page.getByTestId('right-resize-handle').press('ArrowRight');
  expect(await right.evaluate((el) => el.clientWidth)).toBe(width - 16);
  await assertFits();
});
