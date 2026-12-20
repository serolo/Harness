import { describe, expect, it } from 'vitest';
import { heldOut } from '../spikes/tauri-dev-shell/chat-actions-rs/heldOut.mjs';
import { encodeSample } from '../spikes/tauri-dev-shell/chat-actions-rs/encode';
import { replay } from '../spikes/tauri-dev-shell/chat-actions-rs/replay';

describe('offline conversation action reference', () => {
  it('preserves raw rows, ordering, detached targets and explicit nulls', () => {
    const compare = (i: number) => JSON.parse(replay(encodeSample(heldOut[i])));
    expect(compare(0)).toEqual({
      fork: {
        turnId: 'unseen-0',
        position: 12,
        initialHarness: 'codex',
        initialSessionId: 'fixture-only-codex',
        initialModel: 'fixture-model',
      },
      visible: ['earlier', 'unseen-0', 'sibling'],
      affected: [],
    });
    expect(compare(24)).toMatchObject({
      fork: {
        initialHarness: 'claude_code',
        initialSessionId: 'fixture-only-claude',
        initialModel: null,
      },
    });
    expect(compare(14)).toEqual({
      fork: null,
      affected: ['earlier', 'unseen-14'],
      visible: ['sibling'],
    });
    expect(compare(20)).toEqual({
      fork: null,
      affected: ['earlier', 'unseen-20', 'sibling', 'detached'],
      visible: [],
    });
    expect(compare(21)).toEqual({
      fork: null,
      affected: ['foreign'],
      visible: [],
    });
    expect(compare(23)).toEqual({ fork: null, affected: [], visible: [] });
    for (const i of [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 16, 22]) {
      expect(compare(i)).toBeNull();
    }
    expect(compare(2).fork).toBeTruthy();
    expect(compare(12).fork).toBeTruthy();
    expect(compare(17).visible).toEqual(['sibling']);
  });
  it('distinguishes valid denials from malformed probes in unseen inputs', () => {
    const probes = heldOut.map(encodeSample);
    expect(probes.length).toBeGreaterThanOrEqual(32);
    expect(new Set(probes).size).toBe(probes.length);
    for (const input of probes) expect(replay(input)).not.toBe('');
    expect(replay(probes[3])).toBe('null');
    for (const input of [
      'null',
      '[]{',
      '{}',
      encodeSample({ ...heldOut[0], extra: true }),
      encodeSample({
        ...heldOut[0],
        action: { kind: 'context', workspaceId: 'dev-workspace' },
      }),
    ])
      expect(replay(input)).toBe('');
  });
});
