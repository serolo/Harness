import { Buffer } from 'node:buffer';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { nativeReadiness, runHelperProof, startHelperHold } from './helpers.js';
import { loadNativeModules } from './native.js';
import {
  BootstrapDecoder,
  encodeAuthenticatedFrame,
  FrameDecoder,
  PROTOCOL_VERSION,
  ProtocolError,
  type Bootstrap,
  type FrameBody,
} from './protocol.js';
import { RequestRegistry } from './registry.js';
import { sqliteRoundTrip } from './sqlite.js';
import {
  runPtyCancellation,
  runPtySemantics,
  runPtyThroughput,
  startPtyCreditStream,
  startPtyCancellationHold,
  startCrashPausedPty,
  type PtyCreditStream,
} from './pty.js';

const bootstrapDecoder = new BootstrapDecoder();
const registry = new RequestRegistry();
let bootstrap: Bootstrap | undefined;
let decoder: FrameDecoder | undefined;
let key: Buffer | undefined;
let outgoingSequence = 1;
let nativeModules: ReturnType<typeof loadNativeModules> | undefined;
let stopping = false;
const streams = new Map<string, PtyCreditStream>();
const faultMode = process.argv
  .find((value) => value.startsWith('--fault-mode='))
  ?.slice(13);
const inertFault = [
  'startup-timeout',
  'stderr-flood',
  'stdout-contamination',
].includes(faultMode ?? '');

if (faultMode === 'early-exit') process.exit(70);
if (faultMode === 'stderr-flood') {
  process.stderr.write('x'.repeat(8 * 1024 + 1));
}
if (faultMode === 'stdout-contamination') {
  process.stdout.write(Buffer.from([0xff, 0xff, 0xff, 0xff]));
}
if (inertFault) setInterval(() => undefined, 1_000);

function writeFrame(requestId: string, kind: string, payload: unknown): void {
  if (!bootstrap || !key) throw new ProtocolError('not-ready');
  const frame: FrameBody = {
    version: PROTOCOL_VERSION,
    generation: bootstrap.generation,
    sequence: outgoingSequence,
    requestId,
    kind,
    payload,
  };
  outgoingSequence += 1;
  const encoded = encodeAuthenticatedFrame(frame, key);
  if (!process.stdout.write(encoded)) process.stdin.pause();
}

process.stdout.on('drain', () => {
  if (!stopping) process.stdin.resume();
});

function fail(requestId: string, category: string): void {
  writeFrame(requestId, 'error', {
    code: 'internal',
    message: 'sidecar request failed',
    category,
  });
}

async function handleRequest(frame: FrameBody): Promise<void> {
  if (frame.kind === 'shutdown') {
    stopping = true;
    for (const stream of streams.values()) stream.cancel();
    streams.clear();
    registry.clear();
    writeFrame(frame.requestId, 'shutdown_ack', { stopped: true });
    process.stdout.end(() => process.exit(0));
    return;
  }
  if (frame.kind === 'stream_credit') {
    const stream = streams.get(frame.requestId);
    const count = (frame.payload as { count?: unknown } | null)?.count;
    if (!stream || !Number.isSafeInteger(count) || (count as number) < 1) {
      throw new ProtocolError('stream-credit');
    }
    stream.grant(count as number);
    return;
  }
  if (frame.kind === 'stream_cancel') {
    const stream = streams.get(frame.requestId);
    if (!stream) throw new ProtocolError('stream-cancel');
    stream.cancel();
    return;
  }
  if (frame.kind !== 'request') throw new ProtocolError('unexpected-kind');
  registry.begin(frame.requestId);
  let deferred = false;
  try {
    if (typeof frame.payload !== 'object' || frame.payload === null) {
      throw new ProtocolError('request-payload');
    }
    const route = (frame.payload as { route?: unknown }).route;
    if (route === 'ping') {
      writeFrame(frame.requestId, 'response', { ready: true });
    } else if (route === 'native_probe') {
      writeFrame(frame.requestId, 'response', nativeReadiness(nativeModules!));
    } else if (route === 'sqlite_roundtrip') {
      writeFrame(
        frame.requestId,
        'response',
        sqliteRoundTrip(nativeModules!, bootstrap!.tempRoot),
      );
    } else if (route === 'pty_semantics') {
      writeFrame(
        frame.requestId,
        'response',
        await runPtySemantics(nativeModules!),
      );
    } else if (route === 'pty_throughput') {
      writeFrame(
        frame.requestId,
        'response',
        await runPtyThroughput(nativeModules!),
      );
    } else if (route === 'pty_credit_stream') {
      deferred = true;
      const stream = startPtyCreditStream(
        nativeModules!,
        (chunk) =>
          writeFrame(frame.requestId, 'stream_chunk', {
            dataBase64: chunk.toString('base64'),
          }),
        (result) => {
          streams.delete(frame.requestId);
          registry.finish(frame.requestId);
          if (!stopping) writeFrame(frame.requestId, 'stream_end', result);
        },
        () => {
          streams.delete(frame.requestId);
          registry.finish(frame.requestId);
          if (!stopping) fail(frame.requestId, 'pty-stream');
        },
      );
      streams.set(frame.requestId, stream);
      writeFrame(frame.requestId, 'stream_start', { pid: stream.pid });
    } else if (route === 'pty_cancel') {
      writeFrame(
        frame.requestId,
        'response',
        await runPtyCancellation(nativeModules!),
      );
    } else if (route === 'helper_proof') {
      writeFrame(
        frame.requestId,
        'response',
        await runHelperProof(bootstrap!.tempRoot),
      );
    } else if (route === 'lifecycle_helper_hold') {
      writeFrame(
        frame.requestId,
        'response',
        await startHelperHold(bootstrap!.tempRoot),
      );
    } else if (route === 'lifecycle_database_hold') {
      const database = new nativeModules!.Database(
        join(bootstrap!.tempRoot, 'lifecycle.sqlite'),
      );
      try {
        database.exec('CREATE TABLE lifecycle(value INTEGER NOT NULL)');
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        writeFrame(frame.requestId, 'response', { completed: true, pids: [] });
      } finally {
        database.close();
      }
    } else if (route === 'lifecycle_cancellation_hold') {
      writeFrame(
        frame.requestId,
        'response',
        await startPtyCancellationHold(nativeModules!),
      );
    } else if (route === 'crash_database_active') {
      const database = new nativeModules!.Database(
        join(bootstrap!.tempRoot, 'crash-active.sqlite'),
      );
      database.exec('CREATE TABLE crash_active(value INTEGER NOT NULL)');
      await writeFile(
        join(bootstrap!.tempRoot, 'crash-database.json'),
        JSON.stringify({ pids: [] }),
        { mode: 0o600, flag: 'wx' },
      );
      setTimeout(() => process.exit(70), 250);
      await new Promise(() => undefined);
    } else if (route === 'crash_paused_pty') {
      await startCrashPausedPty(nativeModules!, bootstrap!.tempRoot);
    } else if (route === 'crash_helper_active') {
      const held = await startHelperHold(bootstrap!.tempRoot);
      await writeFile(
        join(bootstrap!.tempRoot, 'crash-helper.json'),
        JSON.stringify(held),
        { mode: 0o600, flag: 'wx' },
      );
      setTimeout(() => process.exit(70), 250);
      await new Promise(() => undefined);
    } else if (route === 'crash') {
      process.exit(70);
    } else {
      fail(frame.requestId, 'unknown-route');
    }
  } catch (error) {
    fail(
      frame.requestId,
      error instanceof ProtocolError ? error.category : 'request-failed',
    );
  } finally {
    if (!deferred) registry.finish(frame.requestId);
  }
}

function acceptBootstrap(value: Bootstrap): void {
  bootstrap = value;
  key = Buffer.from(value.keyBase64, 'base64');
  decoder = new FrameDecoder(key, value.generation);
  nativeModules = loadNativeModules();
  const readiness = nativeReadiness(nativeModules);
  writeFrame(
    'ready',
    'ready',
    faultMode === 'native-failure'
      ? { ...readiness, nodePty: false }
      : readiness,
  );
}

let processing = Promise.resolve();

async function processInput(chunk: Buffer): Promise<void> {
  if (!bootstrap) {
    const values = bootstrapDecoder.push(chunk);
    if (values.length !== 1) return;
    acceptBootstrap(values[0]);
    return;
  }
  for (const frame of decoder!.push(chunk)) await handleRequest(frame);
}

process.stdin.on('data', (chunk: Buffer) => {
  if (inertFault) return;
  processing = processing
    .then(() => processInput(chunk))
    .catch((error) => {
      try {
        const category =
          error instanceof ProtocolError ? error.category : 'unexpected';
        process.stderr.write(`sidecar protocol stopped (${category})\n`);
      } finally {
        process.exitCode = 1;
        process.stdin.pause();
      }
    });
});

process.stdin.on('end', () => {
  try {
    if (bootstrap) decoder?.finish();
    else bootstrapDecoder.finish();
  } catch {
    process.exitCode = 1;
  }
});

process.on('uncaughtException', () => {
  process.stderr.write('sidecar stopped (uncaught)\n');
  process.exit(1);
});

process.on('unhandledRejection', () => {
  process.stderr.write('sidecar stopped (rejection)\n');
  process.exit(1);
});
