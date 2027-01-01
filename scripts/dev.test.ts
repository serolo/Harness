// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { assertDailyLaunch, launchLocal } from './dev.mjs';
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

it('builds the embedded Local bundle before opening it without a server', () => {
  const p = JSON.parse(readFileSync('package.json', 'utf8'));
  expect(p.scripts.local).toBe(p.scripts.dev);
  expect(p.scripts.build).toBe('npm run local:build');
  expect(p.scripts['local:build']).toContain('cd apps/local && tauri build');
  expect(p.scripts['local:build']).toMatch(/-- --locked$/);
  const config = JSON.parse(
    readFileSync('apps/local/src-tauri/tauri.conf.json', 'utf8'),
  );
  expect(config.build).toEqual({ frontendDist: '../dist' });
  expect(config.bundle.externalBin).toBeUndefined();
  const run = vi.fn();
  launchLocal([], {}, run);
  expect(run.mock.calls.map(([file, args]) => [file, args])).toEqual([
    ['npm', ['run', 'build']],
    [
      '/usr/bin/open',
      ['apps/local/src-tauri/target/debug/bundle/macos/Harness Local.app'],
    ],
  ]);
});

it('never opens a stale app after a build failure or a rejected launch', () => {
  const run = vi.fn(() => {
    throw new Error('Build failed');
  });
  expect(() => launchLocal(['--profile'], {}, run)).toThrow();
  expect(run).not.toHaveBeenCalled();
  expect(() => launchLocal([], {}, run)).toThrow('Build failed');
  expect(run).toHaveBeenCalledTimes(1);
});
