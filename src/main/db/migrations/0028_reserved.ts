import type { Migration } from './index';

// Reserve the version used by the local Evidence Review preview. Existing
// databases retain their review records, and new databases skip the old table.
export const migration0028Reserved: Migration = {
  version: 28,
  up() {},
};
