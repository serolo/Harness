import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { requireAgentSignInLogin } from './tauri-dev-shell-agent-login.mjs';

const INSTALL_ROOT = '/opt/harness-tauri-agent-proof';
const DISPOSABLE_HOME = '/Users/harness-credential-proof';
const SAFE_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const AUTH_DIRECTORY = 'agent-auth';
const AUTHORITY = 'authority.json';
const STORE_CONFIG = [
  'cli_auth_credentials_store = "file"',
  'chatgpt_base_url = "https://chatgpt.com/backend-api/"',
  'forced_login_method = "chatgpt"',
  'check_for_update_on_startup = false',
];
const PATHS = [
  'claude',
  'codex',
  'claude-home',
  'codex-home',
  'codex-logs',
  'work',
  'temp',
];
const MANAGED_PREFERENCES = '/Library/Managed Preferences';
const CLAUDE_SYSTEM_CONFIG = '/Library/Application Support/ClaudeCode';
const POLICY_PATHS = {
  codex: [
    '/private/etc/codex/config.toml',
    '/private/etc/codex/requirements.toml',
    '/private/etc/codex/managed_config.toml',
  ],
  claude: [
    join(CLAUDE_SYSTEM_CONFIG, 'managed-settings.json'),
    join(CLAUDE_SYSTEM_CONFIG, 'managed-settings.d'),
    join(CLAUDE_SYSTEM_CONFIG, 'managed-mcp.json'),
  ],
};
const PREFERENCES = {
  codex: {
    domain: 'com.openai.codex',
    keys: ['config_toml_base64', 'requirements_toml_base64'],
  },
  claude: { domain: 'com.anthropic.claudecode', keys: [] },
};
const EMPTY_PROFILE_LIST = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
  '<plist version="1.0">',
  '<dict/>',
  '</plist>',
].join('\n');
const COMMANDS = {
  claude: {
    id: 'claude_code',
    version: /^([0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}) \(Claude Code\)\n?$/u,
    minimum: [2, 1, 268],
    status: ['auth', 'status'],
    login: ['auth', 'login'],
    logout: ['auth', 'logout'],
  },
  codex: {
    id: 'codex',
    version: /^codex-cli ([0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4})\n?$/u,
    minimum: [0, 75, 0],
    status: ['login', 'status'],
    login: ['login'],
    logout: ['logout'],
  },
};
const PROVIDERS = Object.keys(COMMANDS);
const AUTH_CAPABILITIES = {
  supportsResume: false,
  supportsMcp: false,
  supportsPlanMode: false,
  rawTerminalFallback: false,
};
// Darwin provides a flag that protects every path component, not just the leaf.
const NO_FOLLOW =
  process.platform === 'darwin' ? 0x20000000 : constants.O_NOFOLLOW;
const PROBE_TIMEOUT = 4_000;
const LOGIN_TIMEOUT = 5 * 60_000;
const TERMINATION_GRACE = 500;
const MAX_OUTPUT = 8_192;

export class AgentRuntimeError extends Error {
  constructor(category = 'unavailable') {
    super(`Disposable agent sign-in unavailable (${category})`);
    this.name = 'AgentRuntimeError';
    this.category = category;
  }
}

const reject = () => new AgentRuntimeError();
const identity = (metadata) =>
  [metadata.dev, metadata.ino].map(String).join(':');
function privateFile(metadata, uid) {
  return (
    metadata.isFile() &&
    metadata.uid === BigInt(uid) &&
    metadata.nlink === 1n &&
    (metadata.mode & 0o077n) === 0n
  );
}

async function privateDirectory(path, uid) {
  const metadata = await lstat(path, { bigint: true });
  if (
    !metadata.isDirectory() ||
    metadata.uid !== BigInt(uid) ||
    (metadata.mode & 0o077n) !== 0n ||
    (await realpath(path)) !== path
  )
    throw reject();
  return identity(metadata);
}

async function readPrivateFile(path, uid) {
  const file = await open(
    path,
    constants.O_RDONLY | NO_FOLLOW | constants.O_NONBLOCK,
  );
  try {
    const metadata = await file.stat({ bigint: true });
    if (!privateFile(metadata, uid) || metadata.size > BigInt(MAX_OUTPUT))
      throw reject();
    const bytes = Buffer.alloc(MAX_OUTPUT + 1);
    const { bytesRead } = await file.read(bytes);
    if (
      bytesRead !== Number(metadata.size) ||
      identity(await lstat(path, { bigint: true })) !== identity(metadata)
    )
      throw reject();
    return bytes.subarray(0, bytesRead).toString('utf8');
  } finally {
    await file.close();
  }
}

async function writePrivateFile(path, value) {
  const file = await open(
    path,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW,
    0o600,
  );
  try {
    await file.writeFile(value);
    await file.sync();
  } finally {
    await file.close();
  }
}

async function syncDirectory(path) {
  const directory = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | NO_FOLLOW,
  );
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

async function binaryIdentity(provider) {
  const path = join(INSTALL_ROOT, 'bin', provider);
  let file;
  try {
    file = await open(
      path,
      constants.O_RDONLY | NO_FOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw reject();
  }
  try {
    for (const directory of ['/opt', INSTALL_ROOT, join(INSTALL_ROOT, 'bin')]) {
      const metadata = await lstat(directory);
      if (
        !metadata.isDirectory() ||
        metadata.uid !== 0 ||
        (metadata.mode & 0o022) !== 0 ||
        (await realpath(directory)) !== directory
      )
        throw reject();
    }
    const metadata = await file.stat({ bigint: true });
    if (
      !metadata.isFile() ||
      metadata.uid !== 0n ||
      metadata.nlink !== 1n ||
      (metadata.mode & 0o022n) !== 0n ||
      (metadata.mode & 0o001n) === 0n ||
      (metadata.mode & 0o6000n) !== 0n ||
      identity(await lstat(path, { bigint: true })) !== identity(metadata)
    )
      throw reject();
    const header = Buffer.alloc(8);
    const { bytesRead } = await file.read(header);
    const arch =
      process.arch === 'arm64'
        ? 0x0100000c
        : process.arch === 'x64'
          ? 0x01000007
          : 0;
    if (
      bytesRead !== header.length ||
      arch === 0 ||
      header.readUInt32LE(0) !== 0xfeedfacf ||
      header.readUInt32LE(4) !== arch
    )
      throw reject();
    return [identity(metadata), metadata.size, metadata.mtimeNs]
      .map(String)
      .join(':');
  } finally {
    await file.close();
  }
}

export async function validateProviderExecutables() {
  try {
    const entries = await Promise.all(
      PROVIDERS.map(async (provider) => [
        provider,
        await binaryIdentity(provider),
      ]),
    );
    return Object.fromEntries(entries);
  } catch {
    throw reject();
  }
}

function nativeCommand(
  executable,
  args,
  options,
  signal,
  capture = false,
  timeout = PROBE_TIMEOUT,
) {
  return new Promise((resolve, rejectRun) => {
    if (signal?.aborted) {
      rejectRun(new AgentRuntimeError('cancelled'));
      return;
    }
    let child;
    try {
      child = spawn(executable, args, {
        ...options,
        stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'ignore',
      });
    } catch {
      rejectRun(reject());
      return;
    }
    let failure;
    let killTimer;
    let bytes = 0;
    const stdout = [];
    const stderr = [];
    // Keep the child in the sidecar's process group so that Rust can reap it
    // even if Node exits before the signal escalation completes.
    const stop = (category) => {
      failure ??= new AgentRuntimeError(category);
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (
        killTimer !== undefined ||
        child.exitCode !== null ||
        child.signalCode !== null
      )
        return;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null)
          child.kill('SIGKILL');
      }, TERMINATION_GRACE);
    };
    const onAbort = () => stop('cancelled');
    const deadline = setTimeout(() => stop('timeout'), timeout);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
    const collect = (target) => (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_OUTPUT) stop('unavailable');
      else target.push(chunk);
    };
    child.stdout?.on('data', collect(stdout));
    child.stderr?.on('data', collect(stderr));
    child.on('error', () => {
      failure ??= reject();
    });
    child.once('close', (code) => {
      clearTimeout(deadline);
      clearTimeout(killTimer);
      signal?.removeEventListener('abort', onAbort);
      if (failure) rejectRun(failure);
      else if (code === null) rejectRun(reject());
      else
        resolve({
          code,
          stdout: Buffer.concat(stdout).toString('utf8'),
          stderr: Buffer.concat(stderr).toString('utf8'),
        });
    });
  });
}

const policyUnavailable = () => new AgentRuntimeError('host-policy');

export function hasUnmanagedAgentProfile(enrollment, configuration) {
  return (
    enrollment.code === 0 &&
    enrollment.stderr.trim() === '' &&
    enrollment.stdout.trim() === 'Enrolled via DEP: No\nMDM enrollment: No' &&
    configuration.code === 0 &&
    configuration.stderr.trim() === '' &&
    configuration.stdout.trim() === EMPTY_PROFILE_LIST
  );
}

async function requireUnmanagedAgentProfile() {
  const options = {
    cwd: '/',
    env: { HOME: DISPOSABLE_HOME, PATH: SAFE_PATH, LANG: 'C', LC_ALL: 'C' },
  };
  const [enrollment, configuration] = await Promise.all([
    nativeCommand(
      '/usr/bin/profiles',
      ['status', '-type', 'enrollment'],
      options,
      undefined,
      true,
    ),
    nativeCommand(
      '/usr/bin/profiles',
      ['list', '-type', 'configuration', '-output', 'stdout-xml'],
      options,
      undefined,
      true,
    ),
  ]);
  if (!hasUnmanagedAgentProfile(enrollment, configuration)) {
    throw policyUnavailable();
  }
}

export function isAgentPreferenceAbsent(result, domain, key) {
  // defaults prints a timestamp/PID line before the missing-value sentinel.
  // Refuse altered/unrecognized results rather than interpreting any exit 1
  // as an absent managed preference.
  const absent =
    key === undefined
      ? `Domain ${domain} does not exist`
      : `The domain/default pair of (${domain}, ${key}) does not exist`;
  const lines = result.stderr.trim().split('\n');
  return (
    result.code === 1 &&
    result.stdout.trim() === '' &&
    lines.pop() === absent &&
    (lines.length === 0 ||
      (lines.length === 1 &&
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} defaults\[\d+:\d+\]\s*$/u.test(
          lines[0],
        )))
  );
}

async function requireNoPreferences(provider) {
  const { domain, keys } = PREFERENCES[provider];
  // The Codex probe asks only for types of its known forced preferences.
  // Claude's managed domain can contain arbitrary keys, so presence of any
  // preference in that domain disqualifies this dedicated test account.
  const probes = keys.length === 0 ? [undefined] : keys;
  const options = {
    cwd: '/',
    env: { HOME: DISPOSABLE_HOME, PATH: SAFE_PATH, LANG: 'C', LC_ALL: 'C' },
  };
  await Promise.all(
    probes.map(async (key) => {
      const args =
        key === undefined ? ['read', domain] : ['read-type', domain, key];
      const result = await nativeCommand(
        '/usr/bin/defaults',
        args,
        options,
        undefined,
        true,
      );
      if (!isAgentPreferenceAbsent(result, domain, key))
        throw policyUnavailable();
    }),
  );
}

async function requireAbsentEntry(path) {
  try {
    // Existence alone is enough to refuse the host. Do not read these files
    // or follow even dangling links into an operator-owned configuration.
    await lstat(path);
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw policyUnavailable();
  }
  throw policyUnavailable();
}

async function requireNoDefaultClaudeProfile() {
  await Promise.all(
    ['.claude', '.claude.json'].map((leaf) =>
      requireAbsentEntry(join(DISPOSABLE_HOME, leaf)),
    ),
  );
}

function candidatePolicyPaths(root, provider) {
  const plist = `${PREFERENCES[provider].domain}.plist`;
  const paths = [
    ...POLICY_PATHS[provider],
    join('/Library/Preferences', plist),
    join(MANAGED_PREFERENCES, plist),
    join(MANAGED_PREFERENCES, 'harness-credential-proof', plist),
    join(DISPOSABLE_HOME, 'Library', 'Preferences', plist),
  ];
  const work = join(root, 'work');
  if (provider === 'codex') {
    paths.push(
      join(root, 'codex', 'managed_config.toml'),
      join(root, 'codex', 'requirements.toml'),
      join(root, 'codex', 'cloud-config-bundle-cache.json'),
      join(work, 'config.toml'),
    );
  } else {
    for (const config of [
      join(root, 'claude'),
      join(root, 'claude-home', '.claude'),
      join(DISPOSABLE_HOME, '.claude'),
    ]) {
      paths.push(
        join(config, 'remote-settings.json'),
        join(config, 'settings.json'),
        join(config, 'settings.local.json'),
      );
    }
  }
  for (let current = work; ; current = dirname(current)) {
    if (provider === 'codex')
      paths.push(join(current, '.codex', 'config.toml'));
    else
      paths.push(
        join(current, '.claude', 'settings.json'),
        join(current, '.claude', 'settings.local.json'),
        join(current, '.mcp.json'),
      );
    if (dirname(current) === current) return paths;
  }
}

async function requireUnmanagedProviderScope(root, provider) {
  try {
    await Promise.all([
      requireUnmanagedAgentProfile(),
      requireNoPreferences(provider),
      ...candidatePolicyPaths(root, provider).map(requireAbsentEntry),
    ]);
  } catch {
    throw policyUnavailable();
  }
}

export function agentProviderOptions(root, provider) {
  return {
    cwd: join(root, 'work'),
    env: {
      // Security.framework resolves relative login Keychain paths through HOME.
      // Claude's config directory still namespaces both files and Keychain items.
      HOME: provider === 'claude' ? DISPOSABLE_HOME : join(root, 'codex-home'),
      TMPDIR: join(root, 'temp'),
      PATH: SAFE_PATH,
      LANG: 'C',
      ...(provider === 'claude'
        ? {
            CLAUDE_CONFIG_DIR: join(root, 'claude'),
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
          }
        : { CODEX_HOME: join(root, 'codex'), RUST_LOG: 'off' }),
    },
  };
}

async function verifyClaudeKeychain(uid, options) {
  const [defaultStore, searchList] = await Promise.all([
    nativeCommand(
      '/usr/bin/security',
      ['default-keychain'],
      options,
      undefined,
      true,
    ),
    nativeCommand(
      '/usr/bin/security',
      ['list-keychains', '-d', 'user'],
      options,
      undefined,
      true,
    ),
  ]);
  const keychain = /^"([^"\n]+)"$/u.exec(defaultStore.stdout.trim())?.[1];
  const keychainDirectory = join(DISPOSABLE_HOME, 'Library', 'Keychains');
  if (
    defaultStore.code !== 0 ||
    searchList.code !== 0 ||
    !['login.keychain', 'login.keychain-db'].some(
      (name) => keychain === join(keychainDirectory, name),
    ) ||
    searchList.stdout.trim() !== defaultStore.stdout.trim() ||
    (await realpath(keychain)) !== keychain ||
    !privateFile(await lstat(keychain, { bigint: true }), uid)
  )
    throw reject();
}

async function runtimeScope(runtimeProfileRoot) {
  const { temporaryRoot, uid } = await requireAgentSignInLogin();
  const session = /^harness-tauri-dev-shell-[A-Za-z0-9]{6}$/u;
  if (typeof runtimeProfileRoot !== 'string') throw reject();
  const [sessionName, profile, trailing] = runtimeProfileRoot
    .slice(temporaryRoot.length + 1)
    .split('/');
  if (
    !session.test(sessionName ?? '') ||
    profile !== 'runtime-profile' ||
    trailing !== undefined ||
    runtimeProfileRoot !== join(temporaryRoot, sessionName, 'runtime-profile')
  )
    throw reject();
  const sessionRoot = join(temporaryRoot, sessionName);
  return {
    uid,
    profile: await privateDirectory(runtimeProfileRoot, uid),
    session: await privateDirectory(sessionRoot, uid),
    root: join(runtimeProfileRoot, AUTH_DIRECTORY),
  };
}

async function directoryIdentities(scope) {
  const entries = await Promise.all(
    PATHS.map(async (name) => [
      name,
      await privateDirectory(join(scope.root, name), scope.uid),
    ]),
  );
  return {
    root: await privateDirectory(scope.root, scope.uid),
    profile: scope.profile,
    session: scope.session,
    ...Object.fromEntries(entries),
  };
}

export async function prepareAgentRuntime(runtimeProfileRoot) {
  try {
    const scope = await runtimeScope(runtimeProfileRoot);
    const binaries = await validateProviderExecutables();
    for (const provider of PROVIDERS) {
      if (binaries[provider] !== null) {
        await requireUnmanagedProviderScope(scope.root, provider);
      }
    }
    await mkdir(scope.root, { mode: 0o700 });
    for (const name of PATHS)
      await mkdir(join(scope.root, name), { mode: 0o700 });
    if (binaries.claude !== null) {
      await requireNoDefaultClaudeProfile();
      await verifyClaudeKeychain(
        scope.uid,
        agentProviderOptions(scope.root, 'claude'),
      );
    }
    await writePrivateFile(
      codexConfiguration(scope.root),
      codexConfigContents(scope.root),
    );
    await writePrivateFile(
      join(scope.root, AUTHORITY),
      JSON.stringify({
        version: 1,
        directories: await directoryIdentities(scope),
        binaries,
      }),
    );
    await syncDirectory(join(scope.root, 'codex'));
    await syncDirectory(scope.root);
    await syncDirectory(runtimeProfileRoot);
  } catch (error) {
    if (error instanceof AgentRuntimeError) throw error;
    throw reject();
  }
}

function codexConfiguration(root) {
  return join(root, 'codex', 'config.toml');
}

function codexConfigContents(root) {
  return [
    ...STORE_CONFIG,
    `log_dir = ${JSON.stringify(join(root, 'codex-logs'))}`,
    '',
  ].join('\n');
}

async function authority(runtimeProfileRoot) {
  const scope = await runtimeScope(runtimeProfileRoot);
  const record = await readPrivateFile(join(scope.root, AUTHORITY), scope.uid);
  const directories = () => directoryIdentities(scope);
  const pins = JSON.parse(record);
  const binaries = await validateProviderExecutables();
  const expected = { version: 1, directories: await directories(), binaries };
  if (JSON.stringify(expected) !== record) throw reject();
  const verify = async () => {
    const current = await runtimeScope(runtimeProfileRoot);
    if (
      current.uid !== scope.uid ||
      current.session !== scope.session ||
      current.profile !== scope.profile ||
      JSON.stringify(await directories()) !==
        JSON.stringify(pins.directories) ||
      (await readPrivateFile(join(scope.root, AUTHORITY), scope.uid)) !==
        record ||
      (await readPrivateFile(codexConfiguration(scope.root), scope.uid)) !==
        codexConfigContents(scope.root)
    )
      throw reject();
  };
  const intent = (provider) => join(scope.root, `${provider}-pending`);
  const attempted = async (provider) => {
    await verify();
    try {
      if ((await readPrivateFile(intent(provider), scope.uid)) !== '1\n')
        throw reject();
      return true;
    } catch (error) {
      if (error?.code === 'ENOENT') return false;
      throw error;
    }
  };
  const markAttempt = async (provider) => {
    if (!(await attempted(provider))) {
      await writePrivateFile(intent(provider), '1\n');
      await syncDirectory(scope.root);
    }
  };
  const run = async (provider, command, signal) => {
    await verify();
    const binary = binaries[provider];
    if (binary === null || (await binaryIdentity(provider)) !== binary)
      throw reject();
    const options = agentProviderOptions(scope.root, provider);
    if (provider === 'claude') await verifyClaudeKeychain(scope.uid, options);
    await credentialsFilePresent(scope, provider);
    // Organization policy is an eligibility boundary. Never ask either CLI
    // to suppress a policy source or replace an administrator's requirements.
    await requireUnmanagedProviderScope(scope.root, provider);
    const executable = join(INSTALL_ROOT, 'bin', provider);
    const args =
      command === 'version' ? ['--version'] : COMMANDS[provider][command];
    return nativeCommand(
      executable,
      args,
      options,
      signal,
      command === 'version' || command === 'status',
      command === 'login' ? LOGIN_TIMEOUT : PROBE_TIMEOUT,
    );
  };
  await verify();
  return {
    root: scope.root,
    uid: scope.uid,
    binaries,
    run,
    attempted,
    markAttempt,
  };
}

function meetsMinimum(version, minimum) {
  const parsed = version.split('.').map(Number);
  for (let index = 0; index < minimum.length; index++) {
    if (parsed[index] !== minimum[index]) return parsed[index] > minimum[index];
  }
  return true;
}

async function credentialsFilePresent(scope, provider) {
  const leaf = provider === 'codex' ? 'auth.json' : '.credentials.json';
  const path = join(scope.root, provider, leaf);
  try {
    if (!privateFile(await lstat(path, { bigint: true }), scope.uid))
      throw reject();
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

export function parseAgentStatus(provider, result, configDirectory) {
  if (provider === 'codex') {
    if (
      result.code === 0 &&
      result.stderr.trim() === 'Logged in using ChatGPT' &&
      result.stdout.trim() === ''
    )
      return true;
    if (
      result.code === 1 &&
      result.stderr.trim() === 'Not logged in' &&
      result.stdout.trim() === ''
    )
      return false;
  } else if (provider === 'claude') {
    let parsed;
    try {
      parsed = JSON.parse(result.stdout);
    } catch {
      throw reject();
    }
    if (parsed?.configDirectory === configDirectory) {
      if (
        result.code === 0 &&
        parsed.loggedIn === true &&
        parsed.authMethod === 'claude.ai'
      )
        return true;
      if (
        result.code === 1 &&
        parsed.loggedIn === false &&
        parsed.authMethod === 'none'
      )
        return false;
    }
  }
  throw reject();
}

async function probe(runtime, provider, signal) {
  if (runtime.binaries[provider] === null)
    return { installed: false, authenticated: false };
  const versionResult = await runtime.run(provider, 'version', signal);
  const version = COMMANDS[provider].version.exec(versionResult.stdout)?.[1];
  if (
    versionResult.code !== 0 ||
    version === undefined ||
    !meetsMinimum(version, COMMANDS[provider].minimum)
  )
    return { installed: false, authenticated: false };
  const status = await runtime.run(provider, 'status', signal);
  const authenticated = parseAgentStatus(
    provider,
    status,
    join(runtime.root, provider),
  );
  if (authenticated) {
    if (
      !(await runtime.attempted(provider)) ||
      (provider === 'codex' &&
        !(await credentialsFilePresent(runtime, provider)))
    )
      throw reject();
  }
  return {
    installed: true,
    authenticated,
    version,
    ...(authenticated ? { authMethod: 'cli' } : {}),
  };
}

async function logout(runtime, provider) {
  if (!(await runtime.attempted(provider))) return;
  // The durable intent grants cleanup even if the interrupted provider left a
  // partially written or otherwise unreadable auth state.
  const logoutResult = await runtime.run(provider, 'logout');
  if (logoutResult.code !== 0) throw reject();
  const after = await probe(runtime, provider);
  if (
    !after.installed ||
    after.authenticated ||
    (await credentialsFilePresent(runtime, provider))
  )
    throw reject();
}

export function createAgentSession(runtime) {
  let busy = false;
  let activeProvider;
  const latest = new Map();
  const exclusive = async (provider, operation) => {
    if (busy) throw new AgentRuntimeError('busy');
    busy = true;
    activeProvider = provider;
    try {
      return await operation();
    } catch (error) {
      if (error instanceof AgentRuntimeError) throw error;
      throw reject();
    } finally {
      busy = false;
      activeProvider = undefined;
    }
  };
  const snapshot = (provider) => {
    const observed = latest.get(provider) ?? {
      installed: false,
      authenticated: false,
    };
    const detect =
      activeProvider === provider
        ? {
            installed: observed.installed,
            authenticated: false,
            ...(observed.version ? { version: observed.version } : {}),
          }
        : observed;
    return {
      id: COMMANDS[provider].id,
      capabilities: AUTH_CAPABILITIES,
      detect,
    };
  };
  const observe = async (provider, signal) => {
    const result = await probe(runtime, provider, signal);
    latest.set(provider, result);
    return result;
  };
  const disconnect = async (provider) => {
    await logout(runtime, provider);
    if (latest.has(provider)) {
      const { installed, version } = latest.get(provider);
      latest.set(provider, {
        installed,
        authenticated: false,
        ...(version ? { version } : {}),
      });
    }
  };
  return {
    async list() {
      // Refreshing the panel during a login or abort cannot start a competing
      // CLI or wait for the full browser-flow deadline on a command request.
      if (!busy) {
        await exclusive(undefined, async () => {
          const results = await Promise.allSettled(
            PROVIDERS.map((provider) => observe(provider)),
          );
          if (results.some(({ status }) => status === 'rejected'))
            throw reject();
        });
      }
      return PROVIDERS.map(snapshot);
    },
    connect: (provider, signal) =>
      exclusive(provider, async () => {
        const before = await observe(provider, signal);
        if (!before.installed) throw new AgentRuntimeError('not-installed');
        if (before.authenticated) return true;
        if (signal.aborted) throw new AgentRuntimeError('cancelled');
        await runtime.markAttempt(provider);
        let connected;
        try {
          const { code } = await runtime.run(provider, 'login', signal);
          const after = await observe(provider, signal);
          if (signal.aborted) throw new AgentRuntimeError('cancelled');
          connected = code === 0 && after.authenticated;
        } catch (error) {
          await disconnect(provider);
          throw signal.aborted ? new AgentRuntimeError('cancelled') : error;
        }
        if (!connected) await disconnect(provider);
        return connected;
      }),
    disconnect: (provider) => exclusive(provider, () => disconnect(provider)),
  };
}

export async function openAgentRuntime(runtimeProfileRoot) {
  try {
    return createAgentSession(await authority(runtimeProfileRoot));
  } catch {
    throw reject();
  }
}

export async function cleanupAgentRuntime(runtimeProfileRoot) {
  try {
    const runtime = await authority(runtimeProfileRoot);
    for (const provider of PROVIDERS) await logout(runtime, provider);
    if (runtime.binaries.claude !== null) await requireNoDefaultClaudeProfile();
  } catch {
    throw reject();
  }
}
