// Build the expected publication independently of the sidecar and its decoder.
import { createHash } from 'node:crypto';
import { inspectPrivateSlots } from './agent-storage.mjs';

export function integrationsRecord(launch, revision, status) {
  const record = { version: 1, launch, revision, status };
  const checksum = createHash('sha256')
    .update(JSON.stringify(record))
    .digest('hex');
  return '!' + JSON.stringify({ ...record, checksum });
}

export function completedIntegrations(launch) {
  return {
    a: integrationsRecord(launch, 5, 0),
    b: integrationsRecord(launch, 4, 4),
  };
}

export function inspectIntegrationsSlots(profile, pins, expected) {
  return inspectPrivateSlots(profile, pins, expected, '.tauri-integrations-');
}
