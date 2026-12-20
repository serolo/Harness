import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const runner = join(root, 'scripts/tauri-dev-shell-git-staging-parity.mjs');
const gate = join(root, 'scripts/tauri-dev-shell-git-staging-gate.mjs');
const timeoutMs = 300_000;
const limit = 4096;

// Tauri 33 emits one compact line only after comparison of the restored
// original and all three mutation controls. Match that wire format exactly,
// including counts and pins, to reject duplicate keys or appended diagnostics.
const verified = {
  version: 'rust-anything 6.1.0',
  node: 'v22.12.0',
  icu: '76.1',
  locale: 'en-US',
  rust: 'rustc 1.100.0 (0ef1bc386 2026-11-09)',
  git: 'git version 2.50.1 (Apple Git-155)',
  fingerprint: 'fb4ef27b347c2da2',
  inputs: '53e66ba11e19f2df2b5d8c14b92357ac6ebb85073e4d2ace62471ba117cf49b9',
  recording: 'ac4af476fbca7ddfdb756b68589a2fd97879823de1c8f1ca2c012a090fcb271f',
  cli: '3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46',
  metadataDigest:
    '7538bf984048e0b7757396d33012df4a13a81551aaaaddf11f21987090193f99',
  referenceDigest:
    '73ec26a0f4c08e59cd4aa3630733b9073ab2425ec156b72b072668aa2223b116',
  independentDigest:
    'ad860b2ec426abfc5645c1b42872ea4966fff8eb9eaba5bedb7f3ec078e3a62a',
  lock: 'f72b4afc4a4a23a55f93641df26b86035c72bd23db37f4c7d4842a66898f7cd8',
  port: '728ad67994bfc9fa81c1cf6f898671f77cf362ce5f168a7f914acf482fa8ca20',
  expanded: '6cd9c5d3017157c345321b4d4bd0111a4c87cff294d4fa89b3960db9b169afad',
  matched: 44,
  heldOut: {
    seed: 33,
    fresh: 100,
    perturbed: 50,
    failed: 0,
    accepted: 0,
    ill_typed: 0,
  },
  additional: 8,
  independent: 6,
  invalidInputs: 10,
  malformedRefused: 7,
  gitCases: 58,
  differences: 0,
  negativeDetected: { emptyAll: 2, partialSource: 2, renameExpansion: 1 },
};
export const rustReceipt = Object.freeze({
  status: 'passed',
  fingerprint: verified.fingerprint,
  matched: verified.matched,
  gitCases: verified.gitCases,
});

export function parseRustEvidence(result) {
  if (
    result?.status !== 0 ||
    result.signal !== null ||
    result.error != null ||
    result.stderr !== '' ||
    result.stdout !== JSON.stringify(verified) + '\n'
  )
    throw Error('Invalid Rust evidence');
  return rustReceipt;
}

async function assertRunner() {
  for (const [file, pin] of [
    [
      runner,
      '318efcbc4933ba845ad63453077b64bdca359ec64abd21c2ea8d399a9cca87fe',
    ],
    [gate, 'c1f1ba258a36d179cf4b2c1afc0fe1de0811859b5833a7869ff9ea5bf61b77bd'],
  ]) {
    if (
      (await realpath(file)) !== file ||
      (await lstat(file)).size > 64 * 1024 ||
      createHash('sha256')
        .update(await readFile(file))
        .digest('hex') !== pin
    )
      throw Error('Unexpected Git gate source');
  }
}

function execute(scratch, signal) {
  signal.throwIfAborted();
  const child = spawn(process.execPath, [runner], {
    cwd: root,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      HOME: homedir(),
      TMPDIR: scratch,
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      LANG: 'en_US.UTF-8',
      CARGO_NET_OFFLINE: 'true',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
    },
  });
  return new Promise((resolve, reject) => {
    let stdout = '',
      failed = false;
    const stop = () => {
      if (failed) return;
      failed = true;
      // The runner uses synchronous tools. Stop its private process group
      // while the original group leader is still our unreaped child.
      if (!child.pid || child.exitCode !== null || child.signalCode !== null)
        return;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(stop, timeoutMs);
    signal.addEventListener('abort', stop, { once: true });
    child.on('error', stop);
    child.stderr.on('data', stop).on('error', stop);
    child.stdout
      .on('data', (bytes) => {
        if (failed || stdout.length + bytes.length > limit) stop();
        else stdout += bytes.toString('latin1');
      })
      .on('error', stop);
    child.once('close', (status, termination) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      if (failed) reject(Error('Git gate interrupted'));
      else resolve({ status, signal: termination, stdout, stderr: '' });
    });
  });
}

async function cleanup(scratch, identity) {
  const current = await lstat(scratch);
  if (
    !current.isDirectory() ||
    current.ino !== identity.ino ||
    current.dev !== identity.dev ||
    current.uid !== process.getuid() ||
    (await realpath(scratch)) !== scratch
  )
    throw Error('Git gate ownership');
  await rm(scratch, { recursive: true });
}

export async function runRustEvidence(signal) {
  try {
    await assertRunner();
    const scratch = await mkdtemp(
      join(await realpath(tmpdir()), 'workflow-rust-'),
    );
    const identity = await lstat(scratch);
    try {
      const result = await execute(scratch, signal);
      await assertRunner();
      signal.throwIfAborted();
      return parseRustEvidence(result);
    } finally {
      await cleanup(scratch, identity);
    }
  } catch {
    throw Error('Rust evidence incomplete');
  }
}
