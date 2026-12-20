// Private per-turn transport. The callback captures the specific grant in main.
// Provider input can never select a window, workspace, chat or replacement grant.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { chmod, mkdtemp, rmdir } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

import type { BrowserAction } from '@shared/browser';
import type { McpServerConfig } from '@shared/harness';
import { BROWSER_SERVER } from './protocol';

export const MAX_RESPONSE_BYTES = 32 * 1024;
const MAX_REQUEST_BYTES = 16 * 1024;
const DEADLINE_MS = 15_000;

export const fields = {
  navigate: { url: z.string().min(1).max(2048) },
  click: { selector: z.string().min(1).max(512) },
  fill: { selector: z.string().min(1).max(512), value: z.string().max(1024) },
  check: { text: z.string().min(1).max(512) },
};

const request = z
  .object({
    id: z.string().uuid(),
    token: z.string().max(64),
    method: z.literal('browser'),
    params: z.discriminatedUnion('action', [
      z.object({ action: z.literal('inspect') }).strict(),
      z.object({ action: z.literal('navigate'), ...fields.navigate }).strict(),
      z.object({ action: z.literal('click'), ...fields.click }).strict(),
      z.object({ action: z.literal('fill'), ...fields.fill }).strict(),
      z.object({ action: z.literal('check'), ...fields.check }).strict(),
    ]),
  })
  .strict();

export type BrowserAccess = (
  action: BrowserAction,
  signal: AbortSignal,
) => Promise<string>;

export async function prepareBrowserTurn(run: BrowserAccess): Promise<{
  server: McpServerConfig;
  revoke: () => void;
}> {
  const token = randomBytes(32).toString('base64url');
  const expected = Buffer.from(token);
  // mkdtemp creates an owner-only directory. Keep the socket path short on macOS.
  const dir =
    process.platform === 'win32' ? undefined : await mkdtemp('/tmp/hbr-');
  const socketPath = dir
    ? join(dir, 'control.sock')
    : `\\\\.\\pipe\\hbr-${randomBytes(16).toString('hex')}`;
  const sockets = new Set<Socket>();
  const lifetime = new AbortController();
  let revoked = false;
  let busy = false;

  async function execute(frame: Buffer): Promise<string> {
    let id = '';
    try {
      const data = request.parse(JSON.parse(frame.toString('utf8')));
      id = data.id;
      const supplied = Buffer.from(data.token);
      if (
        revoked ||
        busy ||
        supplied.length !== expected.length ||
        !timingSafeEqual(expected, supplied)
      ) {
        throw new Error('unavailable');
      }
      // Never queue side effects that might execute after the client gave up.
      busy = true;
      try {
        const result = await run(data.params, lifetime.signal);
        const encoded = JSON.stringify({ id, ok: true, result });
        if (!revoked && Buffer.byteLength(encoded) < MAX_RESPONSE_BYTES)
          return encoded;
      } finally {
        busy = false;
      }
    } catch {
      // Never return a URL, selector, frame or native error in a broker failure.
    }
    return JSON.stringify({
      id,
      ok: false,
      error: 'Browser request unavailable',
    });
  }

  const server = createServer((socket) => {
    if (revoked) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    const timer = setTimeout(() => socket.destroy(), DEADLINE_MS);
    timer.unref();
    socket.once('close', () => {
      clearTimeout(timer);
      sockets.delete(socket);
    });
    socket.on('error', () => socket.destroy());
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      if (socket.destroyed) return;
      if (buffer.length + chunk.length > MAX_REQUEST_BYTES) {
        socket.destroy();
        return;
      }
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf(10);
      if (end < 0) return;
      socket.pause();
      void execute(buffer.subarray(0, end)).then((response) => {
        if (!socket.destroyed) socket.end(response + '\n');
      });
    });
  });
  server.maxConnections = 4;

  function revoke(): void {
    if (revoked) return;
    revoked = true;
    lifetime.abort();
    for (const socket of sockets) socket.destroy();
    if (server.listening) server.close();
    if (dir) void rmdir(dir).catch(() => undefined);
  }

  try {
    server.listen(socketPath);
    await once(server, 'listening');
    server.on('error', revoke);
    if (dir) await chmod(socketPath, 0o600);
    // electron-vite can split this module into an out/main/chunks file.
    const moduleDir = dirname(fileURLToPath(import.meta.url));
    const mainDir =
      basename(moduleDir) === 'chunks' ? dirname(moduleDir) : moduleDir;
    return {
      revoke,
      server: {
        name: BROWSER_SERVER,
        command: process.execPath,
        args: [join(mainDir, 'browser-mcp.js')],
        // Both providers store MCP env in private per-turn files, never argv.
        env: {
          ELECTRON_RUN_AS_NODE: '1',
          HARNESS_BROWSER_SOCKET: socketPath,
          HARNESS_BROWSER_TOKEN: token,
        },
      },
    };
  } catch {
    revoke();
    throw new Error('Could not prepare embedded browser');
  }
}
