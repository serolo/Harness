import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { vi } from 'vitest';
import { offlineEnvironmentProfile } from './tauriOfflineEnvironment';

// Share the same launch and profile as Agents and Environment. Only the
// marker and six empty slots exist. In particular, there is no checkout.
export async function offlineIntegrationsProfile() {
  const { root, profile, marker } = await offlineEnvironmentProfile();
  const a = join(profile, '.tauri-integrations-a');
  const b = join(profile, '.tauri-integrations-b');
  for (const slot of [a, b])
    await writeFile(slot, '', { flag: 'wx', mode: 0o600 });
  const { offlineIntegrationsPins } = await vi.importActual<{
    offlineIntegrationsPins(root: string): unknown;
  }>('../../scripts/tauri-dev-shell-workspace-review.mjs');
  const pins = offlineIntegrationsPins(root);
  const raw = JSON.stringify({
    ...JSON.parse(await readFile(marker, 'utf8')),
    offlineIntegrations: pins,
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

// Independent of the production encoder so forged records can be correctly
// checksummed, including malformed and noncanonical snapshots.
export function integrationsRecord(launch: string, state: object) {
  const body = { version: 1, launch, ...state };
  const checksum = createHash('sha256')
    .update(JSON.stringify(body))
    .digest('hex');
  return '!' + JSON.stringify({ ...body, checksum });
}
