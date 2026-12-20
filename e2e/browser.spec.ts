import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, _electron as electron } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));

test('shared browser validates the visible page and proposes a reusable path', async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'harness-browser-e2e-'));
  const repoDir = mkdtempSync(join(tmpdir(), 'harness-browser-repo-'));
  execFileSync('git', ['init', '-b', 'main', repoDir], { stdio: 'ignore' });
  execFileSync('git', [
    '-C',
    repoDir,
    'config',
    'user.email',
    'e2e@example.com',
  ]);
  execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'E2E']);
  writeFileSync(join(repoDir, 'README.md'), '# browser\n');
  mkdirSync(join(repoDir, '.harness'));
  writeFileSync(
    join(repoDir, '.harness', 'settings.toml'),
    '[knowledge]\nenabled = true\n',
  );
  execFileSync('git', ['-C', repoDir, 'add', '.']);
  execFileSync('git', ['-C', repoDir, 'commit', '-m', 'initial'], {
    stdio: 'ignore',
  });
  writeFileSync(
    join(userDataDir, 'onboarding.json'),
    JSON.stringify({ version: 3, acknowledged: true }),
  );

  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><title>Checkout</title>
      <h1>Checkout</h1>
      <button data-testid="preview-cart" id="preview">Preview cart</button>
      <input type="password" autocomplete="current-password" id="login" data-testid="login-key">
      <button id="sign-in" data-testid="sign-in">Sign in</button>
      <label>Item <input id="item" data-testid="order-item"></label>
      <button id="submit" data-testid="submit-order">Submit order</button><p></p>
      <script>
        const login = document.querySelector('#login');
        let valid = false;
        login.oninput = () => { valid = login.value.startsWith('fixture-login-'); };
        document.querySelector('#sign-in').onclick = () => {
          if (valid) document.querySelector('p').textContent = 'Signed in';
        };
        document.querySelector('#submit').onclick = () => {
          if (document.querySelector('#item').value !== 'fixture-value') return;
          document.querySelector('p').textContent = 'Order placed';
          history.pushState({}, '', '/orders/12345?test=hidden#private');
        }
      </script>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No HTTP port');
  const origin = 'http://127.0.0.1:' + address.port;
  const app = await electron.launch({
    args: [
      join(here, '..', 'out', 'main', 'index.js'),
      `--user-data-dir=${userDataDir}`,
    ],
    env: {
      ...process.env,
      AGENTAPP_USER_DATA: userDataDir,
      AGENTAPP_E2E: '1',
    },
  });
  try {
    const page = await app.firstWindow();
    const hasGuest = () =>
      app.evaluate(
        ({ webContents }, base) =>
          webContents
            .getAllWebContents()
            .some((wc) => wc.getURL().startsWith(base)),
        origin,
      );
    await page.waitForLoadState('domcontentloaded');
    const result = await page.evaluate(async (localPath: string) => {
      const api = (
        window as unknown as {
          api: {
            invoke(channel: string, request?: unknown): Promise<unknown>;
            stream(
              channel: string,
              request: unknown,
              onChunk: (chunk: unknown) => void,
              options: { id: string },
            ): Promise<void>;
          };
        }
      ).api;
      const project = (await api.invoke('project:add', { localPath })) as {
        id: string;
      };
      let workspaceId = '';
      await api.stream(
        'workspace:create',
        { projectId: project.id, name: 'browser-e2e' },
        (chunk) => {
          const frame = chunk as { kind: string; workspace?: { id: string } };
          if (frame.kind === 'created') workspaceId = frame.workspace?.id ?? '';
        },
        { id: crypto.randomUUID() },
      );
      return { workspaceId, projectId: project.id };
    }, repoDir);

    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page
      .locator(
        `[data-testid="workspace-item"][data-workspace-id="${result.workspaceId}"]`,
      )
      .click();
    // The first browser action in an ordinary turn must open the workbench
    // and complete the whole scenario without any previous panel interaction.
    await expect(page.getByTestId('browser-panel')).toHaveCount(0);
    await page
      .getByTestId('composer-input')
      .fill('E2E_VALIDATE_BROWSER ' + origin + '/checkout');
    await page.getByTestId('composer-send').click();
    const passed = page.getByText('Browser scenario passed', { exact: true });
    await expect(passed.first()).toBeVisible({ timeout: 20000 });
    const bar = page.getByLabel('Browser address');
    await expect(bar).toHaveValue(origin + '/orders/12345');
    await page.getByTestId('close-right-pane').click();
    await expect(page.getByTestId('browser-panel')).toHaveCount(0);
    await expect.poll(hasGuest).toBe(false);

    await page.getByTestId('right-tool-browser').click();
    await bar.fill('file:///invalid');
    await bar.press('Enter');
    await expect(page.getByTestId('browser-panel')).toContainText('HTTP');
    await bar.fill(origin + '/checkout?test=hidden#private');
    await bar.press('Enter');
    const pause = page.getByRole('button', { name: 'Pause sharing' });
    const resume = page.getByRole('button', { name: 'Resume sharing' });
    const shared = page
      .getByTestId('browser-panel')
      .getByRole('status')
      .filter({ hasText: 'Shared with this chat.' });
    await expect(shared).toBeVisible();
    await expect
      .poll(() =>
        app.evaluate(
          ({ webContents }, base) =>
            webContents
              .getAllWebContents()
              .find((wc) => wc.getURL().startsWith(base))
              ?.executeJavaScript(
                'typeof window.api + ":" + typeof process + ":" + typeof require',
              ),
          origin,
        ),
      )
      .toBe('undefined:undefined:undefined');

    // A trusted native click should join the same path as later MCP interactions.
    await app.evaluate(async ({ webContents }, base) => {
      const guest = webContents
        .getAllWebContents()
        .find((wc) => wc.getURL().startsWith(base));
      if (!guest) throw new Error('No embedded page');
      const { x, y } = (await guest.executeJavaScript(
        'document.getElementById("preview").getBoundingClientRect().toJSON()',
      )) as { x: number; y: number };
      guest.focus();
      for (const type of ['mouseDown', 'mouseUp'] as const) {
        guest.sendInputEvent({
          type,
          x: Math.round(x + 6),
          y: Math.round(y + 6),
          button: 'left',
          clickCount: 1,
        });
      }
    }, origin);
    await expect(
      page.getByRole('button', { name: 'Review steps' }),
    ).toContainText('2 steps');
    await page.getByTestId('composer-input').fill('E2E_VALIDATE_BROWSER');
    await page.getByTestId('composer-send').click();
    await expect(passed).toHaveCount(2, { timeout: 15000 });
    await expect(bar).toHaveValue(origin + '/orders/12345');
    await page.getByRole('button', { name: 'Review steps' }).click();
    const panel = page.getByTestId('browser-panel');
    await expect(panel).toContainText('Check visible text — passed');
    await expect(panel).toContainText('Visit /orders/:id');
    await page.getByLabel('Validation title').fill('Checkout regression');
    await page.getByLabel('Notes (optional)').fill('Verify order confirmation');
    await page.getByRole('button', { name: 'Propose to Knowledge' }).click();
    await expect(panel).toContainText('Pending review');
    const wiki = await page.evaluate(async (projectId) => {
      const api = (
        window as unknown as {
          api: { invoke(channel: string, req: unknown): Promise<unknown> };
        }
      ).api;
      const proposals = (await api.invoke('knowledge:listProposals', {
        projectId,
      })) as {
        id: string;
        status: string;
        operations: { content: string }[];
      }[];
      const proposal = proposals[0];
      const search = async () =>
        (await api.invoke('knowledge:search', {
          projectId,
          query: 'regression',
        })) as { path: string }[];
      const before = await search();
      await api.invoke('knowledge:acceptProposal', {
        projectId,
        proposalId: proposal.id,
      });
      return { proposal, before, after: await search() };
    }, result.projectId);
    expect(wiki.proposal.status).toBe('pending_review');
    expect(wiki.before).toHaveLength(0);
    expect(wiki.after[0].path).toMatch(/^validation\//);
    const content = wiki.proposal.operations[0].content;
    expect(content).toMatch(
      /preview-cart[\s\S]*sign-in[\s\S]*order-item[\s\S]*submit-order/,
    );
    expect(content).toContain('Verify order confirmation');
    expect(content).not.toMatch(
      /fixture-value|fixture-login-|login-key|hidden|private|12345|127\.0\.0\.1/,
    );

    await page.getByRole('button', { name: 'Back to page' }).click();
    await expect(shared).toBeVisible();
    await pause.click();
    await expect(resume).toBeEnabled();
    await panel.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(bar).toHaveValue(origin + '/checkout');
    await panel.getByRole('button', { name: 'Forward' }).click();
    await expect(bar).toHaveValue(origin + '/orders/12345');
    await expect(shared).toBeHidden();
    await resume.click();
    await expect(shared).toBeVisible();

    // Changing the global browser preference must tear down the native page,
    // even while the settings overlay has temporarily hidden it.
    const browserTool = page.getByTestId('right-tool-browser');
    const disableBrowser = page.getByRole('switch', {
      name: 'Disable built-in browser',
    });
    await page.getByTestId('open-settings').click();
    await page.getByTestId('settings-search').fill('browser');
    await page.getByTestId('settings-nav-agents').click();
    await expect(disableBrowser).not.toBeChecked();
    await disableBrowser.click();
    await expect(disableBrowser).toBeChecked();
    await expect(panel).toHaveCount(0);
    await expect(browserTool).toHaveCount(0);
    await expect.poll(hasGuest).toBe(false);

    await page.reload();
    await page.getByTestId('open-settings').click();
    await page.getByTestId('settings-search').fill('chrome');
    await page.getByTestId('settings-nav-agents').click();
    await expect(disableBrowser).toBeChecked();
    await expect(browserTool).toHaveCount(0);
    await disableBrowser.press('Space');
    await expect(disableBrowser).not.toBeChecked();
    await page.getByTestId('settings-close').click();
    await expect(browserTool).toBeVisible();
    await expect(panel).toHaveCount(0);
  } finally {
    server.close();
    await app.close();
    rmSync(userDataDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  }
});
