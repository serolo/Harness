// Self-validation for the stream-JSON parser (Task 2). Proves the two load-bearing
// properties NOW: the normalization table (each fixture → the expected AgentEvent[])
// and partial-line buffering across arbitrary chunk boundaries. The test-author will
// later layer full `toMatchSnapshot()` coverage on top (phase-doc §9 / plan Task 9).
//
// IMPORTANT — CLI-drift tripwire: the fixtures under ./fixtures are HAND-AUTHORED
// representative samples of `claude --output-format stream-json --verbose`, since no
// real `claude` CLI is available in this environment. They MUST be re-recorded against
// a real CLI to become a true drift detector; until then they only prove the mapping
// logic, not fidelity to the current CLI output.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import type { AgentEvent } from '@shared/harness';
import {
  createClaudeStreamNormalizer,
  createJsonLineSplitter,
  extractSessionId,
  normalize,
  type NormalizeResult,
} from './parser';

/** Read a fixture file (resolved relative to this test) as a raw string. */
function readFixture(name: string): string {
  return readFileSync(
    fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)),
    'utf8',
  );
}

/**
 * Feed a whole fixture through the splitter in one push (+flush) and normalize
 * every object, collecting the AgentEvents and any captured session id. This is
 * the same funnel the adapter uses: splitter → normalize → sink.
 */
function run(raw: string): { events: AgentEvent[]; sessionIds: string[] } {
  const splitter = createJsonLineSplitter();
  const objects = [...splitter.push(raw), ...splitter.flush()];
  return collect(objects);
}

function runCorrelated(raw: string): {
  events: AgentEvent[];
  sessionIds: string[];
} {
  const splitter = createJsonLineSplitter();
  const normalizer = createClaudeStreamNormalizer();
  const objects = [...splitter.push(raw), ...splitter.flush()];
  const events: AgentEvent[] = [];
  const sessionIds: string[] = [];
  for (const object of objects) {
    for (const result of normalizer.normalize(object)) {
      applyResult(result, events, sessionIds);
    }
  }
  return { events, sessionIds };
}

it('correlates Claude MCP activity with its result without exposing tool data', () => {
  const { events } = runCorrelated(
    [
      {
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'mcp-1',
              name: 'mcp__example__read_task',
              input: { command: 'private argument' },
            },
          ],
        },
      },
      {
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'mcp-1',
              is_error: true,
              content: 'private result',
            },
          ],
        },
      },
    ]
      .map((event) => JSON.stringify(event))
      .join('\n'),
  );
  const activity = events.filter((event) => event.kind === 'session_activity');
  expect(activity).toMatchObject([
    {
      operationId: 'claude:tool:mcp-1',
      station: 'mcp',
      action: 'mcp_tool',
      status: 'running',
    },
    {
      operationId: 'claude:tool:mcp-1',
      station: 'mcp',
      action: 'mcp_tool',
      status: 'failed',
    },
  ]);
  expect(JSON.stringify(activity)).not.toMatch(/private|read_task/);
});

function collect(objects: unknown[]): {
  events: AgentEvent[];
  sessionIds: string[];
} {
  const events: AgentEvent[] = [];
  const sessionIds: string[] = [];
  for (const obj of objects) {
    for (const result of normalize(obj)) {
      applyResult(result, events, sessionIds);
    }
  }
  return { events, sessionIds };
}

function applyResult(
  result: NormalizeResult,
  events: AgentEvent[],
  sessionIds: string[],
): void {
  if (result === null) {
    return;
  }
  if (result.type === 'session') {
    sessionIds.push(result.sessionId);
  } else {
    events.push(result.event);
  }
}

function withoutActivity(events: AgentEvent[]): AgentEvent[] {
  return events.filter((event) => event.kind !== 'session_activity');
}

describe('createJsonLineSplitter', () => {
  it('parses complete lines and holds a partial trailing line', () => {
    const splitter = createJsonLineSplitter();
    // Two complete lines + a partial third with no terminating newline.
    const first = splitter.push('{"type":"a"}\n{"type":"b"}\n{"type":"c"');
    expect(first).toEqual([{ type: 'a' }, { type: 'b' }]);
    // Complete the third line; only it comes out now.
    const second = splitter.push('}\n');
    expect(second).toEqual([{ type: 'c' }]);
  });

  it('buffers a JSON object split across arbitrary byte boundaries', () => {
    const raw = readFixture('text.jsonl');
    // Split at every single character to stress the cross-chunk buffering: the
    // result must be identical to feeding the whole payload at once.
    const splitter = createJsonLineSplitter();
    const objects: unknown[] = [];
    for (const ch of raw) {
      objects.push(...splitter.push(ch));
    }
    objects.push(...splitter.flush());

    const whole = createJsonLineSplitter();
    const expected = [...whole.push(raw), ...whole.flush()];
    expect(objects).toEqual(expected);
    expect(objects).toHaveLength(4); // init + 2 assistant + result
  });

  it('flushes a final line that lacks a trailing newline', () => {
    const splitter = createJsonLineSplitter();
    expect(splitter.push('{"type":"result","subtype":"success"}')).toEqual([]);
    expect(splitter.flush()).toEqual([{ type: 'result', subtype: 'success' }]);
  });

  it('skips malformed lines (reports via onWarn) without throwing', () => {
    const warnings: string[] = [];
    const splitter = createJsonLineSplitter((msg) => warnings.push(msg));
    const out = splitter.push('{"type":"a"}\nnot json at all\n{"type":"b"}\n');
    expect(out).toEqual([{ type: 'a' }, { type: 'b' }]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('malformed');
  });
});

describe('normalize — normalization table', () => {
  it('extracts snake_case and camelCase session ids from any stream record', () => {
    expect(
      extractSessionId({
        type: 'assistant',
        session_id: 'session-from-assistant',
      }),
    ).toBe('session-from-assistant');
    expect(
      extractSessionId({
        type: 'result',
        sessionId: 'session-from-result',
      }),
    ).toBe('session-from-result');
    expect(extractSessionId({ type: 'assistant', session_id: '' })).toBe(
      undefined,
    );
    expect(extractSessionId(null)).toBeUndefined();
  });

  it('captures the session id from the system/init event (text fixture)', () => {
    const { events, sessionIds } = run(readFixture('text.jsonl'));
    expect(sessionIds).toEqual(['sess-text-001']);
    expect(withoutActivity(events)).toEqual([
      { kind: 'model_info', model: 'claude-opus-4' },
      { kind: 'text', delta: 'Hello, ' },
      { kind: 'text', delta: 'world.' },
      { kind: 'turn_end', usage: { inputTokens: 123, outputTokens: 45 } },
    ]);
  });

  it('maps a tool_use + tool_result + success result', () => {
    const { events, sessionIds } = run(readFixture('tool_use.jsonl'));
    expect(sessionIds).toEqual(['sess-tool-001']);
    expect(withoutActivity(events)).toEqual([
      { kind: 'model_info', model: 'claude-opus-4' },
      {
        kind: 'tool_use',
        name: 'Bash',
        input: { command: 'ls -la', description: 'List files' },
      },
      {
        kind: 'tool_result',
        output: 'total 0\ndrwxr-xr-x  2 user staff 64 file.txt',
      },
      { kind: 'turn_end', usage: { inputTokens: 200, outputTokens: 30 } },
    ]);
  });

  it('retains the shell classification when a tool_result completes its tool_use', () => {
    const { events } = runCorrelated(readFixture('tool_use.jsonl'));
    expect(
      events.filter(
        (event) =>
          event.kind === 'session_activity' && event.operationId === 'toolu_01',
      ),
    ).toEqual([
      expect.objectContaining({
        kind: 'session_activity',
        operationId: 'toolu_01',
        station: 'shell',
        status: 'running',
        action: 'shell_command',
        commandSummary: 'ls -la',
      }),
      expect.objectContaining({
        kind: 'session_activity',
        operationId: 'toolu_01',
        station: 'shell',
        status: 'completed',
        action: 'shell_command',
        commandSummary: 'ls -la',
      }),
    ]);
  });

  it('surfaces thinking blocks as generic live activity', () => {
    expect(
      collect([
        {
          type: 'assistant',
          message: {
            content: [{ type: 'thinking', thinking: 'private reasoning' }],
          },
        },
      ]).events,
    ).toEqual([{ kind: 'activity', title: 'Thinking' }]);
  });

  it('maps Write→create and Edit→modify file_edit events (not raw tool_use)', () => {
    const { events } = run(readFixture('file_edit.jsonl'));
    expect(withoutActivity(events)).toEqual([
      { kind: 'model_info', model: 'claude-opus-4' },
      { kind: 'file_edit', path: '/repo/src/new.ts', op: 'create' },
      { kind: 'file_edit', path: '/repo/src/existing.ts', op: 'modify' },
      { kind: 'turn_end', usage: { inputTokens: 300, outputTokens: 80 } },
    ]);
  });

  it('maps a result with is_error:true to an error event carrying only a message', () => {
    const { events } = run(readFixture('error.jsonl'));
    expect(withoutActivity(events)).toEqual([
      { kind: 'model_info', model: 'claude-opus-4' },
      { kind: 'error', message: 'The agent hit an unrecoverable error.' },
    ]);
  });

  it('captures session on resume and maps TodoWrite to a todo_update', () => {
    const { events, sessionIds } = run(readFixture('resume.jsonl'));
    expect(sessionIds).toEqual(['sess-resume-abc']);
    expect(withoutActivity(events)).toEqual([
      { kind: 'model_info', model: 'claude-opus-4' },
      { kind: 'text', delta: 'Resuming where we left off.' },
      {
        kind: 'todo_update',
        todos: [
          {
            id: '0',
            body: 'Read the spec',
            done: true,
            source: 'agent',
            status: 'completed',
            activeForm: 'Reading the spec',
          },
          {
            id: '1',
            body: 'Implement the parser',
            done: false,
            source: 'agent',
            status: 'in_progress',
            activeForm: 'Implementing the parser',
          },
        ],
      },
      { kind: 'turn_end', usage: { inputTokens: 500, outputTokens: 60 } },
    ]);
  });

  it('maps the Harness progress tool to the same todo_update event', () => {
    expect(
      normalize({
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              name: 'mcp__harness-progress__update_tasks',
              input: {
                todos: [
                  {
                    id: 'inspect',
                    body: 'Inspect the current behavior',
                    status: 'completed',
                  },
                  {
                    id: 'fix',
                    body: 'Implement the fix',
                    status: 'in_progress',
                    activeForm: 'Implementing the fix',
                  },
                ],
              },
            },
          ],
        },
      }),
    ).toEqual([
      {
        type: 'event',
        event: {
          kind: 'todo_update',
          todos: [
            {
              id: 'inspect',
              body: 'Inspect the current behavior',
              done: true,
              source: 'agent',
              status: 'completed',
            },
            {
              id: 'fix',
              body: 'Implement the fix',
              done: false,
              source: 'agent',
              status: 'in_progress',
              activeForm: 'Implementing the fix',
            },
          ],
        },
      },
    ]);
  });

  it('ignores an unknown top-level type (forward-compat)', () => {
    const { events, sessionIds } = run(readFixture('unknown.jsonl'));
    expect(events).toEqual([]);
    expect(sessionIds).toEqual([]);
  });

  it('returns [] for non-record and structurally-empty input', () => {
    expect(normalize(null)).toEqual([]);
    expect(normalize(42)).toEqual([]);
    expect(normalize('a string')).toEqual([]);
    expect(normalize([])).toEqual([]);
    expect(normalize({ type: 'assistant' })).toEqual([]); // no message.content
  });

  it('falls back to a subtype message when an error result has no result string', () => {
    expect(normalize({ type: 'result', subtype: 'error_max_turns' })).toEqual([
      { type: 'event', event: { kind: 'error', message: 'error_max_turns' } },
    ]);
  });

  it('omits usage when the result carries none', () => {
    expect(normalize({ type: 'result', subtype: 'success' })).toEqual([
      { type: 'event', event: { kind: 'turn_end' } },
    ]);
  });

  it('captures coordinator message_start input with cache reads and writes, ignoring partial content', () => {
    const start = {
      type: 'stream_event',
      parent_tool_use_id: null,
      event: {
        type: 'message_start',
        message: {
          usage: {
            input_tokens: 3,
            cache_read_input_tokens: 10_000,
            cache_creation_input_tokens: 2_000,
            output_tokens: 1,
          },
        },
      },
    };
    const { events } = runCorrelated(
      [
        { ...start, parent_tool_use_id: 'child' },
        start,
        {
          ...start,
          event: {
            type: 'content_block_delta',
            delta: { type: 'text_delta', text: 'Extra' },
          },
        },
        { ...start, event: { type: 'message_start', message: {} } },
        {
          type: 'assistant',
          message: { content: [{ type: 'text', text: 'Done' }] },
        },
      ]
        .map((record) => JSON.stringify(record))
        .join('\n'),
    );
    expect(events).toEqual([
      {
        kind: 'context_usage',
        usage: {
          inputTokens: 12_003,
          inputOnly: true,
          cachedInputTokens: 10_000,
          cacheWriteInputTokens: 2_000,
        },
      },
      { kind: 'text', delta: 'Done' },
    ]);
  });

  it.each([
    { input_tokens: 0, output_tokens: 1 },
    { input_tokens: -1, cache_read_input_tokens: 100 },
    { input_tokens: 3, cache_creation_input_tokens: '500' },
    { input_tokens: 0.5, cache_read_input_tokens: 0.5 },
    { input_tokens: Number.MAX_SAFE_INTEGER, cache_read_input_tokens: 1 },
  ])('ignores unusable request-start usage %o', (usage) => {
    expect(
      normalize({
        type: 'stream_event',
        event: { type: 'message_start', message: { usage } },
      }),
    ).toEqual([]);
  });

  it('captures per-call context usage from assistant messages', () => {
    expect(
      normalize({
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: 'Done' }],
          usage: {
            input_tokens: 3,
            cache_read_input_tokens: 100_000,
            cache_creation_input_tokens: 2_000,
            output_tokens: 400,
          },
        },
      }).filter(
        (result) =>
          result?.type !== 'event' || result.event.kind !== 'session_activity',
      ),
    ).toEqual([
      { type: 'event', event: { kind: 'text', delta: 'Done' } },
      {
        type: 'event',
        event: {
          kind: 'context_usage',
          usage: {
            inputTokens: 102_003,
            cachedInputTokens: 100_000,
            cacheWriteInputTokens: 2_000,
            outputTokens: 400,
          },
        },
      },
    ]);
  });

  it('keeps subagent activity but excludes its context snapshot', () => {
    expect(
      normalize({
        type: 'assistant',
        parent_tool_use_id: 'toolu_parent_agent',
        agent_id: 'agent-child',
        message: {
          content: [
            { type: 'text', text: 'Subagent progress' },
            {
              type: 'tool_use',
              name: 'Read',
              input: { file_path: '/repo/src/app.ts' },
            },
          ],
          usage: {
            input_tokens: 2,
            cache_read_input_tokens: 52_747,
            output_tokens: 8,
          },
        },
      }).filter(
        (result) =>
          result?.type !== 'event' || result.event.kind !== 'session_activity',
      ),
    ).toEqual([
      {
        type: 'event',
        event: { kind: 'text', delta: 'Subagent progress' },
      },
      {
        type: 'event',
        event: {
          kind: 'tool_use',
          name: 'Read',
          input: { file_path: '/repo/src/app.ts' },
        },
      },
    ]);
  });

  it('normalizes a coordinator auto-compaction boundary', () => {
    expect(
      normalize({
        type: 'system',
        subtype: 'compact_boundary',
        session_id: 'session-main',
        compact_metadata: {
          trigger: 'auto',
          pre_tokens: 167_166,
          post_tokens: 23_170,
          cumulative_dropped_tokens: 143_996,
          duration_ms: 88_049,
        },
      }),
    ).toEqual([
      {
        type: 'event',
        event: {
          kind: 'context_compaction',
          trigger: 'auto',
          preTokens: 167_166,
          postTokens: 23_170,
          cumulativeDroppedTokens: 143_996,
          durationMs: 88_049,
        },
      },
    ]);
  });

  it('ignores subagent and malformed compaction boundaries', () => {
    expect(
      normalize({
        type: 'system',
        subtype: 'compact_boundary',
        parent_tool_use_id: 'toolu_parent_agent',
        compact_metadata: {
          trigger: 'auto',
          pre_tokens: 50_000,
          post_tokens: 10_000,
          cumulative_dropped_tokens: 40_000,
        },
      }),
    ).toEqual([]);
    expect(
      normalize({
        type: 'system',
        subtype: 'compact_boundary',
        compact_metadata: { trigger: 'auto', pre_tokens: 50_000 },
      }),
    ).toEqual([]);
  });

  it('falls back to raw tool_use when a file-edit tool has no resolvable path', () => {
    expect(
      normalize({
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', name: 'Edit', input: {} }],
        },
      }),
    ).toEqual([
      { type: 'event', event: { kind: 'tool_use', name: 'Edit', input: {} } },
    ]);
  });

  it('maps AskUserQuestion to a structured question request', () => {
    expect(
      normalize({
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'tool-question-1',
              name: 'AskUserQuestion',
              input: {
                questions: [
                  {
                    header: 'Approach',
                    question: 'Which implementation should I use?',
                    options: [
                      { label: 'Simple', description: 'Smallest change' },
                      { label: 'Complete', description: 'Full workflow' },
                    ],
                    multiSelect: false,
                  },
                ],
              },
            },
          ],
        },
      }).filter(
        (result) =>
          result?.type !== 'event' || result.event.kind !== 'session_activity',
      ),
    ).toEqual([
      {
        type: 'event',
        event: {
          kind: 'question_request',
          requestId: 'tool-question-1',
          questions: [
            {
              id: undefined,
              header: 'Approach',
              question: 'Which implementation should I use?',
              multiSelect: false,
              options: [
                { label: 'Simple', description: 'Smallest change' },
                { label: 'Complete', description: 'Full workflow' },
              ],
            },
          ],
        },
      },
    ]);
  });

  it('maps a can_use_tool control request to a permission request', () => {
    expect(
      normalize({
        type: 'control_request',
        request_id: 'permission-1',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'Bash',
          input: { command: 'npm publish' },
          title: 'Claude wants to publish a package',
          description: 'This command changes an external registry.',
        },
      }),
    ).toEqual([
      {
        type: 'event',
        event: {
          kind: 'permission_request',
          requestId: 'permission-1',
          title: 'Claude wants to publish a package',
          description: 'This command changes an external registry.',
          toolName: 'Bash',
          input: { command: 'npm publish' },
        },
      },
    ]);
  });
});
