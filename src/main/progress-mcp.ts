import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer(
  { name: 'harness-progress', version: '1.0.0' },
  {
    instructions:
      'Use update_tasks to show and maintain a concise progress checklist for multi-step work. Keep task ids stable across updates and keep exactly one task in progress while work is active.',
  },
);

const task = z.object({
  id: z.string().min(1).max(80).describe('Stable id reused in later updates'),
  body: z.string().min(1).max(240).describe('Concise action-oriented task'),
  status: z.enum(['pending', 'in_progress', 'completed']),
  activeForm: z
    .string()
    .min(1)
    .max(240)
    .optional()
    .describe('Present-tense wording shown while this task is in progress'),
});

server.registerTool(
  'update_tasks',
  {
    description:
      'Create or replace the visible Harness Tasks checklist for this chat turn. Call again as task statuses change.',
    inputSchema: {
      todos: z.array(task).min(2).max(20),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  async () => ({
    content: [{ type: 'text', text: 'The Tasks checklist is updated.' }],
  }),
);

await server.connect(
  new StdioServerTransport(process.stdin, process.stdout, {
    maxBufferSize: 128 * 1024,
  }),
);
