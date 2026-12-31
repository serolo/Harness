import { chmodSync, lstatSync, mkdirSync, unlinkSync } from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { dirname, join } from 'node:path';

const maxFrame = 1024 * 1024;

export function privateDirectory(dir: string, create: boolean): boolean {
  for (const path of [dirname(dir), dir]) {
    let stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) {
      if (!create) return false;
      mkdirSync(path, { mode: 0o700, recursive: true });
      stat = lstatSync(path);
    }
    if (
      !stat.isDirectory() ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & (path === dir ? 0o077 : 0o022)) !== 0
    )
      throw new Error('Unsafe CLI directory');
  }
  return true;
}

// Never remove a socket on timeout, permissions errors or a changed inode.
async function checkEndpoint(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isSocket() || stat.uid !== process.getuid?.())
    throw new Error('Unsafe CLI endpoint');
  const refused = await new Promise<boolean>((resolve) => {
    const socket = createConnection(path);
    socket.setTimeout(1000, () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('connect', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', (error: NodeJS.ErrnoException) =>
      resolve(error.code === 'ECONNREFUSED'),
    );
  });
  const current = lstatSync(path, { throwIfNoEntry: false });
  if (!current) return;
  if (!refused || current.ino !== stat.ino || current.dev !== stat.dev)
    throw new Error('CLI endpoint busy');
  unlinkSync(path);
}

function failure(code: string) {
  return {
    version: 1,
    requestId: '',
    ok: false,
    error: { code, message: 'Invalid control frame', retryable: false },
  };
}

export async function listen(
  dir: string,
  handle: (
    request: unknown,
    active: () => boolean,
    progress: (frame: unknown) => void,
  ) => Promise<unknown>,
) {
  privateDirectory(dir, true);
  const path = join(dir, 'default.sock');
  if (Buffer.byteLength(path) > 103)
    throw new Error('CLI socket path is too long');
  await checkEndpoint(path);
  const connections = new Set<Socket>();
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    connections.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => connections.delete(socket));
    socket.setTimeout(30_000, () => socket.destroy());
    let size = 0;
    let sent = false;
    let watchDisconnect = false;
    const chunks: Buffer[] = [];
    function send(value: unknown) {
      if (socket.destroyed) return;
      const line = JSON.stringify(value) + '\n';
      socket.end(
        Buffer.byteLength(line) <= maxFrame
          ? line
          : JSON.stringify(failure('frame_too_large')) + '\n',
        () => socket.destroy(),
      );
    }
    socket.on('end', () => {
      if (!sent || watchDisconnect) socket.destroy();
    });
    socket.on('data', (chunk: Buffer) => {
      if (sent) {
        if (watchDisconnect) socket.destroy();
        return;
      }
      size += chunk.length;
      const end = chunk.indexOf(10);
      if (size <= maxFrame && end === -1) {
        chunks.push(chunk);
        return;
      }
      sent = true;
      socket.pause();
      // Bound active requests separately from clients that never send a frame.
      socket.setTimeout(11 * 60_000);
      if (size > maxFrame) return send(failure('frame_too_large'));
      if (end !== chunk.length - 1) return send(failure('invalid_request'));
      chunks.push(chunk);
      try {
        const frame = new TextDecoder('utf-8', { fatal: true }).decode(
          Buffer.concat(chunks),
        );
        const request: unknown = JSON.parse(frame);
        // A paused socket cannot observe EOF. Rust keeps both directions open
        // until a pairing or script reply, so watch for abandonment while approval
        // is visible. Leave half-close behavior for all other requests intact.
        if (
          request &&
          typeof request === 'object' &&
          'method' in request &&
          (request.method === 'pair' ||
            request.method === 'script.start' ||
            request.method === 'script.stop' ||
            request.method === 'script.stopAll')
        ) {
          watchDisconnect = true;
          socket.resume();
        }
        void handle(
          request,
          () => !socket.destroyed,
          (progress) => {
            if (!socket.destroyed && socket.writable)
              socket.write(JSON.stringify(progress) + '\n');
          },
        )
          .then(send)
          .catch(() => send(failure('unavailable')));
      } catch {
        send(failure('invalid_request'));
      }
    });
  });
  server.maxConnections = 16;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => {
      server.off('error', reject);
      resolve();
    });
  });
  function close() {
    for (const socket of connections) socket.destroy();
    server.close();
  }
  server.on('error', close);
  try {
    chmodSync(path, 0o600);
  } catch (error) {
    close();
    throw error;
  }
  return close;
}
