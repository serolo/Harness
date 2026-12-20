export class StagingGateError extends Error {}

// Even a valid CLI report may contain case arguments or local paths.
function counters(section, keys) {
  const counts = {};
  for (const key of keys) {
    const value = section?.[key];
    if (Number.isSafeInteger(value) && value >= 0) counts[key] = value;
  }
  return Object.keys(counts).length ? counts : undefined;
}

const errorCheck = 'error cases';
const heldOutKeys = [
  'seed',
  'fresh',
  'perturbed',
  'failed',
  'accepted',
  'ill_typed',
];
export const heldOutCounts = (section) => counters(section, heldOutKeys);

function checksPassed(checks) {
  const names = new Set();
  for (const check of checks) {
    const name = check?.name;
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      names.has(name) ||
      check.passed !== true
    )
      return false;
    names.add(name);
  }
  // Require explicit proof of the check that rejected the original adapter.
  return names.has(errorCheck);
}

export function readStagingGate({ status, stdout, stderr, error, signal }) {
  let gate;
  try {
    gate = JSON.parse(stdout);
  } catch {
    // SyntaxError messages can include excerpts of the rejected document.
  }
  const heldOut = heldOutCounts(gate?.held_out);
  const failures = Array.isArray(gate?.failed) ? gate.failed : undefined;
  const checks = Array.isArray(gate?.checks) ? gate.checks : [];
  if (
    status === 0 &&
    !error &&
    !signal &&
    gate?.passed === true &&
    failures?.length === 0 &&
    checksPassed(checks) &&
    heldOutKeys.every((key) => heldOut?.[key] !== undefined)
  )
    return gate;
  const errorCases = checks.find((check) => check?.name === errorCheck);
  throw new StagingGateError(
    JSON.stringify({
      status: Number.isSafeInteger(status) ? status : null,
      outputBytes: Buffer.byteLength(stdout ?? ''),
      errorBytes: Buffer.byteLength(stderr ?? ''),
      passed: typeof gate?.passed === 'boolean' ? gate.passed : undefined,
      failed: failures?.includes(errorCheck) ? [errorCheck] : undefined,
      checks:
        typeof errorCases?.passed === 'boolean'
          ? [{ name: errorCheck, passed: errorCases.passed }]
          : undefined,
      behavior: counters(gate?.behavior, ['matched', 'total']),
      held_out: heldOut,
      comparison: counters(gate?.comparison, ['known_diffs', 'dropped']),
      progress: counters(gate?.progress, ['known_failing']),
    }),
  );
}
