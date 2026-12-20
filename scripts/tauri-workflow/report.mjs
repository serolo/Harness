import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  realpath,
  readdir,
  rename,
  rmdir,
  unlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  discardPublication,
  exitFor,
  fields,
  list,
  reportRows,
  publicationIdentity,
  reviewed,
} from './observations.mjs';
import { rustReceipt } from './rust-evidence.mjs';
import { scenarios } from './scenarios.mjs';

const catalogDigest = createHash('sha256')
  .update(JSON.stringify(scenarios))
  .digest('hex');
const keys = [
  'schemaVersion',
  'mode',
  'head',
  'sourceDigest',
  'catalogDigest',
  'baselineDigest',
  'inventoryDigest',
  'architecture',
  'node',
  'overlap',
  'cleanup',
  'offline',
  'rust',
  'rows',
  'exitCode',
  'failures',
];
const stages = [
  'preflight',
  'inventory',
  'baseline',
  'build',
  'rust',
  'clean',
  'changed',
  'cleanup',
  'interrupted',
  'source-drift',
  'evidence',
  'publish',
];
const inventory = {
  scope: 'Union of development modes. Counts do not imply access in this run.',
  commands: { restricted: 64, shared: 214 },
  events: { restricted: 7, shared: 24 },
  streams: { restricted: 6, shared: 11 },
  unavailable: 172,
};
const limit = 64 * 1024;

function check(valid) {
  if (!valid) throw Error('Invalid workflow report');
}

function hex(value, length = 64) {
  return (
    typeof value === 'string' &&
    value.length === length &&
    /^[a-f0-9]+$/.test(value)
  );
}

function validate(data) {
  check(
    data.schemaVersion === 1 &&
      ['candidate', 'normal', 'with-rust'].includes(data.mode),
  );
  check(
    hex(data.head, 40) &&
      hex(data.sourceDigest) &&
      hex(data.inventoryDigest) &&
      data.catalogDigest === catalogDigest,
  );
  check(
    data.architecture === 'arm64' &&
      typeof data.node === 'string' &&
      /^v\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(data.node),
  );
  check(
    [data.overlap, data.offline, data.cleanup].every(
      (value) => typeof value === 'boolean',
    ),
  );
  check(Array.isArray(data.failures) && data.failures.length <= stages.length);
  data.failures = list(data.failures, data.failures.length);
  check(
    data.failures.every((stage) => stages.includes(stage)) &&
      data.failures.length === new Set(data.failures).size,
  );
  const failed = data.failures.length > 0;
  const candidate = data.mode === 'candidate';
  check(Array.isArray(data.rows));
  const collected = data.rows.length > 0;
  check(
    candidate
      ? data.baselineDigest === null
      : hex(data.baselineDigest) ||
          (failed && !collected && data.baselineDigest === null),
  );
  const passed =
    data.mode === 'with-rust' && isDeepStrictEqual(data.rust, rustReceipt);
  const receipt = passed
    ? rustReceipt
    : { status: data.mode === 'with-rust' ? 'failed' : 'not-requested' };
  check(isDeepStrictEqual(fields(data.rust, Object.keys(receipt)), receipt));
  if (receipt.status === 'failed') check(failed && !collected);
  if (data.failures.includes('rust')) check(receipt.status === 'failed');
  data.rust = receipt;
  if (data.baselineDigest === null) {
    check(!Object.hasOwn(data, 'expectations') || data.expectations === null);
    data.expectations = null;
  } else {
    data.expectations = reviewed({
      schemaVersion: data.schemaVersion,
      catalogDigest,
      rows: data.expectations,
    });
  }
  if (collected) {
    // Failed runs may report partial observations, but can never retain
    // protected credit from a previously successful comparison.
    if (failed || !data.cleanup || !data.offline || !data.overlap)
      discardPublication(data.rows);
    data.rows = reportRows(
      data.rows,
      data.expectations,
      publicationIdentity(data),
    );
    if (!data.overlap || !data.offline) {
      const stopped = data.failures.find(
        (f) => f === 'clean' || f === 'changed',
      );
      check(stopped && data.overlap === data.offline);
      // A failed teardown can still have valid observations. If the clean
      // session failed, no measured changed session can have followed it.
      if (stopped === 'clean')
        check(
          data.rows.every(
            (row) =>
              row.id.startsWith('clean.') ||
              (row.electron === 'unverified' && row.tauri === 'unverified'),
          ),
        );
    }
  } else {
    check(failed);
    data.rows = list(data.rows, 0);
  }
  check(data.cleanup ? !data.failures.includes('cleanup') : failed);
  check(data.exitCode === (failed ? 2 : exitFor(data.rows)));
  return data;
}

function limitation(row, scope) {
  if (row.delta === 'boundary-failure')
    return 'Unexpected access. Stop and review isolation.';
  if (row.comparison === 'unverified')
    return 'A trustworthy pair could not be established.';
  if (row.tauri === 'broken') return 'A required control or effect failed.';
  if (row.id === 'clean.integrations' && row.comparison === 'equivalent')
    return 'Electron checks that Jira Refresh is enabled. Tauri verifies simulated Jira sign-in, cancellation, renewal and logout. Real accounts and GitHub management stay unavailable.';
  if (row.id === 'clean.environment' && row.comparison === 'equivalent')
    return 'Electron checks both Add controls. Tauri edits disposable samples and verifies persistence and removal. Nothing runs or connects.';
  if (row.id === 'clean.agents' && row.comparison === 'equivalent')
    return 'Electron checks Claude method choices. Tauri exercises simulated Claude Code and Codex connections. Real sign-in remains separate.';
  if (row.id === 'clean.project' && row.comparison === 'equivalent')
    return 'Electron checks the menu. Tauri registers and removes a synthetic checkout. Cloning stays unavailable.';
  if (row.id.endsWith('.changes')) {
    if (row.tauri === 'error-zero')
      return 'Query failed. Displayed zero counts cannot establish a clean tree.';
    if (row.tauri === 'error-hidden')
      return 'Query failed. No counts were shown.';
    if (row.electron !== row.tauri)
      return 'The view disagrees with the sealed Git state.';
  }
  if (row.comparison === 'equivalent')
    return 'Only the listed behavior was exercised.';
  if (scope === 'fixture')
    return 'Separate fixture support gives no default-shell proof.';
  if (scope === 'missing')
    return 'Missing default access. See the listed routes.';
  return 'Only the indicated subset of controls is available.';
}

function model(input) {
  // Invalid metadata must also consume the publication. Never invoke a getter
  // to discover rows on a malformed report.
  const rows = Object.getOwnPropertyDescriptor(input, 'rows')?.value;
  try {
    return validatedModel(input);
  } finally {
    discardPublication(rows);
  }
}

function validatedModel(input) {
  const enriched = Object.hasOwn(input, 'summary');
  const inputKeys = [...keys];
  if (Object.hasOwn(input, 'expectations')) inputKeys.push('expectations');
  if (enriched) inputKeys.push('summary', 'details', 'inventory');
  const data = validate(fields(input, inputKeys));
  const counts = {};
  const details = data.rows.map((row, i) => {
    counts[row.delta] = (counts[row.delta] ?? 0) + 1;
    const scenario = scenarios[i];
    return {
      ...scenario,
      evidence: 'Paired desktop UI',
      limitation: limitation(row, scenario.scope),
    };
  });
  const summary = {
    result:
      data.exitCode === 2
        ? 'incomplete'
        : data.mode === 'candidate'
          ? 'ungated candidate'
          : data.exitCode === 1
            ? 'review required'
            : 'reviewed outcomes unchanged',
    production: 'NO-GO',
    required: scenarios.length,
    recorded: data.rows.filter(
      (row) => row.electron !== 'unverified' && row.tauri !== 'unverified',
    ).length,
    counts,
    profiles: 'Disposable synthetic pairs only',
    rustScope: 'Git decision logic only. No UI or default Changes credit.',
  };
  if (enriched)
    check(
      isDeepStrictEqual(summary, data.summary) &&
        isDeepStrictEqual(details, data.details) &&
        isDeepStrictEqual(inventory, data.inventory),
    );
  return { ...data, summary, details, inventory };
}

function priority(row) {
  if (!['unchanged', 'known-gap', 'candidate'].includes(row.delta)) return 0;
  if (row.comparison === 'equivalent') return 3;
  return row.scope === 'fixture' ? 2 : 1;
}

function markdown(data) {
  const { summary, mode, rust } = data;
  const suffix = mode === 'normal' ? '' : ' -- --' + mode;
  const rows = data.rows
    .map((row, i) => ({
      ...row,
      ...data.details[i],
      expected: data.expectations?.[i],
    }))
    .sort((a, b) => priority(a) - priority(b));
  const lines = [
    '# Desktop workflow comparison',
    '',
    `**${summary.result}** · ${summary.recorded}/${summary.required} recorded · exit ${data.exitCode}`,
    '',
    'Production Tauri remains **NO-GO**. ' + summary.profiles + '.',
    mode === 'candidate'
      ? 'Candidate evidence cannot approve a baseline.'
      : 'Known gaps remain visible even on a successful run.',
    '',
    'Reproduce with `npm run tauri:compare' + suffix + '`.',
    '',
    `Schema ${data.schemaVersion} · ${mode} · macOS ${data.architecture} · Node ${data.node}`,
    '',
    `Offline ${data.offline} · simultaneous readiness ${data.overlap} · cleanup ${data.cleanup}`,
    '',
  ];
  if (data.failures.length)
    lines.push('**Failed checks** · ' + data.failures.join(', '), '');
  for (const [delta, count] of Object.entries(summary.counts))
    lines.push('- ' + delta + ' × ' + count);
  if (rows.length)
    lines.push(
      '',
      '## Paired desktop UI in the default shell',
      '',
      '| Scenario | Electron expected | Electron observed | Tauri expected | Tauri observed | Comparison | Delta |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      ...rows.map(
        (r) =>
          '| ' +
          [
            r.id,
            r.expected?.electron ?? '—',
            r.electron,
            r.expected?.tauri ?? '—',
            r.tauri,
            r.comparison,
            r.delta,
          ].join(' | ') +
          ' |',
      ),
    );
  for (const row of rows)
    lines.push(
      '',
      '### ' + row.id + ' · ' + row.scope,
      '',
      row.action + '. ' + row.limitation,
      '',
      row.next,
      '',
      row.routes.map((route) => '`' + route + '`').join(' · '),
    );
  lines.push(
    '',
    '## Separate evidence',
    '',
    'Rust Anything · ' +
      rust.status +
      (rust.status === 'passed'
        ? ` · ${rust.fingerprint} · ${rust.matched} recordings · ${rust.gitCases} Git cases`
        : ''),
    '',
    summary.rustScope,
    '',
    'The separate terminal smoke and Tauri 33 staging proof cover execution outside this UI comparison.',
    '',
    inventory.scope,
    '',
    'Restricted routes across all modes include ' +
      ['commands', 'events', 'streams']
        .map(
          (key) =>
            inventory[key].restricted + '/' + inventory[key].shared + ' ' + key,
        )
        .join(', ') +
      '. ' +
      inventory.unavailable +
      ' routes are unavailable.',
    '',
    '## Input fingerprints',
    '',
  );
  for (const name of [
    'head',
    'sourceDigest',
    'catalogDigest',
    'baselineDigest',
    'inventoryDigest',
  ])
    lines.push('- ' + name + ' · `' + (data[name] ?? 'absent') + '`');
  return lines.join('\n') + '\n';
}

export function renderMarkdown(report) {
  return markdown(model(report));
}

async function owned(directory) {
  const identity = await lstat(directory);
  return async () => {
    const st = await lstat(directory);
    check(
      st.isDirectory() &&
        st.uid === process.getuid() &&
        !(st.mode & 0o077) &&
        st.dev === identity.dev &&
        st.ino === identity.ino &&
        (await realpath(directory)) === directory,
    );
  };
}

async function writeExclusive(path, contents, created) {
  const file = await open(
    path,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      constants.O_NOFOLLOW,
    0o600,
  );
  try {
    const identity = await file.stat();
    created.push({ path, identity });
    await file.writeFile(contents);
    await file.sync();
    const stat = await file.stat();
    check(stat.nlink === 1 && stat.size === Buffer.byteLength(contents));
  } finally {
    await file.close();
  }
}

async function assertOwnedFile({ path, identity }) {
  const st = await lstat(path);
  check(
    st.isFile() &&
      st.dev === identity.dev &&
      st.ino === identity.ino &&
      st.uid === process.getuid() &&
      !(st.mode & 0o077) &&
      st.nlink === 1,
  );
}

async function publish(directory, files, signal) {
  signal?.throwIfAborted();
  // macOS exposes its per-user temporary directory through /var. Only
  // canonicalize this trusted prefix, never the supplied report leaf.
  const parent =
    dirname(directory) === tmpdir()
      ? join(await realpath(tmpdir()), directory.slice(tmpdir().length))
      : resolve(directory);
  const parentOwned = await owned(parent);
  await parentOwned();
  const label = 'run-' + randomUUID();
  const pending = join(parent, '.pending-' + label);
  const target = join(parent, label);
  await mkdir(pending, { mode: 0o700 });
  const pendingOwned = await owned(pending);
  const created = [];
  try {
    for (const [name, contents] of files) {
      await parentOwned();
      await pendingOwned();
      await writeExclusive(join(pending, name), contents, created);
    }
    await parentOwned();
    await pendingOwned();
    check((await readdir(pending)).length === files.length);
    for (const file of created) await assertOwnedFile(file);
    const present = await lstat(target).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    check(!present);
    signal?.throwIfAborted();
    await rename(pending, target);
    return label;
  } catch {
    await parentOwned();
    await pendingOwned();
    for (const file of created) {
      await assertOwnedFile(file);
      await unlink(file.path);
    }
    await rmdir(pending);
    throw Error('Report publication interrupted');
  }
}

export async function publishReport(directory, report, signal) {
  try {
    const data = model(report);
    const files = [
      ['report.json', JSON.stringify(data, null, 2) + '\n'],
      ['report.md', markdown(data)],
    ];
    for (const [, contents] of files)
      check(Buffer.byteLength(contents) <= limit);
    return await publish(directory, files, signal);
  } catch {
    throw Error('Workflow report unavailable');
  }
}
