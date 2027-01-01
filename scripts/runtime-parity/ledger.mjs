// Static evidence only. Do not import the launcher or open a session here.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (name) => readFileSync(resolve(root, name), 'utf8');
const shell = 'spikes/tauri-dev-shell';
const native = shell + '/src-tauri/src';
const sidecar = 'src/main/tauri';
const ledger = 'plans/rust-sidecar-coverage.md';
const lines = (text) => text.trim().split(/\s+/);

// A new spelling must get a deliberate policy entry. Presence of a string
// literal (including negative controls) is never evidence of authorization.
const policies = [
  [
    'daily + imported',
    'read model',
    'current profile only, reject foreign IDs',
    'app:ping project:list workspace:list workspace:get',
  ],
  [
    'daily + imported repository',
    'workspace',
    'pinned checkout HEAD, deny replacement',
    'project:getCurrentBranch',
  ],
  [
    'daily',
    'workspace',
    'read branches and names within pinned project',
    'project:listBranches workspace:suggestNames',
  ],
  [
    'daily',
    'project registration',
    'picker selection and one-use grants, reject stale owner',
    'project:pickDirectory project:add project:remove',
  ],
  [
    'daily',
    'workspace',
    'single-use preview, journal mutation, post-commit feed, retain primary',
    'workspace:archivePreview workspace:archive workspace:archiveStream workspace:create workspace:restore workspace:update',
  ],
  [
    'daily',
    'workspace',
    'live feed only, suppress retired delivery',
    'workspace:created workspace:archived workspace:updated workspace:status',
  ],
  [
    'daily',
    'settings',
    'bounded project or global reads, one event after commit',
    'settings:getEffective settings:getProvenance settings:getIssues settings:set settings:getProject settings:setProject settings:setProjectLayer settings:changed',
  ],
  [
    'daily',
    'sound preview',
    'local allowlisted selection only',
    'notifications:previewSound',
  ],
  [
    'daily',
    'PTY',
    'owned cwd, 4 terminals, 8 credits, 32 KiB chunks, 64 KiB writes, confirm close',
    'pty:open pty:write pty:resize pty:requestClose pty:close',
  ],
  [
    'daily review',
    'workspace review',
    'Development listing bound to selected README.md',
    'workspace:listDirectory workspace:readFile',
  ],
  [
    'daily review + private workbench/staging',
    'Git workbench',
    'scope working changes to exact listing, reject stale file',
    'git:fileChange git:workingChanges',
  ],
  [
    'daily review + private diff',
    'combined diff',
    'selection ticket, reject stale or replaced paths',
    'diff:query diff:fileQuery',
  ],
  ['private diff', 'diff', 'read menu only', 'diff:menu'],
  [
    'private staging',
    'Git staging',
    'index mutation and scoped change notification',
    'git:stage git:unstage diff:changed',
  ],
  [
    'daily review + private GitHub',
    'offline GitHub',
    'exact selectors, offline disconnected result in daily',
    'github:getWorkspacePr github:listIssues github:listPrs',
  ],
  [
    'private GitHub',
    'GitHub fixture',
    'bounded fixture projection only',
    'github:findOpenPr github:getPrWorkspace github:getPrActivityPage github:listWorkspacePrs',
  ],
  [
    'daily review',
    'analytics',
    'latest overview ticket per scope only',
    'observability:dashboard',
  ],
  [
    'daily review + private chat',
    'ordinary chat',
    'ordered reads, scoped grants, at most 8 tabs',
    'chat:contexts:list chat:history chat:contexts:create chat:contexts:rename chat:contexts:close',
  ],
  [
    'daily review + private chat actions',
    'ordinary fork',
    'independent claims, no rearm after clear or detach',
    'chat:contexts:fork chat:clear chat:clearContext',
  ],
  [
    'daily review + private chat stream',
    'ordinary stream',
    'explicit Send or Resume, bound Stop target, no automatic provider',
    'turn:start turn:interruptContext turn:forceInterruptContext',
  ],
  [
    'private runs',
    'fixture runs',
    'scoped fixture start, list and stop only',
    'run:start run:list run:stop',
  ],
  [
    'private knowledge',
    'knowledge',
    'offline projections only, deny creation',
    'knowledge:config knowledge:listPages knowledge:search knowledge:getPage knowledge:history knowledge:listProposals',
  ],
  [
    'private rejection',
    'knowledge',
    'one pending decision, project-only event',
    'knowledge:rejectProposal knowledge:changed',
  ],
  [
    'private approval',
    'knowledge',
    'current synthetic base only, conflict without write',
    'knowledge:acceptProposal',
  ],
  [
    'private sign-in',
    'agent sign-in',
    'disposable grant only, never return credentials',
    'harness:list onboarding:login __harness:disconnectDisposableAgent',
  ],
  [
    'private import',
    'verified repository',
    'broker only, single authorized project',
    '__harness:authorizedRepositoryProject',
  ],
  [
    'daily review',
    'offline stores',
    'revision and lease bound simulations only',
    '__harness:offlineAgents __harness:offlineEnvironment __harness:offlineIntegrations',
  ],
  [
    'daily',
    'broker',
    'mode and scoped feed, no renderer-provided grant',
    '__harness:runtimeMode __harness:workspaceReviewEnabled __harness:workspaceEvents',
  ],
  [
    'probe only',
    'broker',
    'discovery may return false, never grant from probe',
    '__harness:fixtureGithubReadsEnabled __harness:agentSignInEnabled __harness:fixtureRunsEnabled __harness:fixtureKnowledgeApprovalEnabled __harness:fixtureKnowledgeRejectionEnabled __harness:fixtureKnowledgeEnabled __harness:fixtureDiffEnabled __harness:fixtureGitWorkbenchEnabled __harness:fixtureGitStagingEnabled __harness:fixtureChatEnabled __harness:fixtureChatEditEnabled __harness:fixtureChatActionsEnabled __harness:fixtureChatStreamEnabled __harness:fixtureChatResumeEnabled __harness:fixtureChatForkStreamEnabled',
  ],
];

function sources(directory, suffix) {
  return readdirSync(resolve(root, directory))
    .sort()
    .filter(
      (name) =>
        name.endsWith(suffix) &&
        !name.endsWith('.test.ts') &&
        !name.endsWith('_tests.rs'),
    )
    .map((name) => [
      name,
      read(directory + '/' + name).split('#[cfg(test)]')[0],
    ]);
}

function inventory() {
  const locations = new Map();
  for (const [name, text] of [
    ...sources(shell + '/src', '.ts'),
    ...sources(sidecar, '.ts'),
    ...sources(native, '.rs'),
  ]) {
    const routes = new Set(
      [...text.matchAll(/['"]([a-z_]+(?::[a-zA-Z_0-9-]+)+)['"]/g)].map(
        (match) => match[1],
      ),
    );
    for (const route of routes) {
      if (
        route.startsWith('node:') ||
        [
          'main:1',
          'workflow:workflow',
          'shutdown:workflow',
          'reload:workflow',
        ].includes(route)
      )
        continue;
      if (!locations.has(route)) locations.set(route, []);
      locations.get(route).push(name);
    }
  }
  return locations;
}

function contract() {
  const kinds = new Map();
  for (const [, kind, body] of read('src/shared/ipc.ts').matchAll(
    /export interface (Commands|Events|StreamChannels) \{([\s\S]*?)^\}/gm,
  )) {
    for (const [, route] of body.matchAll(/^ {2}'([^']+)':/gm)) {
      if (!kinds.has(route)) kinds.set(route, []);
      kinds.get(route).push(kind);
    }
  }
  return kinds;
}

function testIndex() {
  const files = [
    shell + '/src/transport.test.ts',
    shell + '/src/transport.combinedDiff.test.ts',
    ...readdirSync(resolve(root, sidecar))
      .filter((f) => f.endsWith('.test.ts'))
      .sort()
      .map((f) => sidecar + '/' + f),
  ];
  const refs = new Map();
  for (const file of files) {
    read(file)
      .split('\n')
      .forEach((line, i) => {
        for (const [, token] of line.matchAll(
          /['"]([a-z_][a-zA-Z_0-9:-]*)['"]/g,
        )) {
          if (!refs.has(token))
            refs.set(token, file.split('/').pop() + ':' + (i + 1));
        }
      });
  }
  return refs;
}

const controls = {
  ready: 'admit after bootstrap, exclusive ownership and recovery',
  request: 'authorize per owner, bound live requests',
  response: 'match generation, request and sequence',
  staging_scratch: 'private staging scratch only',
  error: 'typed sanitized failure',
  stream_start: 'admit one scoped stream',
  stream_chunk: 'ordered delivery to live subscriber',
  stream_credit: 'replenish bounded producer credit',
  stream_end: 'single terminal delivery',
  stream_cancel: 'cancel only the original target',
  workspace_retire: 'revoke document before replacement reads',
  event: 'live scoped post-commit feed',
  shutdown: 'stop admission and drain',
  shutdown_ack: 'acknowledge cleanup before exit',
};

function requireNames(label, actual, expected) {
  const names = [...actual].sort();
  if (names.join(' ') !== [...expected].sort().join(' '))
    throw new Error(label + ' changed. Review ' + names.join(' '));
}

const retirement = {
  retiredCombinedList: [
    'invalidate the old diff list',
    'transport.combinedDiff.test.ts',
  ],
  retiredIntegrationsLease: [
    'reject obsolete integrations replies',
    'transport.test.ts',
  ],
  retiredEnvironmentLease: [
    'reject obsolete environment replies',
    'transport.test.ts',
  ],
};

function verifyControls() {
  for (const source of [
    shell + '/src/transport.ts',
    native + '/supervisor.rs',
  ]) {
    const messages = new Set(
      [...read(source).matchAll(/['"](retired[A-Z]\w+)['"]/g)].map((m) => m[1]),
    );
    requireNames(
      source + ' retirement messages',
      messages,
      Object.keys(retirement),
    );
  }
  const quoted = (text) =>
    [...text.matchAll(/['"](\w+)['"]/g)].map((m) => m[1]);
  const frames = read(sidecar + '/devShellSidecar.ts')
    .split('type DevShellFrameKind =')[1]
    .split(';')[0];
  const protocol = read(native + '/protocol.rs')
    .split('frame.kind.as_str(),')[1]
    .split(')')[0];
  requireNames('sidecar frames', quoted(frames), Object.keys(controls));
  requireNames('native frames', quoted(protocol), Object.keys(controls));
  const bridge = read(shell + '/src/transport.ts')
    .split('const DEV_SHELL_BRIDGE_COMMANDS =')[1]
    .split('}')[0];
  const handlers = read(native + '/lib.rs')
    .split('tauri::generate_handler![')[1]
    .split(']')[0];
  const expected = lines(
    'dev_shell_invoke dev_shell_stream_start dev_shell_stream_cancel',
  );
  requireNames('transport bridge', quoted(bridge), expected);
  requireNames('Tauri handlers', handlers.match(/\w+/g), expected);
}

export function renderLedger() {
  verifyControls();
  const kinds = contract(),
    refs = testIndex(),
    locations = inventory();
  if (!read(sidecar + '/devShellPty.test.ts').includes('registry.grant('))
    throw new Error('Missing PTY credit check');
  refs.set('stream_credit', 'devShellPty.test.ts (registry.grant)');
  function anchor(key) {
    if (!refs.has(key)) throw new Error('Missing test reference for ' + key);
    return refs.get(key);
  }
  const rows = [],
    reviewed = new Set();
  for (const [mode, owner, effect, routes] of policies) {
    for (const route of lines(routes)) {
      if (reviewed.has(route)) throw new Error('Duplicate policy ' + route);
      reviewed.add(route);
      if (!route.startsWith('__harness:') && !kinds.has(route))
        throw new Error('Missing shared contract ' + route);
      rows.push(
        [
          '`' + route + '`',
          kinds.get(route)?.join('/') ?? 'Internal',
          mode,
          owner,
          effect,
          locations.get(route)?.join(', '),
          anchor(route),
        ].join(' | '),
      );
    }
  }
  const denied = [];
  for (const [route, types] of kinds) {
    if (reviewed.has(route)) continue;
    denied.push(
      [
        '`' + route + '`',
        types.join('/'),
        'transport.runtime.test.ts (denial matrix)',
      ].join(' | '),
    );
  }
  // The broker exercises proposal creation as a negative control only.
  requireNames('live channel inventory', locations.keys(), [
    ...reviewed,
    'knowledge:createProposal',
  ]);
  return [
    '# Rust migration coverage ledger',
    '',
    'Baseline 276569d. Run `node scripts/runtime-parity/ledger.mjs --check` to detect drift. Review policy changes in the generator before refreshing this document with `--print`.',
    '',
    '## Reading the ledger',
    '',
    'Each row identifies a distinct channel. Commands and streams originate at the Tauri transport. Events flow back to the registered document. Internal operations are broker controls. All operations require current generation and ownership. Reject malformed payloads, revoked grants and unknown channels without effects. Never replay writes after lost replies.',
    '',
    'Daily means the disposable synthetic session. Daily review requires the ordinary workspace review grant. Preserve these paths in Rust. Private and imported variants are denied in daily development. Port retained tests in isolation or document retirement before deletion. Probe results never authorize operations.',
    '',
    'The owner column gives the proposed Rust responsibility. Source hits are quoted literals in shell/src, src/main/tauri and shell/src-tauri/src, including guards and negative controls. The scanner does not infer authorization from source hits or resolve computed names. Shared names come from src/shared/ipc.ts. Shell means spikes/tauri-dev-shell.',
    '',
    'Test references point to a matching literal in shell/src/transport*.test.ts or src/main/tauri/*.test.ts. These are investigation anchors only. Confirm assertions, mode and actual execution before closing a row. The daily Vitest configuration excludes src/main/tauri. No row constitutes a parity pass.',
    '',
    '## Reviewed routes (' + rows.length + ')',
    '',
    'Operation | Kind | Mode | Rust owner | State, effect or restriction | Source hits | Test anchor',
    '--- | --- | --- | --- | --- | --- | ---',
    ...rows,
    '',
    '## Control frames',
    '',
    'Rust supervisor and devShellSidecar.ts exchange authenticated ordered frames. Keep the 64 KiB request, 1 MiB response, 128 KiB sidecar input and 2 MiB supervisor buffer limits. Preserve 32 live requests and 4096 requests per generation.',
    '',
    'Frame | Required outcome | Test anchor',
    '--- | --- | ---',
    ...Object.entries(controls).map(([frame, outcome]) =>
      [frame, outcome, anchor(frame)].join(' | '),
    ),
    '',
    '## Native retirement messages',
    '',
    'Message | Expected effect | Test anchor',
    '--- | --- | ---',
    ...Object.entries(retirement).map(([key, [effect, file]]) => {
      const line = read(shell + '/src/' + file)
        .split('\n')
        .findIndex((s) => s.includes(key));
      if (line < 0) throw new Error('Missing retirement test for ' + key);
      return [key, effect, file + ':' + (line + 1)].join(' | ');
    }),
    '',
    '## Lifecycle and special operations',
    '',
    'Operation | Owner and expected boundary | Evidence to review',
    '--- | --- | ---',
    'dev_shell_invoke | broker validates request and typed errors | transport.test.ts',
    'dev_shell_stream_start | broker validates stream and document | transport.test.ts',
    'dev_shell_stream_cancel | broker binds original stream owner | transport.test.ts',
    'Launch | scripts/dev.mjs rejects flags and overrides | scripts/dev.test.ts',
    'Stage and seed | scripts/tauri-dev-shell.mjs uses staged Node and SQLite before ready | npm run tauri:dev:stage and npm run dev, capture.ts uses insertDevelopment',
    'Recovery | devShellOrdinaryChat.ts reconciles interrupted turns once before traffic, explicit Resume only | devShellOrdinaryResumeSqlite.test.ts',
    'Restart | supervisor.rs invalidates grants, allows one restart, then opens circuit | supervisor.rs:7110 and :7605, native crash equivalence pending',
    'Quit | scripts/tauri-dev-shell.mjs checks descendants and residue, retains uncertain roots | supervisor.rs:7862 and ordinary quit, forced app death pending',
    'Offline agents | read, begin, complete, cancel, configure, remove, disconnect, installed, missing, error | devShellOfflineAgents.test.ts',
    'Offline environment | read, prepare, commit, cancel | devShellOfflineEnvironment.test.ts',
    'Offline integrations | read, sample, refresh, begin, cancel, complete, logout | devShellOfflineIntegrationsStore.test.ts',
    'Native test oracle | analytics_tests.rs invokes Node for comparison only | retain as isolated test tooling',
    '',
    '## Denied shared channels (' + denied.length + ')',
    '',
    'Keep denied at transport and broker. No sidecar dispatch, user data access, event delivery or mutation. Test anchors may cover denials in a different mode.',
    '',
    'Operation | Kind | Test anchor',
    '--- | --- | ---',
    ...denied.sort(),
    '',
  ].join('\n');
}

export function checkLedger(markdown = read(ledger)) {
  if (markdown !== renderLedger())
    throw new Error(
      'Runtime coverage ledger differs from source. Review policy and evidence before updating.',
    );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (process.argv[2] === '--print') process.stdout.write(renderLedger());
  else if (process.argv[2] === '--check') {
    checkLedger();
    console.log('Runtime coverage ledger matches source.');
  } else throw new Error('Expected --check or --print');
}
