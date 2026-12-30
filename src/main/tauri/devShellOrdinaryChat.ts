// Ordinary disposable Development starts empty. Validate the entire owned
// copy before the repository reconciles *all* manual streams.
import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { AppDatabase } from '../db/openAtPath';
import { TurnsRepo } from '../db/repos/turns';
import { WorkspacesRepo } from '../db/repos/workspaces';
import {
  WorkspaceStatusManager,
  type WorkspaceStatusEmitter,
} from '../workspace/status';
import { DevShellChatStream } from './devShellChatStream';
import {
  changeCount,
  requireStream,
  ordinarySnapshot,
} from './devShellChatStreamStore';
import type { DevShellWorkspaceReview } from './devShellWorkspaceReview';

const PRIMARY = 'dev-workspace';

// Rust pins the runtime database across process generations. Check its
// identity within this generation as well, including any DB-only drain.
function pinOwnership(root: string) {
  const identify = () => {
    const profile = lstatSync(root);
    const db = lstatSync(join(root, 'app.db'));
    const lease = lstatSync(join(root, '.tauri-dev-shell-owner'));
    requireStream(
      realpathSync(root) === root &&
        profile.isDirectory() &&
        db.isFile() &&
        db.nlink === 1 &&
        lease.isFile() &&
        lease.nlink === 1 &&
        [profile, db, lease].every(
          (item) => item.uid === process.getuid?.() && !(item.mode & 0o022),
        ),
    );
    return [
      profile.dev,
      profile.ino,
      db.dev,
      db.ino,
      lease.dev,
      lease.ino,
      lease.ctimeMs,
    ];
  };
  const stamp = identify();
  return () =>
    requireStream(identify().every((value, i) => value === stamp[i]));
}

export async function openOrdinaryChat(
  database: AppDatabase,
  guard: Pick<DevShellWorkspaceReview, 'withFixtureWorkspace'>,
  emit: WorkspaceStatusEmitter,
  generation: number,
  profileRoot?: string,
  verifyFeed?: (owner: string) => void,
): Promise<DevShellChatStream> {
  requireStream(generation === 1 || generation === 2);
  const verifyOwner =
    profileRoot === undefined ? undefined : pinOwnership(profileRoot);
  const snapshot = await guard.withFixtureWorkspace(
    PRIMARY,
    async (_path, verify) =>
      database.transaction().execute(async (tx) => {
        await verify(tx);
        verifyOwner?.();
        const initial = await ordinarySnapshot(tx, true);
        if (generation === 1) {
          const { tabs, turns, status } = initial[PRIMARY];
          requireStream(!tabs.length && !turns.length && status === 'idle');
        }
        // The repository deduplicates affected workspaces, but each abandoned
        // turn is updated independently. No other retained row may change.
        const abandoned = initial[PRIMARY].turns.filter(
          (t) => t.status === 'streaming',
        );
        const before = await changeCount(tx);
        const started = Date.now();
        const affected = await new TurnsRepo(tx).reconcileInterruptedChats();
        const finished = Date.now();
        requireStream(affected.length === (abandoned.length ? 1 : 0));
        const statuses = new WorkspaceStatusManager(
          new WorkspacesRepo(tx),
          () => {},
        );
        for (const workspaceId of affected) {
          requireStream(workspaceId === PRIMARY);
          await statuses.setStatus(workspaceId, 'needs_attention');
        }
        const next = await ordinarySnapshot(tx);
        for (const turn of abandoned) {
          // Mirror the repository's clamp even if the wall clock moved
          // behind the last committed event before the sidecar restarted.
          const end = next[PRIMARY].turns[turn.idx]?.endedAt;
          const clamp = (now: number) =>
            Math.max(
              turn.startedAt,
              Math.min(now, turn.events[turn.events.length - 1].ts),
            );
          requireStream(
            end != null &&
              end >= clamp(Math.min(started, finished)) &&
              end <= clamp(Math.max(started, finished)),
          );
          turn.status = 'interrupted';
          turn.endedAt = end;
          initial[PRIMARY].status = 'needs_attention';
        }
        requireStream(
          (await changeCount(tx)) - before ===
            abandoned.length + affected.length &&
            isDeepStrictEqual(next, initial),
        );
        await verify(tx);
        verifyOwner?.();
        return next;
      }),
  );
  return new DevShellChatStream(
    database,
    guard,
    emit,
    { stream: true, ordinary: true },
    snapshot,
    verifyOwner,
    verifyFeed,
    generation,
  );
}
