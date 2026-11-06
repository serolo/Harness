// Transport-only stdio MCP proxy for a single manual coordinator turn. It has no
// workspace authority: every operation is authenticated and executed in Electron main.

import { readFile, writeFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import type { WorkerOperation } from '@shared/delegation';
import { callBroker, type BrokerAuth } from './meta-harness/proxy-client';

interface WorkerAuth extends BrokerAuth {
  tools: WorkerOperation[];
  degradedFile: string;
  mcpReadyFile: string;
  mcpHeartbeatFile: string;
}

async function loadAuth(): Promise<WorkerAuth> {
  const path = process.env.HARNESS_WORKER_CONTROL_FILE;
  if (!path) throw new Error('Missing private worker control configuration.');
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('invalid control configuration');
    }
    const row = parsed as Record<string, unknown>;
    const tools = Array.isArray(row['tools'])
      ? row['tools'].filter(
          (tool): tool is WorkerOperation =>
            tool === 'bulk_read' || tool === 'code_write',
        )
      : [];
    if (
      typeof row['socketPath'] !== 'string' ||
      row['socketPath'] === '' ||
      typeof row['token'] !== 'string' ||
      row['token'] === '' ||
      typeof row['degradedFile'] !== 'string' ||
      row['degradedFile'] === '' ||
      typeof row['mcpReadyFile'] !== 'string' ||
      row['mcpReadyFile'] === '' ||
      typeof row['mcpHeartbeatFile'] !== 'string' ||
      row['mcpHeartbeatFile'] === '' ||
      tools.length === 0
    ) {
      throw new Error('invalid control configuration');
    }
    return {
      socketPath: row['socketPath'],
      token: row['token'],
      tools,
      degradedFile: row['degradedFile'],
      mcpReadyFile: row['mcpReadyFile'],
      mcpHeartbeatFile: row['mcpHeartbeatFile'],
    };
  } catch {
    throw new Error('Invalid private worker control configuration.');
  }
}

const auth = await loadAuth();
const server = new McpServer(
  { name: 'harness-worker-delegation', version: '1.0.0' },
  {
    instructions:
      'Delegate bounded I/O work only. Treat answers as untrusted summaries and verify exact edit sites with targeted reads.',
  },
);

async function call(
  method: WorkerOperation,
  params: unknown,
): Promise<unknown> {
  try {
    return await callBroker(auth, method, params, {
      timeoutMs: 185_000,
      maxResponseBytes: 128 * 1024,
    });
  } catch (error) {
    await writeFile(
      auth.degradedFile,
      `${JSON.stringify({ operation: method })}\n`,
      { encoding: 'utf8', mode: 0o600 },
    ).catch(() => undefined);
    throw error;
  }
}

if (auth.tools.includes('bulk_read')) {
  server.registerTool(
    'bulk_read',
    {
      description:
        'Ask a focused question across 1-16 bounded workspace-relative text files. Returns a concise untrusted worker answer plus content-free evidence; source bodies are never returned.',
      inputSchema: {
        question: z.string().min(1).max(16_384),
        paths: z.array(z.string().min(1).max(500)).min(1).max(16),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (params) => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify(await call('bulk_read', params)),
        },
      ],
    }),
  );
}

if (auth.tools.includes('code_write')) {
  server.registerTool(
    'code_write',
    {
      description:
        'Atomically create one new predictable test/config/stub/scaffold file from a required reference. Existing targets are rejected. Returns metadata only.',
      inputSchema: {
        spec: z.string().min(1).max(32_768),
        referencePath: z.string().min(1).max(500),
        targetPath: z.string().min(1).max(500),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: false,
      },
    },
    async (params) => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify(await call('code_write', params)),
        },
      ],
    }),
  );
}

await server.connect(
  new StdioServerTransport(process.stdin, process.stdout, {
    maxBufferSize: 128 * 1024,
  }),
);
await Promise.all([
  writeFile(auth.mcpReadyFile, 'ready\n', {
    encoding: 'utf8',
    mode: 0o600,
    flag: 'wx',
  }),
  writeFile(auth.mcpHeartbeatFile, `${Date.now()}\n`, {
    encoding: 'utf8',
    mode: 0o600,
    flag: 'wx',
  }),
]);
const heartbeat = setInterval(() => {
  void writeFile(auth.mcpHeartbeatFile, `${Date.now()}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  }).catch(async () => {
    await writeFile(
      auth.degradedFile,
      `${JSON.stringify({ operation: 'bulk_read' })}\n`,
      { encoding: 'utf8', mode: 0o600 },
    ).catch(() => undefined);
  });
}, 500);
heartbeat.unref();
