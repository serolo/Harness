import { createHash, timingSafeEqual } from 'node:crypto';
import { createInterface } from 'node:readline';

if (process.argv[2] === '--ownership-proof') {
  if (process.argv.length !== 3) process.exit(70);
  try {
    const path = new URL('./ownership-worker.mjs', import.meta.url);
    const { runOwnershipWorker } = await import(path.href);
    await runOwnershipWorker();
    process.exit(0);
  } catch {
    process.exit(70);
  }
}

const MAX_LINE_BYTES = 64 * 1024;
let authenticated = false;
let token;
let benchmarkDatabase;
let terminal;
let terminalCompletion;
let resolveTerminal;
let terminalStartBarrier;
let resolveTerminalStart;
let terminalReadyBarrier;
let resolveTerminalReady;
let terminalReady = false;
let terminalPreamble = '';
let terminalBytes = 0;
let terminalHash;
let backpressureObserved = false;

function safeTokenEqual(left, right) {
  const leftDigest = createHash('sha256').update(left).digest();
  const rightDigest = createHash('sha256').update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

function send(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on('line', async (line) => {
  if (Buffer.byteLength(line) > MAX_LINE_BYTES) process.exit(70);
  let frame;
  try {
    frame = JSON.parse(line);
  } catch {
    process.exit(70);
  }
  if (!authenticated) {
    if (
      frame?.kind !== 'bootstrap' ||
      typeof frame.token !== 'string' ||
      frame.token.length !== 64
    )
      process.exit(70);
    token = frame.token;
    authenticated = true;
    send({ kind: 'ready', version: 1 });
    return;
  }
  if (typeof frame?.token !== 'string' || !safeTokenEqual(frame.token, token))
    process.exit(70);
  if (frame.kind === 'shutdown') {
    benchmarkDatabase?.close();
    send({ kind: 'shutdown_ack' });
    process.exit(0);
  }
  if (frame.kind === 'benchmark_resident') {
    if (benchmarkDatabase || Object.keys(frame).length !== 2) process.exit(70);
    const [{ default: Database }, pty] = await Promise.all([
      import('better-sqlite3'),
      import('node-pty'),
    ]);
    benchmarkDatabase = new Database(':memory:');
    benchmarkDatabase.exec('CREATE TABLE proof(value INTEGER NOT NULL)');
    send({
      kind: 'benchmark_resident',
      sqlite: true,
      pty: typeof pty.spawn === 'function',
    });
    return;
  }
  if (frame.kind === 'probe') {
    const [{ default: Database }, pty] = await Promise.all([
      import('better-sqlite3'),
      import('node-pty'),
    ]);
    const database = new Database(':memory:');
    database.exec(
      'CREATE TABLE proof(value INTEGER NOT NULL); INSERT INTO proof VALUES (1)',
    );
    const row = database.prepare('SELECT value FROM proof').get();
    database.close();
    send({
      kind: 'probe_result',
      sqlite: row?.value === 1,
      pty: typeof pty.spawn === 'function',
      nodeVersion: process.version,
      abi: process.versions.modules,
      architecture: process.arch,
    });
    return;
  }
  if (frame.kind === 'terminal_open') {
    if (terminal || typeof frame.cwd !== 'string' || !frame.cwd.startsWith('/'))
      process.exit(70);
    const pty = await import('node-pty');
    terminalHash = createHash('sha256');
    terminalCompletion = new Promise((resolve) => {
      resolveTerminal = resolve;
    });
    terminalStartBarrier = new Promise((resolve) => {
      resolveTerminalStart = resolve;
    });
    terminalReadyBarrier = new Promise((resolve) => {
      resolveTerminalReady = resolve;
    });
    terminal = pty.spawn(
      '/bin/sh',
      [
        '-lc',
        'stty -echo -opost; printf HARNESS_PTY_READY; read line; /usr/bin/yes H | /usr/bin/head -c 65536; read line; /usr/bin/yes H | /usr/bin/head -c 10420224',
      ],
      { cols: 80, rows: 24, cwd: frame.cwd, env: { PATH: '/usr/bin:/bin' } },
    );
    terminal.onData((data) => {
      if (!terminalReady) {
        terminalPreamble += data;
        if (terminalPreamble.includes('HARNESS_PTY_READY')) {
          terminalReady = true;
          terminalPreamble = '';
          resolveTerminalReady?.();
        }
        return;
      }
      const bytes = Buffer.from(data, 'utf8');
      terminalBytes += bytes.length;
      terminalHash.update(bytes);
      if (!backpressureObserved && terminalBytes >= 64 * 1024) {
        backpressureObserved = true;
        terminal.pause();
        resolveTerminalStart?.();
        setTimeout(() => terminal?.resume(), 25);
      }
    });
    terminal.onExit(({ exitCode }) => resolveTerminal?.(exitCode));
    await Promise.race([
      terminalReadyBarrier,
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error('terminal readiness timeout')),
          5_000,
        ),
      ),
    ]);
    send({ kind: 'terminal_opened', native: true, cols: 80, rows: 24 });
    return;
  }
  if (frame.kind === 'terminal_start') {
    if (!terminal) process.exit(70);
    terminal.write('go\r');
    await terminalStartBarrier;
    send({
      kind: 'terminal_active',
      active: true,
      backpressureObserved,
      receivedBytes: 64 * 1024,
    });
    return;
  }
  if (frame.kind === 'terminal_complete') {
    if (!terminal || !terminalCompletion || !backpressureObserved)
      process.exit(70);
    terminal.write('continue\r');
    const exitCode = await terminalCompletion;
    const result = {
      kind: 'terminal_complete',
      receivedBytes: terminalBytes,
      sha256: terminalHash.digest('hex'),
      backpressureObserved,
      exitCode,
    };
    terminal = undefined;
    send(result);
    return;
  }
  process.exit(70);
});

process.on('uncaughtException', () => process.exit(70));
process.on('unhandledRejection', () => process.exit(70));
