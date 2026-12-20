import { realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

import type { NativeModules } from './native.js';

export interface SqliteRoundTripResult {
  written: boolean;
  read: boolean;
  closed: boolean;
}

function confinedDatabasePath(tempRoot: string): string {
  const canonicalRoot = realpathSync(tempRoot);
  const candidate = resolve(canonicalRoot, 'sidecar-proof.sqlite');
  const relativePath = relative(canonicalRoot, candidate);
  if (
    relativePath.length === 0 ||
    relativePath === '..' ||
    relativePath.startsWith(`..${sep}`)
  ) {
    throw new Error('temporary database path rejected');
  }
  return join(canonicalRoot, relativePath);
}

export function sqliteRoundTrip(
  native: NativeModules,
  tempRoot: string,
): SqliteRoundTripResult {
  const database = new native.Database(confinedDatabasePath(tempRoot));
  try {
    database.exec(
      "CREATE TABLE IF NOT EXISTS proof(value TEXT NOT NULL); DELETE FROM proof; INSERT INTO proof(value) VALUES ('ready')",
    );
    const row = database.prepare('SELECT value FROM proof LIMIT 1').get() as
      { value?: unknown } | undefined;
    return { written: true, read: row?.value === 'ready', closed: true };
  } finally {
    database.close();
  }
}
