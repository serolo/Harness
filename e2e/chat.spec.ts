import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

// End-to-end chat turn against the MockHarness (AGENTAPP_E2E=1 forces the mock, so no
// real `claude` CLI is needed — plan Task 9 / DoD). Drives the real cross-process IPC:
// create a project + workspace, stream a turn over `turn:start` (assert `started` +
// events + terminal), then reconstruct the transcript via `chat:history` (proves the
// turns/events persistence round-trips). Mirrors the window.api-level style of ipc.spec.ts.

const here = dirname(fileURLToPath(import.meta.url));

let app: ElectronApplication;
let page: Page;
let userDataDir: string;
let repoDir: string;

/** Init a throwaway git repo with one commit so a workspace worktree can branch off it. */
function initRepo(dir: string): void {
  const git = (args: string[]): void => {
    execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore' });
  };
  execFileSync('git', ['init', '-b', 'main', dir], { stdio: 'ignore' });
  git(['config', 'user.email', 'e2e@example.com']);
  git(['config', 'user.name', 'E2E']);
  writeFileSync(join(dir, 'README.md'), '# demo\n', 'utf8');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'nested.ts'), 'export const nested = true;\n');
  git(['add', '.']);
  git(['commit', '-m', 'initial']);
}

test.beforeAll(async () => {
  userDataDir = mkdtempSync(join(tmpdir(), 'harness-e2e-chat-'));
  repoDir = mkdtempSync(join(tmpdir(), 'harness-e2e-repo-'));
  initRepo(repoDir);
  writeFileSync(
    join(userDataDir, 'onboarding.json'),
    JSON.stringify({ version: 3, acknowledged: true }),
  );

  app = await electron.launch({
    args: [
      join(here, '..', 'out', 'main', 'index.js'),
      `--user-data-dir=${userDataDir}`,
    ],
    env: {
      ...process.env,
      AGENTAPP_USER_DATA: userDataDir,
      AGENTAPP_E2E: '1', // forces the MockHarness
    },
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
});

test.afterAll(async () => {
  await app?.close();
  if (userDataDir) rmSync(userDataDir, { recursive: true, force: true });
  if (repoDir) rmSync(repoDir, { recursive: true, force: true });
});

test('send a prompt → tokens stream → turn ends → history reconstructs', async () => {
  const result = await page.evaluate(async (localPath: string) => {
    interface Api {
      invoke(ch: string, req?: unknown): Promise<unknown>;
      stream(
        ch: string,
        arg: unknown,
        onChunk: (c: unknown) => void,
        opts: { id: string },
      ): Promise<void>;
    }
    const api = (window as unknown as { api: Api }).api;

    // 1. Register the project + create a workspace (Phase 1 flows).
    const projects = (await api.invoke('project:list')) as {
      id: string;
      repoPath: string;
    }[];
    const project =
      projects.find((candidate) => candidate.repoPath === localPath) ??
      ((await api.invoke('project:add', { localPath })) as {
        id: string;
        repoPath: string;
      });
    let workspaceId = '';
    await api.stream(
      'workspace:create',
      { projectId: project.id },
      (c) => {
        const frame = c as { kind: string; workspace?: { id: string } };
        if (frame.kind === 'created' && frame.workspace) {
          workspaceId = frame.workspace.id;
        }
      },
      { id: crypto.randomUUID() },
    );
    const contexts = (await api.invoke('chat:contexts:list', {
      workspaceId,
    })) as { id: string }[];
    const contextId = contexts[0]?.id;
    if (!contextId) throw new Error('default chat context was not created');

    // 2. Stream a turn.
    const streamed: string[] = [];
    let started = false;
    let sawTurnEnd = false;
    let sawTodoUpdate = false;
    await api.stream(
      'turn:start',
      { workspaceId, contextId, prompt: 'hello agent', attachments: [] },
      (c) => {
        const frame = c as {
          kind: string;
          event?: { kind: string; delta?: string };
        };
        if (frame.kind === 'started') started = true;
        else if (frame.kind === 'event' && frame.event) {
          if (frame.event.kind === 'text' && frame.event.delta) {
            streamed.push(frame.event.delta);
          }
          if (frame.event.kind === 'turn_end') sawTurnEnd = true;
          if (frame.event.kind === 'todo_update') sawTodoUpdate = true;
        }
      },
      { id: crypto.randomUUID() },
    );

    // 3. Reconstruct from persistence.
    const history = (await api.invoke('chat:history', { workspaceId })) as {
      turns: { status: string; events: { event: { kind: string } }[] }[];
    };

    return {
      workspaceId,
      started,
      streamedText: streamed.join(''),
      sawTurnEnd,
      sawTodoUpdate,
      turnCount: history.turns.length,
      lastStatus: history.turns[history.turns.length - 1]?.status,
      historyHasText: history.turns.some((t) =>
        t.events.some((e) => e.event.kind === 'text'),
      ),
    };
  }, repoDir);

  expect(result.workspaceId).not.toBe('');
  expect(result.started).toBe(true);
  expect(result.streamedText.length).toBeGreaterThan(0);
  expect(result.sawTurnEnd).toBe(true);
  expect(result.sawTodoUpdate).toBe(true);
  // Persistence round-trip: exactly one turn, completed, with text reconstructed.
  expect(result.turnCount).toBe(1);
  expect(result.lastStatus).toBe('completed');
  expect(result.historyHasText).toBe(true);

  await expect
    .poll(() =>
      page.evaluate(async (workspaceId: string) => {
        const api = (
          window as unknown as {
            api: {
              invoke(
                ch: string,
                req?: unknown,
              ): Promise<{
                turns: { events: { event: { kind: string } }[] }[];
              }>;
            };
          }
        ).api;
        const history = await api.invoke('chat:history', { workspaceId });
        return history.turns.flatMap((turn) =>
          turn.events.map((event) => event.event.kind),
        );
      }, result.workspaceId),
    )
    .toContain('todo_update');

  // Completed turns retain the persisted provider events for reconstruction,
  // but their transient live-state checklist disappears from the transcript.
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  const workspace = page.locator(
    `[data-testid="workspace-item"][data-workspace-id="${result.workspaceId}"]`,
  );
  await expect(workspace).toBeVisible();
  await workspace.click();
  await expect(page.getByTestId('turn-divider')).toHaveAttribute(
    'data-status',
    'completed',
  );
  await expect(page.getByTestId('todo-list')).toHaveCount(0);

  const chatScroll = page.getByTestId('chat-scroll');
  // Give the reconstructed turn enough history above it to scroll on any window size.
  await page.getByTestId('transcript').evaluate((element) => {
    element.style.paddingTop = '200vh';
  });
  const scrollAndMeasure = async (fraction: number) =>
    chatScroll.evaluate((element, position) => {
      const range = element.scrollHeight - element.clientHeight;
      element.scrollTop = range * position;
      const composer = element.querySelector('[data-testid="composer"]')!;
      const turn = element.querySelector('[data-testid="turn-divider"]')!;
      return {
        scrollTop: element.scrollTop,
        range,
        footerOffset:
          element.getBoundingClientRect().bottom -
          composer.getBoundingClientRect().bottom,
        turnClearance:
          composer.getBoundingClientRect().top -
          turn.getBoundingClientRect().bottom,
      };
    }, fraction);

  for (const fraction of [0, 0.5, 1]) {
    const position = await scrollAndMeasure(fraction);
    expect(position.range).toBeGreaterThan(0);
    expect(
      Math.abs(position.scrollTop - position.range * fraction),
    ).toBeLessThan(2);
    expect(Math.abs(position.footerOffset)).toBeLessThan(2);
    if (fraction === 1) expect(position.turnClearance).toBeGreaterThan(0);
  }
});

test('inserts a nested workspace file from the @ mention browser', async () => {
  const workspaceId = await page.evaluate(async (localPath: string) => {
    interface Api {
      invoke(ch: string, req?: unknown): Promise<unknown>;
      stream(
        ch: string,
        arg: unknown,
        onChunk: (c: unknown) => void,
        opts: { id: string },
      ): Promise<void>;
    }
    const api = (window as unknown as { api: Api }).api;
    const projects = (await api.invoke('project:list')) as {
      id: string;
      repoPath: string;
    }[];
    const project =
      projects.find((candidate) => candidate.repoPath === localPath) ??
      ((await api.invoke('project:add', { localPath })) as {
        id: string;
        repoPath: string;
      });
    let createdWorkspaceId = '';
    await api.stream(
      'workspace:create',
      { projectId: project.id, name: 'mention-e2e' },
      (chunk) => {
        const frame = chunk as { kind: string; workspace?: { id: string } };
        if (frame.kind === 'created') {
          createdWorkspaceId = frame.workspace?.id ?? '';
        }
      },
      { id: crypto.randomUUID() },
    );
    return createdWorkspaceId;
  }, repoDir);

  expect(workspaceId).not.toBe('');
  await page.reload();
  await page.waitForLoadState('domcontentloaded');

  const workspace = page.locator(
    `[data-testid="workspace-item"][data-workspace-id="${workspaceId}"]`,
  );
  await expect(workspace).toBeVisible();
  await workspace.click();

  const composer = page.getByTestId('composer-input');
  await expect(composer).toBeVisible();
  await composer.fill('@');
  await page.getByTestId('file-mention-option-src').click();
  await expect(composer).toHaveValue('@src/');
  await page.getByTestId('file-mention-option-src/nested.ts').click();
  await expect(composer).toHaveValue('@src/nested.ts ');
});
