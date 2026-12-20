import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, vi } from 'vitest';

// Only the launch identities are needed for User Settings. A checkout and
// database are deliberately absent so these tests catch unrelated dependencies.
export async function offlineAgentProfile() {
  const temp = await mkdtemp(join(tmpdir(), 'harness-tauri-dev-shell-'));
  onTestFinished(() => rm(temp, { recursive: true, force: true }));
  const root = await realpath(temp);
  const profile = join(root, 'runtime-profile');
  const control = join(root, 'control');
  const a = join(profile, '.tauri-agents-a');
  const b = join(profile, '.tauri-agents-b');
  const marker = join(control, 'workspace-review.json');
  for (const dir of [profile, control]) await mkdir(dir, { mode: 0o700 });
  for (const slot of [a, b, marker])
    await writeFile(slot, '', { flag: 'wx', mode: 0o600 });
  const { offlineAgentPins } = await vi.importActual<{
    offlineAgentPins(root: string): unknown;
  }>('../../scripts/tauri-dev-shell-workspace-review.mjs');
  const { dev, ino } = await lstat(marker);
  const manifest = [];
  for (const relative of ['', 'control']) {
    const info = await lstat(join(root, relative));
    manifest.push([relative, [info.dev, info.ino, info.mode], null]);
  }
  const raw = JSON.stringify({
    dev,
    ino,
    manifest,
    index: '',
    patch: '',
    offlineAgents: offlineAgentPins(root),
  });
  await writeFile(marker, raw);
  return {
    root,
    profile,
    marker,
    a,
    b,
    digest: createHash('sha256').update(raw).digest('hex'),
  };
}
