// Independent expected bytes. Never decode a runtime record into the expectation.
import { createHash } from 'node:crypto';
import { inspectPrivateSlots } from './agent-storage.mjs';

export function environmentRecord(launch, revision, env = [], mcp = []) {
  const record = { version: 1, launch, revision, env, mcp };
  const checksum = createHash('sha256')
    .update(JSON.stringify(record))
    .digest('hex');
  return '!' + JSON.stringify({ ...record, checksum });
}

export function completedEnvironment(launch) {
  return {
    a: environmentRecord(
      launch,
      5,
      [],
      [{ server: 2, args: [3, 2], env: [[1, 1]] }],
    ),
    b: environmentRecord(launch, 6),
  };
}

export function inspectEnvironmentSlots(profile, pins, expected) {
  return inspectPrivateSlots(profile, pins, expected, '.tauri-environment-');
}
