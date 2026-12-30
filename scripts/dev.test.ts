import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { assertDailyLaunch } from './dev.mjs';
it('uses one Tauri launcher and no Electron hooks or runtime', () => {
  const p = JSON.parse(readFileSync('package.json', 'utf8'));
  expect(p.scripts.dev).toBe('node scripts/dev.mjs');
  expect(p.scripts['tauri:dev']).toBe(p.scripts.dev);
  expect(p.scripts.postinstall).toBeUndefined();
  expect(
    Object.keys({ ...p.dependencies, ...p.devDependencies }).filter((k) =>
      k.includes('electron'),
    ),
  ).toEqual([]);
});
it('admits ordinary development only', () => {
  expect(() => assertDailyLaunch([], {})).not.toThrow();
  for (const flag of [
    '--fixture-chat',
    '--agent-sign-in',
    '--smoke',
    '--profile',
    '--inspect-repository',
  ])
    expect(() => assertDailyLaunch([flag], {})).toThrow();
  for (const name of [
    'HARNESS_TAURI_IMPORTED_PROFILE_ROOT',
    'HARNESS_TAURI_DEV_SHELL_AGENT_SIGN_IN',
    'TAURI_CONFIG',
  ])
    expect(() => assertDailyLaunch([], { [name]: '1' })).toThrow();
});
it('requires Tauri before renderer startup', async () => {
  vi.resetModules();
  const { getRendererTransport } =
    await import('../src/renderer/ipc/transport');
  expect(() => getRendererTransport()).toThrow(/Tauri transport/);
});
