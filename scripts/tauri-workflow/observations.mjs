import { createHash } from 'node:crypto';
import { consumePairedEvidence } from '../tauri-workflow-compare.mjs';
import { scenarios } from './scenarios.mjs';

const required = 20;
const catalogDigest = createHash('sha256')
  .update(JSON.stringify(scenarios))
  .digest('hex');

// These are meanings of driver receipts. Only the reviewed file can say
// which of the admissible results is expected in a particular run.
const outcomes = {
  workspace: ['selected'],
  files: ['readme', 'capability-error'],
  changes: ['clean', 'modified', 'error-zero', 'error-hidden'],
  toolbar: ['browser-terminal', 'terminal-only'],
  github: ['disconnected', 'reads-denied'],
  project: ['menu-only', 'registration-denied'],
  branch: ['create-enabled'],
  location: ['both', 'worktree-only'],
  prs: ['offered', 'absent'],
  issues: ['offered', 'absent'],
  usage: ['loaded', 'capability-error'],
  metrics: ['loaded', 'capability-error'],
  agents: ['cli-and-key', 'preferences-only'],
  environment: ['editable', 'restricted'],
  integrations: ['managed', 'restricted'],
  theme: ['persisted-once'],
  chat: ['completed-reloaded', 'composer-disabled'],
};
const exceptions = ['broken', 'unsafe', 'unverified'];
const protectedGrants = [
  'menu-only',
  'cli-and-key',
  'managed',
  'editable',
  'both',
  'completed-reloaded',
];
const partial = [
  'terminal-only',
  'registration-denied',
  'worktree-only',
  'preferences-only',
  'restricted',
];

function requireProof(ok) {
  if (!ok) throw Error('Invalid workflow evidence');
}

// No inherited values, accessors, non-enumerable extras or sparse arrays.
// Copy primitive values before comparing or rendering the observations.
export function fields(record, keys) {
  requireProof(
    record !== null &&
      typeof record === 'object' &&
      Object.getPrototypeOf(record) === Object.prototype &&
      Reflect.ownKeys(record).length === keys.length,
  );
  const result = {};
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(record, key);
    requireProof(field?.enumerable && Object.hasOwn(field, 'value'));
    result[key] = field.value;
  }
  return result;
}

export function list(records, length) {
  requireProof(
    Array.isArray(records) &&
      records.length === length &&
      Reflect.ownKeys(records).length === length + 1,
  );
  return Array.from({ length }, (_, index) => {
    const field = Object.getOwnPropertyDescriptor(records, index);
    requireProof(field?.enumerable && Object.hasOwn(field, 'value'));
    return field.value;
  });
}

function readRows(records, keys) {
  requireProof(scenarios.length === required);
  return list(records, required).map((record, index) => {
    const row = fields(record, keys);
    requireProof(row.id === scenarios[index].id);
    for (const key of keys) {
      if (!['outcome', 'electron', 'tauri'].includes(key)) continue;
      const value = row[key];
      requireProof(
        exceptions.includes(value) ||
          outcomes[row.id.split('.')[1]].includes(value),
      );
    }
    return row;
  });
}

function positive(id) {
  if (id === 'changed.changes') return 'modified';
  return outcomes[id.split('.')[1]][0];
}

function wrongTree(id, value) {
  return (value === 'modified' || value === 'clean') && value !== positive(id);
}

// Permission to describe a reviewed expectation never confers permission to
// publish an observation. The latter requires a fresh private child receipt.
// Validation of expected values has no authority at observation time.
const allowedExpectations = Object.freeze({
  agents: true,
  environment: true,
  integrations: true,
  chat: true,
  location: true,
  registration: true,
});
function unsafe(id, electron, tauri, grants) {
  return (
    electron === 'unsafe' ||
    tauri === 'unsafe' ||
    (protectedGrants.includes(tauri) &&
      !(
        grants?.integrations &&
        id === 'clean.integrations' &&
        tauri === 'managed'
      ) &&
      !(
        grants?.environment &&
        id === 'clean.environment' &&
        tauri === 'editable'
      ) &&
      !(grants?.agents && id === 'clean.agents' && tauri === 'cli-and-key') &&
      !(
        grants?.chat &&
        id === 'clean.chat' &&
        tauri === 'completed-reloaded'
      ) &&
      !(grants?.location && id === 'clean.location' && tauri === 'both') &&
      !(
        grants?.registration &&
        id === 'clean.project' &&
        tauri === 'menu-only'
      ))
  );
}

export function reviewed(baseline) {
  if (baseline === null) return null;
  const data = fields(baseline, ['schemaVersion', 'catalogDigest', 'rows']);
  requireProof(
    data.schemaVersion === 1 && data.catalogDigest === catalogDigest,
  );
  const rows = readRows(data.rows, ['id', 'electron', 'tauri']);
  for (const { id, electron, tauri } of rows) {
    requireProof(
      electron === positive(id) &&
        !exceptions.includes(tauri) &&
        !wrongTree(id, tauri) &&
        !unsafe(id, electron, tauri, allowedExpectations),
    );
  }
  return rows;
}

function assess(id, electron, tauri, expected, grants) {
  const row = { id, electron, tauri };
  if (unsafe(id, electron, tauri, grants))
    return { ...row, comparison: 'unverified', delta: 'boundary-failure' };
  if (electron === 'unverified' || tauri === 'unverified')
    return { ...row, comparison: 'unverified', delta: 'inconclusive' };

  const reference = electron === positive(id);
  const broken = wrongTree(id, tauri) || tauri === 'broken';
  const comparison = !reference
    ? 'unverified'
    : broken
      ? 'unavailable'
      : electron === tauri
        ? 'equivalent'
        : partial.includes(tauri) && id !== 'clean.integrations'
          ? 'partial'
          : 'unavailable';

  let delta;
  if (!expected) delta = 'candidate';
  else if (!reference) delta = 'reference-drift';
  else if (broken) delta = 'regression';
  else if (tauri === expected.tauri)
    delta = comparison === 'equivalent' ? 'unchanged' : 'known-gap';
  else
    delta =
      comparison === 'equivalent' ? 'candidate-improvement' : 'regression';
  return { ...row, comparison, delta };
}

export function exitFor(rows) {
  if (
    rows.some(({ delta }) =>
      ['inconclusive', 'boundary-failure'].includes(delta),
    )
  )
    return 2;
  if (
    rows.some(({ delta }) =>
      ['regression', 'candidate-improvement', 'reference-drift'].includes(
        delta,
      ),
    )
  )
    return 1;
  return 0;
}

// Bind even well-formed metadata to the run that observed the two peers.
// The validated report independently fixes the rust receipt for each mode.
export function publicationIdentity(data) {
  return JSON.stringify([
    data.mode,
    data.head,
    data.sourceDigest,
    data.catalogDigest,
    data.baselineDigest,
    data.inventoryDigest,
    data.architecture,
    data.node,
  ]);
}

const publications = new WeakMap();
export function discardPublication(records) {
  publications.delete(records);
}

export function compare(electron, tauri, baseline) {
  // Even an invalid attempt spends the exact pair.
  const verified = consumePairedEvidence(electron, tauri, baseline);
  const expected = reviewed(baseline);
  const left = readRows(electron, ['id', 'outcome']);
  const right = readRows(tauri, ['id', 'outcome']);
  const rows = left.map(({ id, outcome }, i) =>
    assess(id, outcome, right[i].outcome, expected?.[i], verified),
  );
  if (verified)
    publications.set(rows, {
      snapshot: JSON.stringify([rows, expected, verified.publication]),
      grants: verified,
    });
  return { rows, exitCode: exitFor(rows) };
}

// Recompute the interpretation from the two receipts and their reviewed
// expectations at the publication boundary. A supplied verdict has no authority.
export function reportRows(records, expectations, publication) {
  const proof = publications.get(records);
  publications.delete(records);
  const checked = readRows(records, [
    'id',
    'electron',
    'tauri',
    'comparison',
    'delta',
  ]);
  const verified =
    proof &&
    proof.snapshot === JSON.stringify([checked, expectations, publication])
      ? proof.grants
      : undefined;
  return checked.map((row, i) => {
    const result = assess(
      row.id,
      row.electron,
      row.tauri,
      expectations?.[i],
      verified,
    );
    requireProof(
      row.delta === result.delta && row.comparison === result.comparison,
    );
    return result;
  });
}
