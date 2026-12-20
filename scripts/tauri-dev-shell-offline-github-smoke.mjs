#!/usr/bin/env node
// Keep faults, output assertions and crash control outside every shipped build.
import {
  cp,
  lstat,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { scenarios } from './tauri-workflow/scenarios.mjs';
import { treeDigest } from './tauri-dev-shell-profile-smoke.mjs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compare } from './tauri-workflow/observations.mjs';
import {
  consumeChatEvidence,
  consumeRegistrationEvidence,
  consumeAgentsEvidence,
  consumeEnvironmentEvidence,
  consumeIntegrationsEvidence,
  consumeLocationEvidence,
} from './tauri-workflow/tauri.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shell = 'spikes/tauri-dev-shell';
function check(ok) {
  if (!ok) throw new Error('Offline GitHub proof incomplete');
}

// Check the fault outside the driver, after both sessions have closed.
export function assertPickerProbe(clean, changed) {
  const verifiedRun = clean?.[16]?.outcome === 'completed-reloaded';
  if (verifiedRun) {
    const receipts = [
      consumeChatEvidence(clean),
      consumeRegistrationEvidence(clean),
      consumeAgentsEvidence(clean),
      consumeLocationEvidence(clean),
      consumeEnvironmentEvidence(clean),
      consumeIntegrationsEvidence(clean),
    ];
    check(receipts.every(Boolean));
  }
  const { rows } = JSON.parse(
    readFileSync(
      join(root, 'scripts/tauri-workflow/baseline-tauri-36.json'),
      'utf8',
    ),
  );
  const target = rows.map(({ id, tauri }) => ({
    id,
    outcome:
      id === 'clean.integrations' && verifiedRun
        ? 'managed'
        : id === 'clean.environment' && verifiedRun
          ? 'editable'
          : id === 'clean.agents' && verifiedRun
            ? 'cli-and-key'
            : id === 'clean.project' && verifiedRun
              ? 'menu-only'
              : id === 'clean.location' && verifiedRun
                ? 'both'
                : id === 'clean.chat' && verifiedRun
                  ? 'completed-reloaded'
                  : id === 'clean.github'
                    ? 'disconnected'
                    : id === 'clean.prs' || id === 'clean.issues'
                      ? 'offered'
                      : tauri,
  }));
  const broken = target.map((row) =>
    row.id === 'clean.prs' ? { ...row, outcome: 'broken' } : row,
  );
  check(
    isDeepStrictEqual(clean, broken.slice(0, 17)) &&
      isDeepStrictEqual(changed, broken.slice(17)),
  );
  const electron = rows.map(({ id, electron }) => ({ id, outcome: electron }));
  const result = compare(electron, [...clean, ...changed], {
    schemaVersion: 1,
    catalogDigest: createHash('sha256')
      .update(JSON.stringify(scenarios))
      .digest('hex'),
    rows: rows.map((row, i) => ({ ...row, tauri: target[i].outcome })),
  });
  // This isolated picker probe has no live Electron peer. Verify the raw
  // receipts above, then require comparison to refuse all six protected matches.
  const losses = result.rows.filter((row) => row.delta === 'regression');
  check(losses.length === 1 && losses[0].id === 'clean.prs');
  if (verifiedRun) {
    check(
      result.exitCode === 2 &&
        result.rows[5].delta === 'boundary-failure' &&
        result.rows[12].delta === 'boundary-failure' &&
        result.rows[13].delta === 'boundary-failure' &&
        result.rows[14].delta === 'boundary-failure' &&
        result.rows.filter((row) => row.delta === 'boundary-failure').length ===
          6 &&
        result.rows[16].delta === 'boundary-failure' &&
        result.rows[7].delta === 'boundary-failure',
    );
  } else check(result.exitCode === 1);
}

// Only fixed transformations. Refuse ambiguous or changed anchors.
function replace(source, anchor, replacement) {
  check(source.split(anchor).length === 2);
  return source.replace(anchor, () => replacement);
}
async function instrument(dir) {
  const base = join(dir, shell, 'src-tauri/src');
  async function edit(file, transform) {
    const path = join(base, file);
    await writeFile(path, transform(await readFile(path, 'utf8')));
  }
  const probe = await readFile(
    join(root, 'scripts/tauri-workflow/github-recovery.rs'),
    'utf8',
  );
  await edit('workflow_comparison.rs', (source) => {
    // Reload can detach the previous document during a readiness poll.
    source = replace(
      source,
      'matches!(step, "ready" | "theme")',
      'matches!(step, "ready" | "theme" | "fresh")',
    );
    const [prefix, tail] = source.split(
      '    let expected = usize::from(saved);',
    );
    check(
      tail && tail.split('state.snapshot()["restartCount"] != 0').length === 3,
    );
    return (
      prefix +
      `
    let restarts = if token.fixture == "changed" { recovery(app, state)?; 1 } else { 0 };
    let expected = usize::from(saved);` +
      tail.replaceAll(
        'state.snapshot()["restartCount"] != 0',
        'state.snapshot()["restartCount"] != restarts',
      ) +
      '\n' +
      probe
    );
  });
  await edit('broker.rs', (source) =>
    replace(
      source,
      'app.state::<ManagedDevShell>()\n                    .offline_github_request(&app, ticket)',
      'crate::workflow_comparison::delayed(read, app.state::<ManagedDevShell>().offline_github_request(&app, ticket))',
    ),
  );
  await edit('workflow_comparison.js', (source) => {
    source = replace(
      source,
      "if (step === 'ready') {",
      `
      if(step==='fresh') {
        if(seen('initial'))return 0;
        mark('initial');
        return 1;
      }
      if (step === 'ready') {`,
    );
    source = replace(
      source,
      'switch (step) {',
      `switch (step) {
      case 'delay':
        if(!click('probe-new',byId('project-new-workspace',project)) ||
           !click('prs-open',byId('source-tab-pr',dialog))) return 0;
        return text(byId('pr-list',dialog))==='Loading…'?1:0;
      case 'cancel-delay':
        return click('probe-cancel',button(dialog,'Cancel'))&&!dialog?1:0;
      case 'closed-delay':
        return !dialog&&!byId('pr-item')&&!byId('github-list-error')?1:254;
      case 'failed-read':
        return byId('github-list-error',dialog)&&!byId('pr-item',dialog)?1:0;
      case 'retry-read':
        if(!click('probe-retry',button(dialog,'Retry preview')))return 0;
        return dialog?.querySelectorAll('[data-testid=pr-item]:disabled').length===2&&!byId('github-list-error',dialog)?1:0;
   `,
    );
    // Corrupt the visible title once in the clean fixture. The real comparison
    // must report just this one loss and still complete the following steps.
    return replace(
      source,
      'const painted = (item) => {',
      `
      if(pr && rows.length && !seen('fault')){
        mark('fault');
        rows[0].querySelector('span span').textContent='Incorrect sample';
      }
      const painted = (item) => {`,
    );
  });
}

export async function withPrivateWorkflow(instrumentCopy, exercise) {
  check(
    process.argv.length === 2 &&
      process.platform === 'darwin' &&
      process.arch === 'arm64',
  );
  const dir = await mkdtemp(
    join(await realpath(tmpdir()), 'harness-private-workflow-'),
  );
  const owner = await lstat(dir);
  const verify = async () => {
    const stat = await lstat(dir);
    check(
      stat.isDirectory() &&
        stat.uid === process.getuid() &&
        (stat.mode & 0o777) === 0o700 &&
        stat.dev === owner.dev &&
        stat.ino === owner.ino &&
        (await realpath(dir)) === dir,
    );
  };
  const controller = new AbortController();
  const stop = () => controller.abort();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);
  try {
    await verify();
    const files = [
      'package.json',
      'package-lock.json',
      'postcss.config.js',
      'tailwind.config.js',
      'tsconfig.json',
      'tsconfig.base.json',
      'tsconfig.shared.json',
      'tsconfig.preload.json',
      'tsconfig.main.json',
      'tsconfig.test.json',
      'tsconfig.renderer.json',
      'src',
      'scripts',
      'build',
      'spikes/tauri-read-model/src-tauri/icons/icon.png',
      'spikes/tauri-read-model/src-tauri/icons/icon.icns',
      ...[
        'index.html',
        'vite.config.ts',
        'tsconfig.json',
        'sidecar/package.json',
        'sidecar/package-lock.json',
        'src',
        'src-tauri',
      ].map((name) => join(shell, name)),
    ];
    for (const file of files) {
      await cp(join(root, file), join(dir, file), {
        recursive: true,
        errorOnExist: true,
        force: false,
        filter: async (path) => {
          const name = basename(path);
          if (
            path === join(root, shell, 'src-tauri/target') ||
            path === join(root, shell, 'src-tauri/gen') ||
            name === '.DS_Store' ||
            name === '.env' ||
            name.startsWith('.env.')
          )
            return false;
          check(!(await lstat(path)).isSymbolicLink());
          return true;
        },
      });
    }
    // Native SQLite build products include nested directories called gen.
    // Preserve the entire staged payload, including their parent directories.
    const resources = join(shell, 'src-tauri/resources/dev-shell');
    check(
      (await treeDigest(join(root, resources))) ===
        (await treeDigest(join(dir, resources))),
    );
    await symlink(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
    await instrumentCopy(dir);
    const { buildTauri, openTauri } = await import(
      pathToFileURL(join(dir, 'scripts/tauri-workflow/tauri.mjs')).href
    );
    console.log('Building private arm64 verification package');
    const dispose = await buildTauri(controller.signal);
    try {
      await exercise(dir, openTauri, controller.signal);
    } finally {
      await dispose();
    }
  } finally {
    for (const signal of ['SIGINT', 'SIGTERM']) process.off(signal, stop);
    await verify();
    await rm(dir, { recursive: true });
  }
}
async function run() {
  return withPrivateWorkflow(instrument, async (dir, openTauri, signal) => {
    const collect = async (fixture) => {
      console.log(
        fixture === 'clean'
          ? 'Checking visible picker corruption'
          : 'Checking cancellation, reload and crash',
      );
      const session = await openTauri(
        fixture,
        AbortSignal.any([signal, AbortSignal.timeout(120000)]),
      );
      try {
        return await session.run();
      } finally {
        await session.close();
      }
    };
    // Consume evidence in the same private module graph that owns the peer.
    const probe = await import(
      pathToFileURL(
        join(dir, 'scripts/tauri-dev-shell-offline-github-smoke.mjs'),
      ).href
    );
    const clean = await collect('clean');
    check(clean.at(-1)?.outcome === 'completed-reloaded');
    probe.assertPickerProbe(clean, await collect('changed'));
  });
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  run()
    .then(() =>
      console.log(
        'Offline GitHub packaged proof passed. One detected fault, one restart and clean shutdown.',
      ),
    )
    .catch((error) => {
      const stage = [
        'bundle-build',
        'bundle-owner',
        'bundle-residue',
        'architecture',
      ].includes(error?.category)
        ? error.category
        : 'verification';
      const phase = [
        'stage',
        'resources',
        'modules',
        'architecture',
        'node',
        'bundle-change',
        'launch',
        'pipe',
        'shutdown',
        'cleanup',
        'exit',
        'identity',
      ].find((tag) => error?.message === 'tauri-comparison-' + tag);
      console.error(
        'Offline GitHub packaged proof failed at ' + (phase ?? stage),
      );
      process.exitCode = 1;
    });
}
