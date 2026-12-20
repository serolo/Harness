// Verification-only entry point. Electron-as-Node runs the shipped migration
// against a fresh private file. The normal invocation loads the built main.
'use strict';
const fs = process.getBuiltinModule('node:fs');
const path = process.getBuiltinModule('node:path');
const { spawnSync } = process.getBuiltinModule('node:child_process');
const { connect } = process.getBuiltinModule('node:net');
const profile = process.env.AGENTAPP_USER_DATA;
const root = path.dirname(profile);

function requireFixture(condition) {
  if (!condition) throw new Error('electron-offline-preflight');
}

requireFixture(
  /^\/private\/tmp\/h34-e-[a-zA-Z0-9]{6}$/.test(root) &&
    profile === path.join(root, 'profile') &&
    fs.realpathSync(profile) === profile &&
    process.env.AGENTAPP_E2E === '1' &&
    process.env.HARNESS_TELEMETRY_DISABLED === '1' &&
    process.env.HOME === path.join(root, 'home') &&
    process.env.PATH === path.join(root, 'bin') + ':/usr/bin:/bin',
);

async function verifyPolicy() {
  // A harmless OS executable and a connection to the loopback discard port
  // must fail by policy, not just because an executable/server is absent.
  for (const file of ['/usr/bin/true', 'gh', 'claude', 'codex']) {
    const result = spawnSync(file, [], { stdio: 'ignore', timeout: 1000 });
    requireFixture(result.error?.code === 'EPERM');
  }
  await new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port: 9 });
    socket.setTimeout(1000, () => socket.destroy(new Error('timeout')));
    socket.once('connect', () => socket.destroy(new Error('connected')));
    socket.once('error', (error) =>
      error.code === 'EPERM'
        ? resolve()
        : reject(new Error('offline-denial-missing')),
    );
  });
}

function seed() {
  module.require('tsx/cjs');
  const { openDbAtPath } = module.require('../../src/main/db/openAtPath.ts');
  const database = path.join(profile, 'app.db');
  fs.closeSync(fs.openSync(database, 'wx', 0o600));
  const db = openDbAtPath(database);
  return db
    .transaction()
    .execute(async (tx) => {
      await tx
        .insertInto('projects')
        .values({
          id: 'dev-project',
          name: 'Electron Development',
          origin_url: '',
          default_branch: 'main',
          repo_path: path.join(root, 'repo'),
          created_at: 100,
          directory_name: 'electron-development',
        })
        .execute();
      await tx
        .insertInto('workspaces')
        .values({
          id: 'dev-workspace',
          project_id: 'dev-project',
          name: 'Development',
          branch: 'feature/tauri-dev-shell',
          base_branch: 'main',
          worktree_path: path.join(root, 'tree'),
          status: 'idle',
          source_kind: 'branch',
          source_ref: 'feature/tauri-dev-shell',
          harness: 'codex',
          created_at: 200,
          location: 'worktree',
          is_unread: 0,
          is_pinned: 1,
        })
        .execute();
    })
    .finally(() => db.destroy());
}

// Use a recognizable local denial for controls, never raw OS error text.
function denied() {
  throw Object.assign(new Error('offline'), { code: 'EPERM' });
}

function blockHostTools(policy, env) {
  const cp = process.getBuiltinModule('node:child_process');
  const spawn = cp.ChildProcess.prototype.spawn;
  cp.ChildProcess.prototype.spawn = function (options) {
    if (options.file !== 'git' && options.file !== '/usr/bin/git') denied();
    // execa's async Git calls still execute real Apple Git with the original
    // argv. Prevent hooks, credential helpers and inherited Git configuration.
    const file = '/usr/bin/sandbox-exec';
    return spawn.call(this, {
      ...options,
      file,
      args: [file, '-p', policy, '/usr/bin/git', ...options.args.slice(1)],
      envPairs: Object.entries(env).map(([key, value]) => key + '=' + value),
    });
  };
  for (const key of ['spawnSync', 'execSync', 'execFileSync', 'fork'])
    cp[key] = denied;
  const access = fs.accessSync;
  fs.accessSync = (file, mode) => {
    if (
      mode & fs.constants.X_OK &&
      !String(file).startsWith(path.join(root, 'bin') + '/') &&
      file !== '/usr/bin/git'
    )
      denied();
    return access(file, mode);
  };
  // The fallback discovery branch uses accessSync, not PATH alone.
  for (const file of ['/opt/homebrew/bin/claude', '/usr/local/bin/codex']) {
    try {
      fs.accessSync(file, fs.constants.X_OK);
      throw new Error('host tool visible');
    } catch (error) {
      requireFixture(error.code === 'EPERM');
    }
  }
  try {
    cp.spawn('/usr/bin/true');
    throw new Error('host tool allowed');
  } catch (error) {
    requireFixture(error.code === 'EPERM');
  }
}

function blockMainNetwork(state) {
  const net = process.getBuiltinModule('node:net');
  const socketConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    const file = typeof options === 'string' ? options : options?.path;
    if (typeof file === 'string' && file.startsWith(root + '/'))
      return socketConnect.apply(this, args);
    denied();
  };
  process.getBuiltinModule('node:dgram').createSocket = denied;
  const dns = process.getBuiltinModule('node:dns');
  for (const resolver of [dns, dns.promises]) {
    for (const key of Object.keys(resolver))
      if (/^(lookup|resolve|reverse)/.test(key)) resolver[key] = denied;
  }
  globalThis.fetch = async (url) => {
    if (
      url ===
      'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json'
    )
      state.pricing++;
    denied();
  };
  try {
    net.connect(9, '127.0.0.1');
    throw new Error('main socket allowed');
  } catch (error) {
    requireFixture(error.code === 'EPERM');
  }
}

async function installWebPolicy({ app, session, shell }) {
  const controlled = new WeakSet();
  const probe = 'https://harness-offline.invalid/check';
  let rejected = 0;
  function install(current) {
    if (controlled.has(current)) return;
    current.webRequest.onBeforeRequest((details, done) => {
      if (details.url === probe) rejected++;
      done({
        cancel:
          !/^(file|data|blob|about|devtools|chrome|chrome-extension):/.test(
            details.url,
          ),
      });
    });
    current.setPermissionRequestHandler((_web, _name, answer) => answer(false));
    current.setPermissionCheckHandler(() => false);
    controlled.add(current);
  }
  app.on('session-created', install);
  app.on('web-contents-created', (_event, contents) =>
    install(contents.session),
  );
  for (const key of ['openExternal', 'openPath', 'showItemInFolder'])
    shell[key] = denied;
  await app.whenReady();
  install(session.defaultSession);
  await session.defaultSession
    .fetch(probe)
    .then(denied, () => requireFixture(rejected === 1));
}

async function launch() {
  const electron = module.require('electron');
  const { app } = electron;
  requireFixture(
    app.getPath('userData') === profile &&
      app.commandLine.hasSwitch('use-mock-keychain'),
  );
  app.setAppLogsPath(path.join(profile, 'logs'));
  fs.mkdirSync(path.join(profile, 'crashes'), { mode: 0o700 });
  app.setPath('crashDumps', path.join(profile, 'crashes'));
  const state = { pricing: 0, offline: false };
  // Main evaluation only. No renderer globals or transport additions.
  globalThis[Symbol.for('harness.workflow.offline')] = state;
  const { gitSandbox, electronEnv } = await import('./fixtures.mjs');
  // A completed mock turn normally attempts a best-effort checkpoint.
  // Prevent any checkout/ref changes while exercising the real chat path.
  const readOnlyGit =
    gitSandbox +
    '\n(deny file-write* (subpath "/"))\n(allow file-write* (literal "/dev/null"))';
  blockHostTools(readOnlyGit, electronEnv(root));
  blockMainNetwork(state);
  process.getBuiltinModule('node:module').syncBuiltinESMExports();
  await globalThis
    .fetch('https://harness-offline.invalid/main')
    .then(denied, (error) => requireFixture(error.code === 'EPERM'));
  await installWebPolicy(electron);
  state.offline = true;
  await import('../../out/main/index.js');
}

if (process.env.ELECTRON_RUN_AS_NODE === '1') {
  verifyPolicy()
    .then(seed)
    .catch(() => {
      process.exitCode = 1;
    });
} else {
  launch().catch(() => module.require('electron').app.exit(1));
}
