import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { vi } from 'vitest';
import { offlineAgentProfile } from './tauriOfflineAgents';

// Match the ordinary launch, where Agents and Environment share a parent
// directory and marker but use different slots and independent leases.
export async function offlineEnvironmentProfile() {
  const agents = await offlineAgentProfile();
  const { root, profile, marker } = agents;
  const a = join(profile, '.tauri-environment-a');
  const b = join(profile, '.tauri-environment-b');
  for (const slot of [a, b])
    await writeFile(slot, '', { flag: 'wx', mode: 0o600 });
  const { offlineEnvironmentPins } = await vi.importActual<{
    offlineEnvironmentPins(root: string): unknown;
  }>('../../scripts/tauri-dev-shell-workspace-review.mjs');
  const pins = offlineEnvironmentPins(root);
  const raw = JSON.stringify({
    ...JSON.parse(await readFile(marker, 'utf8')),
    offlineEnvironment: pins,
  });
  await writeFile(marker, raw);
  return {
    root,
    profile,
    marker,
    a,
    b,
    pins,
    digest: createHash('sha256').update(raw).digest('hex'),
  };
}
