import { describe, expect, it } from 'vitest';
import { buildEnv } from './env';

const workspace = { worktreePath: '/workspace', name: 'demo' };

describe('workspace environment', () => {
  it('does not assign ports to interactive shells by default', () => {
    expect(buildEnv(workspace)).toEqual({
      WORKSPACE_PATH: '/workspace',
      WORKSPACE_NAME: 'demo',
    });
  });

  it('preserves explicitly configured terminal ports', () => {
    const configured = { PORT: '8080', APP_PORT: '6060' };
    expect(buildEnv({ ...workspace, settingsEnv: configured })).toMatchObject(
      configured,
    );
  });

  it('keeps assigned ports for managed runs', () => {
    expect(
      buildEnv({
        ...workspace,
        port: 3002,
        settingsEnv: { PORT: '8080', APP_PORT: '6060' },
      }),
    ).toMatchObject({ PORT: '3002', APP_PORT: '3002' });
  });
});
