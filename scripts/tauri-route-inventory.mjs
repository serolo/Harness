import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => readFileSync(join(root, name), 'utf8');
const output = 'reports/tauri-route-inventory.md';
const kinds = ['Commands', 'Events', 'StreamChannels'];

// Reviewed public surface by kind. Never use this report to grant runtime access.
const scopes = {
  Commands: {
    'Synthetic and imported reads':
      'app:ping project:list workspace:list workspace:get',
    'Synthetic or verified repository': 'project:getCurrentBranch',
    'Disposable project registration':
      'project:pickDirectory project:add project:remove',
    'Synthetic workspace':
      'project:listBranches workspace:suggestNames workspace:archivePreview workspace:archive workspace:restore workspace:update',
    'Owned terminal': 'pty:write pty:resize pty:close pty:requestClose',
    'Disposable Settings':
      'settings:getEffective settings:getProvenance settings:getIssues settings:set settings:getProject settings:setProject settings:setProjectLayer notifications:previewSound',
    'Ordinary synthetic and GitHub read fixture':
      'github:getWorkspacePr github:listPrs github:listIssues',
    'GitHub read fixture':
      'github:getPrWorkspace github:getPrActivityPage github:listWorkspacePrs github:findOpenPr',
    'Offline diff fixture': 'diff:menu',
    'Ordinary combined and offline diff fixture': 'diff:query diff:fileQuery',
    'Ordinary synthetic analytics': 'observability:dashboard',
    'Ordinary synthetic files': 'workspace:listDirectory workspace:readFile',
    'Ordinary synthetic and offline Git review':
      'git:workingChanges git:fileChange',
    'Offline Git staging fixture': 'git:stage git:unstage',
    'Ordinary and fixture offline chat': 'chat:contexts:list chat:history',
    'Ordinary and fixture offline tab editing':
      'chat:contexts:create chat:contexts:rename chat:contexts:close',
    'Ordinary and fixture offline history clearing':
      'chat:clearContext chat:clear',
    'Ordinary and fixture offline fork creation': 'chat:contexts:fork',
    'Ordinary and fixture offline streaming':
      'turn:interruptContext turn:forceInterruptContext',
    'Agent sign-in fixture': 'harness:list',
    'Run fixture': 'run:list run:stop',
    'Knowledge read fixture':
      'knowledge:config knowledge:listPages knowledge:search knowledge:getPage knowledge:history knowledge:listProposals',
    'Rejection or approval fixture': 'knowledge:rejectProposal',
    'Approval fixture': 'knowledge:acceptProposal',
  },
  Events: {
    'Synthetic workspace':
      'workspace:status workspace:created workspace:updated workspace:archived',
    'Disposable Settings': 'settings:changed',
    'Knowledge mutation fixtures': 'knowledge:changed',
    'Offline Git staging fixture': 'diff:changed',
  },
  StreamChannels: {
    'Synthetic workspace': 'workspace:create workspace:archiveStream',
    'Owned terminal': 'pty:open',
    'Agent sign-in fixture': 'onboarding:login',
    'Ordinary and fixture offline streaming': 'turn:start',
    'Run fixture': 'run:start',
  },
};

function parse(source) {
  return ts.createSourceFile('routes.ts', source, ts.ScriptTarget.Latest);
}

export function contractRoutes(source) {
  const result = Object.fromEntries(kinds.map((kind) => [kind, new Set()]));
  for (const node of parse(source).statements) {
    if (!ts.isInterfaceDeclaration(node) || !kinds.includes(node.name.text))
      continue;
    if (node.heritageClauses) throw new Error('Review inherited IPC routes');
    for (const member of node.members) {
      if (
        !ts.isPropertySignature(member) ||
        !(ts.isStringLiteral(member.name) || ts.isIdentifier(member.name))
      )
        throw new Error('Review computed IPC route');
      result[node.name.text].add(member.name.text);
    }
  }
  return result;
}

function routeLiterals(source) {
  const names = new Set();
  function visit(node) {
    if (ts.isStringLiteralLike(node)) names.add(node.text);
    ts.forEachChild(node, visit);
  }
  visit(parse(source));
  return names;
}

function sources(dir, pattern) {
  return readdirSync(join(root, dir))
    .filter((name) => pattern.test(name))
    .map((name) => read(join(dir, name)).split('#[cfg(test)]\nmod tests')[0])
    .join('\n');
}

export function renderInventory() {
  const contract = contractRoutes(read('src/shared/ipc.ts'));
  const renderer = routeLiterals(
    read('spikes/tauri-dev-shell/src/transport.ts'),
  );
  const rust = sources('spikes/tauri-dev-shell/src-tauri/src', /\.rs$/);
  const node = routeLiterals(sources('src/main/tauri', /^devShell\w+\.ts$/));
  const native = new Set([
    'notifications:previewSound',
    'project:pickDirectory',
  ]);
  const rows = [];
  const counts = [];
  const admitted = new Set();
  for (const kind of kinds) {
    const known = new Set();
    rows.push(
      '## ' + kind,
      '',
      '| Scope | Count | Routes |',
      '| --- | ---: | --- |',
    );
    const row = (scope, entries) => {
      rows.push(
        '| ' +
          scope +
          ' | ' +
          entries.length +
          ' | ' +
          entries
            .sort()
            .map((name) => '`' + name + '`')
            .join(', ') +
          ' |',
      );
    };
    for (const [scope, names] of Object.entries(scopes[kind])) {
      const entries = names.split(' ');
      for (const name of entries) {
        if (
          known.has(name) ||
          !contract[kind].has(name) ||
          !renderer.has(name) ||
          !rust.includes('"' + name + '"') ||
          (!native.has(name) && !node.has(name))
        ) {
          throw new Error(
            'Review Tauri route evidence for ' + kind + ' ' + name,
          );
        }
        known.add(name);
        admitted.add(name);
      }
      row(scope, entries);
    }
    const pending = [...contract[kind]]
      .filter((name) => !known.has(name))
      .sort();
    counts.push(
      '| ' +
        [kind, contract[kind].size, known.size, pending.length].join(' | ') +
        ' |',
    );
    for (const prefix of new Set(pending.map((name) => name.split(':')[0]))) {
      row(
        'Unavailable · ' + prefix,
        pending.filter((name) => name.split(':')[0] === prefix),
      );
    }
    rows.push('');
  }
  for (const names of Object.values(contract)) {
    for (const name of names) {
      if (renderer.has(name) && !admitted.has(name))
        throw new Error('Classify transport reference ' + name);
    }
  }
  return [
    '# Tauri development shell route inventory',
    '',
    'Generated by `node scripts/tauri-route-inventory.mjs --write`. Production Tauri remains **NO-GO**.',
    '',
    'Counts cover the union of development modes. Each admitted route has a reviewed scope and source references in the renderer, Rust and, where applicable, Node. These checks cannot prove runtime behavior or full feature parity. Private bridge controls are excluded. See the [migration backlog](../docs/tauri-route-parity.md#remaining-development-work) for workflow limits.',
    '',
    '| Kind | Shared | Admitted with restrictions | Unavailable |',
    '| --- | ---: | ---: | ---: |',
    ...counts,
    '',
    ...rows,
  ].join('\n');
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const inventory = renderInventory();
  if (process.argv[2] === '--write')
    writeFileSync(join(root, output), inventory);
  else if (process.argv[2] === '--check') {
    if (inventory !== read(output))
      throw new Error(
        'Tauri inventory is stale. Review and regenerate with --write.',
      );
  } else process.stdout.write(inventory);
}
