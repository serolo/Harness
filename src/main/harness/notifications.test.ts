import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EffectiveSettingsSchema } from '../settings/schema';
import type { SettingsService } from '../settings';

const { notificationShow, clicks } = vi.hoisted(() => ({
  notificationShow: vi.fn(),
  clicks: [] as Array<() => void>,
}));

vi.mock('electron', () => ({
  Notification: class NotificationMock {
    static isSupported(): boolean {
      return true;
    }

    on(event: string, callback: () => void): void {
      if (event === 'click') clicks.push(callback);
    }

    show(): void {
      notificationShow();
    }
  },
}));

import { NotificationService } from './notifications';

function settingsWith(
  notifications: Partial<
    ReturnType<typeof EffectiveSettingsSchema.parse>['notifications']
  >,
): SettingsService {
  const value = EffectiveSettingsSchema.parse({ notifications });
  return { get: () => value } as unknown as SettingsService;
}

describe('NotificationService completion sounds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clicks.length = 0;
  });

  it('counts unseen workspaces once and keeps each toast linked to its own workspace', () => {
    const setBadge = vi.fn();
    const onDeepLink = vi.fn();
    const service = new NotificationService({
      settings: settingsWith({ completionSound: 'none' }),
      setBadge,
      onDeepLink,
    });
    const done = (workspaceId: string) =>
      service.turnDone({
        workspaceId,
        status: 'completed',
        reason: 'Turn complete',
      });
    service.view('a');
    done('a');
    expect(setBadge).not.toHaveBeenCalled();
    service.view(null);
    done('a');
    done('a');
    done('b/c');
    clicks[2]();
    clicks[3]();
    expect(onDeepLink.mock.calls).toEqual([
      ['harness://workspace/a'],
      ['harness://workspace/b%2Fc'],
    ]);
    service.view('a');
    service.view('a');
    service.acknowledge('b/c');
    expect(setBadge.mock.calls).toEqual([[1], [2], [1], [0]]);
  });

  it('does not badge interrupted or muted turns', () => {
    const setBadge = vi.fn();
    const service = new NotificationService({
      settings: settingsWith({
        completionSound: 'none',
        onTurnComplete: false,
        onError: false,
      }),
      setBadge,
    });
    for (const status of ['completed', 'interrupted', 'error'] as const)
      service.turnDone({ workspaceId: 'a', status, reason: 'done' });
    expect(setBadge).not.toHaveBeenCalled();
    expect(notificationShow).not.toHaveBeenCalled();
  });

  it('plays the selected sound for a completed turn even when desktop notifications are off', () => {
    const playSound = vi.fn();
    const service = new NotificationService({
      settings: settingsWith({ enabled: false, completionSound: 'ping' }),
      playSound,
    });

    service.turnDone({
      workspaceId: 'w1',
      status: 'completed',
      reason: 'Turn complete',
    });

    expect(playSound).toHaveBeenCalledOnce();
    expect(playSound).toHaveBeenCalledWith('ping');
    expect(notificationShow).not.toHaveBeenCalled();
  });

  it('does not play for errors, interruptions, or the None setting', () => {
    const playSound = vi.fn();
    const service = new NotificationService({
      settings: settingsWith({ completionSound: 'none' }),
      playSound,
    });

    service.turnDone({
      workspaceId: 'w1',
      status: 'completed',
      reason: 'Turn complete',
    });
    service.turnDone({
      workspaceId: 'w1',
      status: 'error',
      reason: 'Turn failed',
    });
    service.turnDone({
      workspaceId: 'w1',
      status: 'interrupted',
      reason: 'Turn interrupted',
    });

    expect(playSound).not.toHaveBeenCalled();
  });
});
