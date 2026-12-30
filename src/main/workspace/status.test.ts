import { describe, expect, it, vi } from 'vitest';
import { WorkspaceStatusManager } from './status';

describe('workspace status transitions', () => {
  it('publishes a status once and only after the write finishes', async () => {
    const emit = vi.fn();
    let complete!: () => void;
    const pending = new Promise<null>((resolve) => {
      complete = () => resolve(null);
    });
    const setStatus = vi.fn(() => pending);
    const manager = new WorkspaceStatusManager({ setStatus }, emit);
    const transition = manager.setStatus('dev-workspace', 'idle');
    expect(setStatus).toHaveBeenCalledWith('dev-workspace', 'idle');
    expect(emit).not.toHaveBeenCalled();
    complete();
    await transition;
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('workspace:status', {
      workspaceId: 'dev-workspace',
      status: 'idle',
    });
  });

  it('does not emit a status for a failed update', async () => {
    const emit = vi.fn();
    const setStatus = vi.fn(async () => {
      throw new Error('busy');
    });
    const manager = new WorkspaceStatusManager({ setStatus }, emit);
    await expect(
      manager.setStatus('dev-workspace', 'needs_attention'),
    ).rejects.toThrow('busy');
    expect(emit).not.toHaveBeenCalled();
  });
});
