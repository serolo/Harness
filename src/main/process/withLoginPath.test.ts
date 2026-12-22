import { afterEach, expect, it, vi } from 'vitest';
import { withLoginPath } from './withLoginPath';

afterEach(() => vi.unstubAllEnvs());

it('respects an explicit project PATH, including an intentionally empty value', async () => {
  for (const PATH of ['/project/tools', '']) {
    const env = { PATH, PORT: '4000' };
    expect(await withLoginPath(env, 'darwin')).toBe(env);
  }
});

it('keeps existing inheritance on other platforms or when the shell is unavailable', async () => {
  const env = { APP_ENV: 'test' };
  expect(await withLoginPath(env, 'linux')).toBe(env);
  expect(await withLoginPath(env, 'win32')).toBe(env);
  vi.stubEnv('SHELL', '/nonexistent/harness-test-shell');
  expect(await withLoginPath(env, 'darwin')).toBe(env);
});
