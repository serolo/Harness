import { AppError } from '@shared/errors';

// Main-process only. Hold across awaits, including the gap before a child exists.
const claims = new Map<string, symbol>();

export function checkSetupClaim(id: string, owner?: symbol) {
  if (claims.has(id) && claims.get(id) !== owner)
    throw new AppError(
      'conflict',
      'Workspace lifecycle operation in progress.',
    );
}

export async function withSetupClaim<T>(
  id: string,
  run: (owner: symbol) => Promise<T>,
) {
  checkSetupClaim(id);
  const owner = Symbol();
  claims.set(id, owner);
  try {
    return await run(owner);
  } finally {
    claims.delete(id);
  }
}
