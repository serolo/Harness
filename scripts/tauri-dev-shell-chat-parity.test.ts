import { describe, expect, it } from 'vitest';
import type { ChatHistory } from '../src/shared/ipc';
import { heldOut } from '../spikes/tauri-dev-shell/chat-history-rs/heldOut.mjs';
import { encodeSample } from '../spikes/tauri-dev-shell/chat-history-rs/encode';
import { replay } from '../spikes/tauri-dev-shell/chat-history-rs/replay';

describe('offline chat history Rust Anything reference', () => {
  it.each(['invalid', '{}', '[]'])(
    'rejects malformed encoded inputs',
    (data) => {
      expect(replay(data)).toBe('');
    },
  );

  it('encodes original UTF-16 units and context selection with a non-text delimiter', () => {
    const contextId = 'first';
    const history: ChatHistory = {
      turns: [
        {
          id: 'proof',
          idx: 0,
          contextId,
          workspaceId: 'dev-workspace',
          status: 'interrupted',
          mode: null,
          sessionId: null,
          startedAt: 0,
          endedAt: 1,
          inputTokens: 0,
          outputTokens: null,
          costMicros: 0,
          events: [
            {
              id: 'a',
              turnId: 'proof',
              kind: 'text',
              event: { kind: 'text', delta: '\ud83d' },
              ts: 1,
            },
            {
              id: 'b',
              turnId: 'proof',
              kind: 'text',
              event: { kind: 'text', delta: '\ude80' },
              ts: 1,
            },
            {
              id: 'c',
              turnId: 'proof',
              kind: 'user_message',
              event: { kind: 'user_message', text: 'é' },
              ts: 1,
            },
            {
              id: 'd',
              turnId: 'proof',
              kind: 'text',
              event: { kind: 'text', delta: '!' },
              ts: 1,
            },
          ],
        },
      ],
    };
    const before = structuredClone(history);
    const render = (tab: string) =>
      JSON.parse(replay(encodeSample({ contextId: tab, history })));
    const row = {
      turnId: 'proof',
      contextId,
      status: 'interrupted',
      startedAt: 0,
      endedAt: 1,
      costMicros: 0,
      usage: { inputTokens: 0 },
      events: [
        { kind: 'text', delta: [0xd83d, 0xde80] },
        { kind: 'user_message', text: [101, 769] },
        { kind: 'text', delta: [33] },
      ],
    };
    expect(render('first')).toEqual({ all: [row], selected: [row] });
    expect(render('second')).toEqual({ all: [row], selected: [] });
    expect(history).toEqual(before);
  });

  it('exercises distinct held-out tab projections including empty, missing and unowned contexts', () => {
    const cases = heldOut.map((sample: Parameters<typeof encodeSample>[0]) =>
      encodeSample(sample),
    );
    expect(new Set(cases).size).toBe(36);
    for (const encoded of cases) {
      const { all, selected } = JSON.parse(replay(encoded));
      expect(Array.isArray(all)).toBe(true);
      expect(Array.isArray(selected)).toBe(true);
    }
  });
});
