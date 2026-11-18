import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import react from '@vitejs/plugin-react';
import { createServer, type ViteDevServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(here, '..');
const evidenceDirectory = join(repositoryRoot, 'reports', 'verification');
let server: ViteDevServer;
let verificationUrl: string;

test.beforeAll(async () => {
  server = await createServer({
    root: repositoryRoot,
    configFile: false,
    plugins: [react()],
    resolve: {
      alias: {
        '@shared': resolve(repositoryRoot, 'src/shared'),
        '@renderer': resolve(repositoryRoot, 'src/renderer'),
      },
    },
    server: { host: '127.0.0.1' },
  });
  await server.listen();
  const origin = server.resolvedUrls?.local[0];
  if (!origin) throw new Error('Jira verification server did not start');
  verificationUrl = new URL(
    'e2e/fixtures/jira-verification.html',
    origin,
  ).toString();
  mkdirSync(evidenceDirectory, { recursive: true });
});

test.afterAll(async () => {
  await server?.close();
});

test('renders the real Jira details and activity at wide and narrow sizes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(verificationUrl);

  await expect(
    page.getByRole('heading', {
      level: 1,
      name: '[BE] T1.V4 Reminders – Edit/Resend Flow',
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Key details' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Details', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Activity' })).toBeVisible();
  await expect(page.getByRole('table')).toContainText('Expected result');
  await expect(page.getByLabel(/^Created /)).toBeVisible();
  await expect(page.getByLabel(/^Updated .+, edited$/)).toBeVisible();
  await expect(page.getByLabel('Visibility: Engineering')).toBeVisible();

  const wideKeyDetails = await page
    .getByRole('heading', { name: 'Key details' })
    .boundingBox();
  const wideDetails = await page
    .getByRole('heading', { name: 'Details', exact: true })
    .boundingBox();
  expect(wideKeyDetails).not.toBeNull();
  expect(wideDetails).not.toBeNull();
  expect(wideDetails!.x).toBeGreaterThan(wideKeyDetails!.x + 400);

  await page.screenshot({
    path: join(evidenceDirectory, 'jira-details-wide.png'),
    fullPage: true,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  const narrowKeyDetails = await page
    .getByRole('heading', { name: 'Key details' })
    .boundingBox();
  const narrowDetails = await page
    .getByRole('heading', { name: 'Details', exact: true })
    .boundingBox();
  expect(narrowKeyDetails).not.toBeNull();
  expect(narrowDetails).not.toBeNull();
  expect(narrowDetails!.y).toBeGreaterThan(narrowKeyDetails!.y);
  expect(narrowDetails!.x).toBeLessThan(narrowKeyDetails!.x + 40);
  const panelDoesNotOverflow = await page
    .getByTestId('jira-panel')
    .evaluate((panel) => panel.scrollWidth <= panel.clientWidth);
  expect(panelDoesNotOverflow).toBe(true);

  await page.screenshot({
    path: join(evidenceDirectory, 'jira-details-narrow.png'),
    fullPage: true,
  });
});
