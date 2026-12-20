import { describe, expect, it } from 'vitest';

import { helperChildProcessEnv, resolveHelperRuntime } from './helperRuntime';

describe('helper runtime', () => {
  it('preserves the Electron-as-Node default for existing callers', () => {
    expect(resolveHelperRuntime()).toEqual({
      executable: process.execPath,
      kind: 'electron-node',
    });
    expect(helperChildProcessEnv().ELECTRON_RUN_AS_NODE).toBe('1');
  });

  it('uses an explicit Node executable without leaking Electron mode', () => {
    const previous = process.env.ELECTRON_RUN_AS_NODE;
    try {
      process.env.ELECTRON_RUN_AS_NODE = '1';
      const runtime = {
        executable: '/Applications/Harness.app/Contents/Resources/node',
        kind: 'node' as const,
      };

      expect(resolveHelperRuntime(runtime)).toEqual(runtime);
      expect(
        helperChildProcessEnv(runtime, { FIXTURE: 'synthetic' }),
      ).toMatchObject({ FIXTURE: 'synthetic' });
      expect(
        helperChildProcessEnv(runtime).ELECTRON_RUN_AS_NODE,
      ).toBeUndefined();
    } finally {
      restoreEnv('ELECTRON_RUN_AS_NODE', previous);
    }
  });

  it.each(['', 'node', '../node', '/app/node\0suffix'])(
    'rejects an unsafe helper executable %j before spawn',
    (executable) => {
      expect(() =>
        resolveHelperRuntime({ executable, kind: 'node' }),
      ).toThrow();
    },
  );

  it('does not let extra environment restore Electron mode for Node', () => {
    expect(
      helperChildProcessEnv(
        { executable: '/app/node', kind: 'node' },
        { ELECTRON_RUN_AS_NODE: '1' },
      ).ELECTRON_RUN_AS_NODE,
    ).toBeUndefined();
  });
});

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}
