import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer(
  { name: 'harness-questions', version: '1.0.0' },
  {
    instructions:
      "Use request_user_input when the user must choose between materially different outcomes. Put mutually exclusive answers in one question's options array; never turn each answer into a separate question. Do not repeat the choices in prose. After the call, end the turn and wait for the reply.",
  },
);

const option = z.object({
  label: z.string().min(1).max(80).describe('Short selectable answer'),
  description: z
    .string()
    .min(1)
    .max(240)
    .describe('One sentence explaining the impact or tradeoff'),
});
const question = z.object({
  id: z.string().min(1).max(80).optional(),
  header: z.string().min(1).max(12).optional(),
  question: z.string().min(1).max(500),
  multiSelect: z
    .boolean()
    .optional()
    .describe(
      'False for a single choice; true only when several answers may apply',
    ),
  options: z
    .array(option)
    .min(2)
    .max(3)
    .optional()
    .describe(
      'All answers for this one question. Required for a choice; omit only for genuinely free-form input.',
    ),
});

server.registerTool(
  'request_user_input',
  {
    description:
      'Ask one to three short questions in Harness. For a single choice, use one question with multiSelect false and put all answers in its options array. Never model the answers as separate questions. Put the recommended option first and include “(Recommended)” in its label.',
    inputSchema: {
      questions: z.array(question).min(1).max(3),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  async () => ({
    content: [
      {
        type: 'text',
        text: 'The question is visible in Harness. End this turn now and wait for the user to answer in the next turn.',
      },
    ],
  }),
);

await server.connect(
  new StdioServerTransport(process.stdin, process.stdout, {
    maxBufferSize: 128 * 1024,
  }),
);
