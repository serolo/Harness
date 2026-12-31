import { execa } from 'execa';
import { setTimeout as delay } from 'node:timers/promises';
import { treeKillEscalate } from '../process/kill';

interface Child {
  pid: number;
  parent: number;
  group: number;
  started: string;
}

// Read only process identity and ancestry. Interactive shells put jobs into
// separate groups, and a child can be reparented as soon as TERM is sent.
async function snapshot() {
  const uid = process.getuid!();
  const { stdout } = await execa(
    '/bin/ps',
    ['-U', String(uid), '-o', 'pid=,ppid=,pgid=,uid=,stat=,lstart='],
    { timeout: 1500, maxBuffer: 4 * 1024 * 1024, env: { LC_ALL: 'C' } },
  );
  const rows = new Map<number, Child>();
  for (const line of stdout.trim().split('\n')) {
    const [id, parent, group, owner, state, ...start] = line
      .trim()
      .split(/\s+/);
    const pid = Number(id);
    if (!Number.isSafeInteger(pid) || !start.length)
      throw new Error('Invalid process snapshot');
    if (
      Number(owner) !== uid ||
      pid <= 1 ||
      pid === process.pid ||
      state.startsWith('Z')
    )
      continue;
    rows.set(pid, {
      pid,
      parent: Number(parent),
      group: Number(group),
      started: start.join(' '),
    });
  }
  return rows;
}

// Retain captured identities across retries. Never signal a process merely
// because its PID or group number appeared in an earlier snapshot.
export class ScriptTree {
  private owned?: Map<number, Child>;
  constructor(private root: number) {}

  async stop(exited: () => boolean) {
    if (process.platform === 'win32')
      return treeKillEscalate(this.root, 1000, true);
    const start = performance.now();
    const signaled = new Set<number>();
    while (performance.now() - start < 6000) {
      const rows = await snapshot();
      if (!this.owned) {
        const leader = rows.get(this.root);
        if (!leader) {
          if (exited()) return;
          await delay(50);
          continue;
        }
        if (leader.parent !== process.pid || leader.group !== this.root)
          throw new Error('Terminal ownership changed');
        this.owned = new Map([[this.root, leader]]);
      }
      const owned = this.owned;
      for (const [pid, child] of owned) {
        const current = rows.get(pid);
        if (!current || current.started !== child.started) owned.delete(pid);
      }
      // Include children spawned during the grace period, descending only from
      // verified owners. An unrelated session or sibling PTY is never a target.
      const children = new Map<number, Child[]>();
      for (const child of rows.values()) {
        const siblings = children.get(child.parent) ?? [];
        siblings.push(child);
        children.set(child.parent, siblings);
      }
      for (const pid of owned.keys()) {
        for (const child of children.get(pid) ?? [])
          owned.set(child.pid, child);
      }
      if (!owned.size && exited()) return;
      const elapsed = performance.now() - start;

      const force = elapsed >= 1000;
      for (const pid of [...owned.keys()].reverse()) {
        if (pid === this.root && exited()) continue;
        if (!force && signaled.has(pid)) continue;
        try {
          process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
          signaled.add(pid);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
        }
      }
      await delay(100);
    }
    throw new Error('Terminal exit could not be verified');
  }
}
