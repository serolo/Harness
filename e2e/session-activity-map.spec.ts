import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, _electron as electron } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));

test('structured activity streams, persists, and reconstructs in the selected chat', async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'harness-activity-e2e-'));
  const repoDir = mkdtempSync(join(tmpdir(), 'harness-activity-repo-'));
  execFileSync('git', ['init', '-b', 'main', repoDir], { stdio: 'ignore' });
  execFileSync('git', [
    '-C',
    repoDir,
    'config',
    'user.email',
    'e2e@example.com',
  ]);
  execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'E2E']);
  writeFileSync(join(repoDir, 'README.md'), '# activity\n');
  execFileSync('git', ['-C', repoDir, 'add', '.']);
  execFileSync('git', ['-C', repoDir, 'commit', '-m', 'initial'], {
    stdio: 'ignore',
  });
  writeFileSync(
    join(userDataDir, 'onboarding.json'),
    JSON.stringify({ version: 3, acknowledged: true }),
  );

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
        { projectId: project.id, name: 'activity-e2e' },
        (chunk) => {
          const frame = chunk as { kind: string; workspace?: { id: string } };
          if (frame.kind === 'created') workspaceId = frame.workspace?.id ?? '';
        },
        { id: crypto.randomUUID() },
      );
      return { workspaceId };
    }, repoDir);

    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page
      .locator(
        `[data-testid="workspace-item"][data-workspace-id="${result.workspaceId}"]`,
      )
      .click();
    await page.getByTestId('composer-input').fill('show activity');
    await page.getByTestId('composer-send').click();
    const liveSessionButton = page.getByTestId('right-tool-activity');
    if ((await liveSessionButton.getAttribute('aria-pressed')) !== 'true') {
      await liveSessionButton.click();
    }
    await expect(liveSessionButton).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByTestId('session-activity-agent-tab-main'),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(
      page.getByTestId('session-activity-agent-tab-e2e-worker'),
    ).toContainText('E2e Worker');
    await expect(page.getByTestId('activity-station-you')).toBeVisible();
    await expect(page.getByTestId('activity-station-model')).toHaveAttribute(
      'data-status',
      'running',
    );
    await expect(page.getByTestId('activity-station-agents')).toHaveAttribute(
      'data-status',
      'completed',
    );
    await expect(page.getByTestId('activity-station-files')).toHaveAttribute(
      'data-status',
      'running',
    );
    await expect(
      page.locator('[data-testid="activity-route"][data-direction="outbound"]'),
    ).toHaveCount(3);
    await expect(page.getByTestId('activity-station-hooks')).toHaveAttribute(
      'data-status',
      'completed',
    );
    await expect(page.getByTestId('activity-station-shell')).toHaveAttribute(
      'data-status',
      'failed',
    );
    const shellActivity = page
      .getByTestId('session-activity-feed')
      .locator('li')
      .filter({ hasText: 'Run shell command' })
      .first();
    await expect(shellActivity).toBeVisible();
    await expect(
      shellActivity.getByTestId('activity-action-icon-shell_command'),
    ).toBeVisible();
    await expect(shellActivity).toContainText('Shell');
    await expect(shellActivity).toContainText('npm test -- session-activity');
    await expect(shellActivity).toContainText('failed');
    await expect(page.getByText('1 unresolved')).toBeVisible();
    await expect(page.getByTestId('activity-station-files')).toHaveAttribute(
      'data-status',
      'completed',
    );
    await expect(page.getByTestId('context-pressure-ring')).toHaveAttribute(
      'data-tone',
      'amber',
    );
    await expect(page.getByText('Model switched')).toHaveAttribute(
      'data-active',
      'true',
    );
    await expect(page.getByText('Context compacted')).toHaveAttribute(
      'data-active',
      'true',
    );
    await expect(
      page.locator('[data-active]').filter({ hasText: 'Answer ready' }),
    ).toHaveAttribute('data-active', 'true');
    // The background agent remains active when the foreground answer becomes ready,
    // then reports its own terminal lifecycle before the provider turn finishes.
    await expect(page.getByTestId('activity-station-agents')).toHaveAttribute(
      'data-status',
      'completed',
    );
    await expect(page.getByTestId('composer-send')).toBeVisible();

    const childTab = page.getByTestId('session-activity-agent-tab-e2e-worker');
    await childTab.click();
    await expect(childTab).toHaveAttribute('aria-selected', 'true');
    const childFeed = page.getByTestId('session-activity-feed');
    await expect(childFeed).toContainText('Subagent task');
    await expect(childFeed).not.toContainText('Run shell command');
    await page.getByTestId('session-activity-agent-tab-main').click();
    await expect(
      page.getByTestId('session-activity-agent-tab-main'),
    ).toHaveAttribute('aria-selected', 'true');

    const persistedActivity = await page.evaluate(
      async (workspaceId: string) => {
        const api = (
          window as unknown as {
            api: {
              invoke(channel: string, request?: unknown): Promise<unknown>;
            };
          }
        ).api;
        const history = (await api.invoke('chat:history', { workspaceId })) as {
          turns: { events: { event: { kind: string } }[] }[];
        };
        return history.turns
          .flatMap((turn) => turn.events)
          .filter(({ event }) => event.kind === 'session_activity').length;
      },
      result.workspaceId,
    );
    expect(persistedActivity).toBeGreaterThanOrEqual(14);

    await page.getByTestId('chat-new').click();
    await expect(
      page.getByText('No recorded activity for this chat yet.'),
    ).toBeVisible();
    await page.getByTestId('chat-tab').getByRole('button').first().click();
    expect(
      await page.getByTestId('session-activity-feed').locator('li').count(),
    ).toBeGreaterThanOrEqual(8);
    await expect(
      page.getByText('Full structured activity tracing is available.'),
    ).toBeVisible();

    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page
      .locator(
        `[data-testid="workspace-item"][data-workspace-id="${result.workspaceId}"]`,
      )
      .click();
    await page.getByTestId('chat-tab').getByRole('button').first().click();
    const restoredLiveSessionButton = page.getByTestId('right-tool-activity');
    if (
      (await restoredLiveSessionButton.getAttribute('aria-pressed')) !== 'true'
    ) {
      await restoredLiveSessionButton.click();
    }
    await expect(restoredLiveSessionButton).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      await page.getByTestId('session-activity-feed').locator('li').count(),
    ).toBeGreaterThanOrEqual(8);
  } finally {
    await app.close();
    rmSync(userDataDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  }
});
