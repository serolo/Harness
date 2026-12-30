import { describe, expectTypeOf, it } from 'vitest';

import type { CommandReq } from './ipc';

describe('project settings IPC contracts', () => {
  it('preserves the frozen shared-write request and appends an explicit layer request', () => {
    expectTypeOf<CommandReq<'settings:setProject'>>().toEqualTypeOf<{
      projectId: string;
      keyPath: string;
      value: unknown;
    }>();
    expectTypeOf<CommandReq<'settings:setProjectLayer'>>().toEqualTypeOf<{
      projectId: string;
      layer: 'project-shared' | 'project-local';
      keyPath: string;
      value: unknown;
    }>();
  });
});
