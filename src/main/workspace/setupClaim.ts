import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { AppError } from '@shared/errors';

// Keep the path key while a checkout is being recreated, and the device/inode
// key for aliases of an existing directory. Workspace IDs survive path changes.
const claims = new Map<string, symbol>();

function keys(id: string | null, cwd?: string | null) {
  const result = id ? ['workspace:' + id] : [];
  if (cwd) {
    result.push('path:' + resolve(cwd));
    const info = statSync(cwd, { bigint: true, throwIfNoEntry: false });
    if (info?.ino) result.push('checkout:' + info.dev + ':' + info.ino);
  }
  return result;
}

export function checkSetupClaim(
  id: string | null,
  cwd?: string | null,
  owner?: symbol,
) {
  const targets = keys(id, cwd);
  if (targets.some((key) => claims.has(key) && claims.get(key) !== owner))
    throw new AppError(
      'conflict',
      'Workspace lifecycle operation in progress.',
    );
  return targets;
}

export function acquireSetupClaim(id: string | null, cwd: string | null) {
  const targets = checkSetupClaim(id, cwd);
  const owner = Symbol();
  for (const key of targets) claims.set(key, owner);
  return {
    owner,
    release() {
      for (const key of targets)
        if (claims.get(key) === owner) claims.delete(key);
    },
  };
}

export async function withSetupClaim<T>(
  id: string | null,
  cwd: string | null,
  run: (owner: symbol) => Promise<T>,
) {
  const { owner, release } = acquireSetupClaim(id, cwd);
  try {
    return await run(owner);
  } finally {
    release();
  }
}
