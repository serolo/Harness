// Private reference driver. Report only fixed facts, never Playwright messages,
// subprocess output, renderer text or the ephemeral debugger endpoints.
import { execFile } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { _electron } from 'playwright';
import { scenarios } from './scenarios.mjs';
import {
  createOwnedProcessTracker,
  observeResumeProcesses,
  waitForOwnedProcessTreeExit,
  terminateTrackedOwnedProcesses,
} from '../tauri-dev-shell.mjs';
import { bootstrap, checkout, createElectronFixture } from './fixtures.mjs';

const startupMs = 15000;
const stepMs = 6000;
const exec = promisify(execFile);
const branch = 'feature/tauri-dev-shell';

function requireFact(checked) {
  if (checked !== true) throw new Error('electron-observation');
}

export function assertListeners(output) {
  const [pid, ...lines] = output
    .trim()
    .split('\n')
    .filter((line) => !/^f[0-9]+$/.test(line));
  requireFact(
    /^p[1-9]\d*$/.test(pid) && lines.length === 2 && new Set(lines).size === 2,
  );
  for (const line of lines) {
    const match = /^n127\.0\.0\.1:([1-9]\d{0,4})$/.exec(line);
    requireFact(
      !!match && Number(match[1]) >= 1024 && Number(match[1]) <= 65535,
    );
  }
}

async function listeners(child, env) {
  const { stdout } = await exec(
    '/usr/sbin/lsof',
    ['-anP', '-p', String(child.pid), '-iTCP', '-sTCP:LISTEN', '-Fn'],
    { timeout: 3000, maxBuffer: 4096, env },
  );
  requireFact(stdout.startsWith('p' + child.pid + '\n'));
  assertListeners(stdout);
  return stdout
    .split('\n')
    .filter((line) => line.startsWith('n'))
    .sort()
    .join('\n');
}

// An absent PID alone does not prove a debugger socket was closed.
async function verifyClosed(ports, env) {
  const numbers = ports.split('\n').map((line) => line.split(':')[1]);
  const result = await exec(
    '/usr/sbin/lsof',
    ['-anP', '-iTCP:' + numbers.join(','), '-sTCP:LISTEN', '-Fn'],
    { timeout: 3000, maxBuffer: 4096, env },
  ).then(
    () => false,
    (error) => error.code === 1 && error.stdout === '' && error.stderr === '',
  );
  requireFact(result);
}

export function assertElectronProof(proof) {
  const keys = ['local', 'isolated', 'mock', 'offline', 'pricingBlocked'];
  requireFact(
    Object.keys(proof).length === keys.length + 1 &&
      proof.windows === 1 &&
      keys.every((key) => Object.hasOwn(proof, key) && proof[key] === true),
  );
}

async function proveReady(app, page, fixture) {
  const url = pathToFileURL(join(checkout, 'out/renderer/index.html')).href;
  const proof = await app.evaluate(
    ({ app, BrowserWindow }, { profile, url }) => {
      const state = globalThis[Symbol.for('harness.workflow.offline')];
      const windows = BrowserWindow.getAllWindows();
      const web = windows[0]?.webContents;
      const prefs = web?.getLastWebPreferences();
      return {
        windows: windows.length,
        local:
          web?.getURL() === url &&
          app.getPath('userData') === profile &&
          app.getPath('sessionData') === profile,
        isolated:
          prefs?.sandbox === true &&
          prefs.contextIsolation === true &&
          prefs.nodeIntegration === false,
        offline: state?.offline === true,
        pricingBlocked: state?.pricing === 1,
      };
    },
    { profile: fixture.profile, url },
  );
  const mock = await page.evaluate(async () => {
    const api = window.api;
    if (
      window.process ||
      window.require ||
      window.ipcRenderer ||
      (await api.invoke('app:ping')) !== 'ok' ||
      (await api.invoke('pricing:getCatalog')) !== null
    )
      return false;
    const providers = await api.invoke('harness:list');
    return (
      providers.length === 2 &&
      ['claude_code', 'codex'].every((id) =>
        providers.some(
          (item) =>
            item.id === id &&
            item.detect.version === 'e2e-meta-1.0.0' &&
            item.capabilities.activityFidelity?.protocol ===
              'e2e-structured-v1',
        ),
      )
    );
  });
  assertElectronProof({ ...proof, mock });
}

async function bounded(action, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      action,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('electron-timeout')),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function closeApplication(app, timeoutMs = 5000) {
  const child = app.process();
  const deadline = Date.now() + timeoutMs;
  await bounded(app.close(), timeoutMs);
  while (child.exitCode === null && !child.signalCode && Date.now() < deadline)
    await delay(25);
  requireFact(child.exitCode === 0 && !child.signalCode);
}

// Playwright's Electron launcher installs process-global handlers even when
// embedded in another CLI. Its SIGINT handler calls process.exit(130) before
// our peer can finish. Detach only the additions from this pinned launch.
function captureSignalHandlers() {
  const host = new Map(
    ['SIGINT', 'SIGTERM', 'SIGHUP'].map((signal) => [
      signal,
      new Set(process.rawListeners(signal)),
    ]),
  );
  return () => {
    for (const [signal, existing] of host) {
      const matches = process
        .rawListeners(signal)
        .filter(
          (listener) =>
            !existing.has(listener) &&
            listener.name === signal.toLowerCase() + 'Handler' &&
            Function.prototype.toString
              .call(listener)
              .includes('gracefullyCloseAll()'),
        );
      if (matches.length !== 1) return false;
      process.off(signal, matches[0]);
    }
    return true;
  };
}

// Subscribe *before* Playwright's launcher so failures while negotiating CDP
// remain supervised. Never adopt an unrelated spawn or a PID from a file.
function supervise(launcher) {
  const children = channel('child_process');
  const detachLauncherHandlers = captureSignalHandlers();
  let owned, tracker, drained, monitor;
  let failed = false;
  let stop = false;
  const observe = ({ process: child }) =>
    child.once('spawn', () => {
      if (child.spawnfile !== launcher) return;
      if (owned) {
        failed = true;
        return;
      }
      owned = child;
      if (!detachLauncherHandlers()) failed = true;
      let bytes = 0;
      for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', (chunk) => {
          bytes += chunk.length;
          if (bytes > 4 * 1024 * 1024) failed = true;
        });
      }
      drained = new Promise((resolve) => child.once('close', resolve));
      tracker = createOwnedProcessTracker(child.pid);
      monitor = (async () => {
        while (!stop && child.exitCode === null && !child.signalCode) {
          await observeResumeProcesses(tracker);
          if (!tracker.identities.size) failed = true;
          await delay(125);
        }
      })().catch(() => {
        failed = true;
      });
    });
  children.subscribe(observe);
  const unsubscribe = () => children.unsubscribe(observe);
  return {
    unsubscribe,
    alive: (child) =>
      !!owned &&
      owned === child &&
      !failed &&
      owned.exitCode === null &&
      !owned.signalCode,
    async finish() {
      unsubscribe();
      stop = true;
      await monitor;
      if (!owned) return true;
      let graceful = true;
      try {
        await waitForOwnedProcessTreeExit(tracker, 2000);
      } catch {
        graceful = false;
        // Only a dedicated Playwright process group may be terminated.
        requireFact(
          tracker.processGroupIds.size === 1 &&
            tracker.processGroupIds.has(owned.pid),
        );
        await terminateTrackedOwnedProcesses(tracker);
      }
      await bounded(drained, 2000);
      return graceful && !failed && tracker.identities.size > 0;
    },
  };
}

async function selectWorkspace(page) {
  const project = page.locator(
    '[data-testid=project-group][data-project-id=dev-project]',
  );
  await project.getByText('Electron Development', { exact: true }).waitFor();
  const workspace = project.locator(
    '[data-testid=workspace-item][data-workspace-id=dev-workspace]',
  );
  await workspace.getByTestId('workspace-pinned-icon').waitFor();
  await workspace
    .getByRole('button', { name: /Development/ })
    .first()
    .click();
  await workspace.locator('button[aria-current=true]').waitFor();
  await page
    .getByTestId('workspace-title')
    .filter({ hasText: /^Development$/ })
    .waitFor();
  requireFact(
    await page.evaluate(async (branch) => {
      const row = await window.api.invoke('workspace:get', {
        id: 'dev-workspace',
      });
      return (
        row?.projectId === 'dev-project' &&
        row.isPinned &&
        row.branch === branch
      );
    }, branch),
  );
}

async function enabled(locator) {
  await locator.waitFor();
  requireFact(await locator.isEnabled());
}

async function verifyChanges(page, changed) {
  const panel = page.getByTestId('diff-panel');
  await panel.getByRole('tab', { name: /^Changes/ }).click();
  const workbench = panel.getByTestId('git-workbench');
  const lists = workbench.getByTestId('git-change-lists');
  await lists.getByTestId('git-staged-section').waitFor();
  await lists.getByTestId('git-unstaged-section').waitFor();
  requireFact(
    await page.evaluate(
      async ({ changed, branch }) => {
        const data = await window.api.invoke('git:workingChanges', {
          workspaceId: 'dev-workspace',
        });
        return (
          data.branch === branch &&
          data.staged.length === 0 &&
          data.unstaged.length === (changed ? 1 : 0) &&
          (!changed ||
            (data.unstaged[0].path === 'README.md' &&
              data.unstaged[0].change === 'modified'))
        );
      },
      { changed, branch },
    ),
  );
  if (changed)
    await lists
      .getByTestId('git-file-unstaged-README.md')
      .locator('[aria-label=modified]')
      .waitFor();
  await panel
    .getByRole('tab', { name: changed ? /^Changes\s*1$/ : /^Changes\s*0$/ })
    .waitFor();
  requireFact(
    (await lists.locator('[data-testid^="git-file-staged-"]').count()) === 0 &&
      (await lists.locator('[data-testid^="git-file-unstaged-"]').count()) ===
        (changed ? 1 : 0) &&
      (await panel.getByRole('alert').count()) === 0,
  );
}

async function settings(page, record) {
  const id = (name) => page.getByTestId(name);
  await id('open-settings').click();
  await id('settings-nav-agents').click();
  await id('agent-tab-claude_code').click();
  await enabled(id('agent-auth-cli'));
  await enabled(id('agent-auth-api_key'));
  record('agents', 'cli-and-key');
  await id('settings-nav-environment').click();
  await enabled(id('run-script-editor').getByTestId('env-add'));
  await enabled(id('run-script-editor').getByTestId('mcp-add'));
  record('environment', 'editable');
  await id('settings-nav-integrations').click();
  await enabled(
    id('settings-section-integrations').getByTestId('jira-auth-refresh'),
  );
  record('integrations', 'managed');
  await id('settings-nav-appearance').click();
  const control = id('setting-input-appearance.theme');
  await control.waitFor();
  requireFact((await control.inputValue()) !== 'light');
  const counter = await page.evaluateHandle(() => {
    let count = 0;
    const off = window.api.on('settings:changed', () => count++);
    return { count: () => count, off };
  });
  try {
    await control.selectOption('light');
    await page.waitForFunction(
      (c) =>
        document.documentElement.dataset.theme === 'light' && c.count() >= 1,
      counter,
    );
    requireFact(
      await page.evaluate(
        async () =>
          (await window.api.invoke('settings:getEffective')).appearance
            .theme === 'light',
      ),
    );
    await id('settings-close').click();
    requireFact(await counter.evaluate((c) => c.count() === 1));
  } finally {
    await counter.evaluate((c) => c.off());
    await counter.dispose();
  }
  await page.reload();
  await page.waitForFunction(
    () => document.documentElement.dataset.theme === 'light',
  );
  await id('open-settings').click();
  await id('settings-nav-appearance').click();
  requireFact((await control.inputValue()) === 'light');
  await id('settings-close').click();
  record('theme', 'persisted-once');
}

async function scriptedTurn(page) {
  const prompt = 'Synthetic comparison';
  const tab = page.getByTestId('chat-tab');
  const composer = page.getByTestId('composer-input');
  await selectWorkspace(page);
  await tab.waitFor();
  await composer.waitFor();
  requireFact(
    (await tab.getAttribute('aria-selected')) === 'true' &&
      (await composer.isEditable()),
  );
  await enabled(page.getByTestId('composer-model'));
  await composer.fill(prompt);
  await page.getByTestId('composer-send').click();
  const verify = async () => {
    await tab.filter({ hasText: prompt }).waitFor();
    const turn = page
      .getByTestId('chat-scroll')
      .locator('[data-testid=turn][data-status=completed]');
    await turn.getByText(prompt, { exact: true }).waitFor();
    await turn.getByText(/^Working on:/).waitFor();
    requireFact(
      await page.evaluate(async (prompt) => {
        const api = window.api;
        const { turns } = await api.invoke('chat:history', {
          workspaceId: 'dev-workspace',
        });
        const tabs = await api.invoke('chat:contexts:list', {
          workspaceId: 'dev-workspace',
        });
        return (
          tabs.length === 1 &&
          turns.length === 1 &&
          turns[0].status === 'completed' &&
          turns[0].events.filter(
            ({ event }) =>
              event.kind === 'user_message' && event.text === prompt,
          ).length === 1 &&
          // Successful turn_end is recorded on the turn row, not in
          // its events. These are the scripted E2E provider's usage values.
          turns[0].inputTokens === 12 &&
          turns[0].outputTokens === 34 &&
          turns[0].contextId === tabs[0].id &&
          tabs[0].label === prompt &&
          turns[0].events.filter(
            ({ event }) =>
              event.kind === 'text' && event.delta.startsWith('Working on: '),
          ).length === 1
        );
      }, prompt),
    );
  };
  await verify();
  await page.reload();
  await selectWorkspace(page);
  await verify();
}

async function workflow(page, fixture, signal) {
  const id = (name) => page.getByTestId(name);
  const records = [];
  const record = (step, outcome) => {
    signal.throwIfAborted();
    records.push({ id: fixture + '.' + step, outcome });
  };
  try {
    await page.bringToFront();
    await selectWorkspace(page);
    await id('new-chat-workspace-context')
      .getByText(branch, { exact: true })
      .waitFor();
    record('workspace', 'selected');
    await id('right-tool-files').click();
    await id('workspace-file-tree')
      .getByRole('button', { name: 'README.md', exact: true })
      .waitFor();
    record('files', 'readme');
    await verifyChanges(page, fixture === 'changed');
    record('changes', fixture === 'changed' ? 'modified' : 'clean');
    if (fixture === 'changed') return records;

    await enabled(id('right-tool-browser'));
    await enabled(id('right-tool-terminal'));
    record('toolbar', 'browser-terminal');
    await id('github-pr-error')
      .filter({ hasText: /no GitHub account connected/i })
      .waitFor();
    record('github', 'disconnected');
    await id('add-project-button').click();
    const menu = id('add-project');
    await enabled(menu.getByRole('button', { name: /Add local repo/ }));
    await enabled(menu.getByRole('button', { name: /Clone URL/ }));
    await id('add-project-button').click();
    record('project', 'menu-only');

    await id('project-new-workspace').click();
    const dialog = id('new-workspace-dialog');
    await dialog
      .getByTestId('branch-item')
      .filter({ hasText: /\bmain\b/ })
      .click();
    await page.waitForFunction(() =>
      [
        'workspace-name-input',
        'worktree-name-input',
        'branch-name-input',
      ].every((id) =>
        document
          .querySelector(
            '[data-testid=new-workspace-dialog] [data-testid="' + id + '"]',
          )
          ?.value?.trim(),
      ),
    );
    const submit = dialog.getByTestId('create-workspace-submit');
    record(
      'branch',
      !(await submit.isVisible())
        ? 'unverified'
        : (await submit.isEnabled())
          ? 'create-enabled'
          : 'broken',
    );
    await enabled(dialog.getByTestId('location-project'));
    await enabled(dialog.getByTestId('location-worktree'));
    record('location', 'both');
    await enabled(dialog.getByTestId('source-tab-pr'));
    record('prs', 'offered');
    await enabled(dialog.getByTestId('source-tab-issue'));
    record('issues', 'offered');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await id('open-usage').click();
    const overview = (panel) =>
      id(panel)
        .getByTestId('analytics-dashboard')
        .getByRole('status')
        .filter({ hasText: 'Analytics overview loaded' })
        .waitFor();
    await overview('usage-panel');
    record('usage', 'loaded');
    await id('usage-panel')
      .getByRole('button', { name: 'Close usage' })
      .click();
    await id('open-workspace-metrics').click();
    await overview('workspace-metrics-panel');
    record('metrics', 'loaded');
    await id('open-workspace-metrics').click();
    await settings(page, record);
    await scriptedTurn(page);
    record('chat', 'completed-reloaded');
    return records;
  } catch {
    signal.throwIfAborted();
    // Stop acting on an uncertain surface. Keep already witnessed rows
    // and explicitly mark the remaining reference steps inconclusive.
    const expected = scenarios.filter((row) => row.fixture === fixture);
    return records.concat(
      expected
        .slice(records.length)
        .map(({ id }) => ({ id, outcome: 'unverified' })),
    );
  }
}

export async function openElectron(
  fixture,
  signal = new AbortController().signal,
) {
  signal.throwIfAborted();
  const data = await createElectronFixture(fixture);
  const supervisor = supervise(data.launcher);
  let app, page, ports, closing;
  const alive = () =>
    !!app && supervisor.alive(app.process()) && !page?.isClosed();
  const shutdown = async () => {
    signal.removeEventListener('abort', abort);
    let graceful = true;
    if (app) {
      try {
        await closeApplication(app);
      } catch {
        graceful = false;
      }
    }
    const clean = await supervisor.finish();
    try {
      await data.verify();
      if (ports) await verifyClosed(ports, data.env);
      requireFact(graceful && clean);
    } finally {
      await data.dispose();
    }
  };
  const close = () =>
    (closing ??= shutdown().catch(() => {
      throw new Error('cleanup');
    }));
  const abort = () => {
    void close().catch(() => {});
  };
  let stage = 'launch';
  try {
    await data.verify();
    signal.throwIfAborted();
    app = await _electron.launch({
      executablePath: data.launcher,
      cwd: checkout,
      env: data.env,
      args: [
        bootstrap,
        '--user-data-dir=' + data.profile,
        '--use-mock-keychain',
        '--disable-background-networking',
        '--no-proxy-server',
        '--disable-breakpad',
        '--host-resolver-rules=MAP * ~NOTFOUND',
      ],
      timeout: startupMs,
    });
    supervisor.unsubscribe();
    signal.addEventListener('abort', abort, { once: true });
    signal.throwIfAborted();
    stage = 'readiness';
    requireFact(alive());
    ports = await listeners(app.process(), data.env);
    page = await app.firstWindow({ timeout: startupMs });
    page.setDefaultTimeout(stepMs);
    await page.waitForLoadState('domcontentloaded');
    await page.getByTestId('project-group').waitFor();
    await page.reload();
    await page.getByTestId('project-group').waitFor();
    await bounded(proveReady(app, page, data), stepMs);
    await data.verify();
    return {
      pid: app.process().pid,
      alive,
      close,
      async run() {
        signal.throwIfAborted();
        requireFact(alive());
        const records = await workflow(page, fixture, signal);
        requireFact(
          alive() &&
            app.windows().length === 1 &&
            ports === (await listeners(app.process(), data.env)),
        );
        await bounded(proveReady(app, page, data), stepMs);
        return records;
      },
    };
  } catch {
    try {
      await close();
    } catch {
      throw new Error('cleanup');
    }
    throw new Error('electron-' + stage);
  }
}
