// A sidecar must always receive an explicit path from its owner.
export { openDbAtPath as openDb, type AppDatabase } from './openAtPath';
export type { Database } from './schema';
