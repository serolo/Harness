import { describe, expect, it } from 'vitest';
import { heldOut } from '../spikes/tauri-dev-shell/chat-tabs-rs/heldOut.mjs';
import { encodeSample } from '../spikes/tauri-dev-shell/chat-tabs-rs/encode';
import { replay } from '../spikes/tauri-dev-shell/chat-tabs-rs/replay';

const input = {
  ids: ['h', 'j', 'm'],
  remembered: 'unknown',
  activeId: 'j',
  createdId: 'a',
  closedId: 'j',
  draft: '\ufeff e\u0301 🪴\u00a0',
};
describe('tab decision reference', () => {
  it('preserves sparse input order, JS whitespace and code units and chooses the active middle tab successor', () => {
    expect(JSON.parse(replay(encodeSample(input)))).toEqual({
      restored: 'h',
      created: { activeId: 'a', ids: ['h', 'j', 'm', 'a'] },
      closed: { activeId: 'm', ids: ['h', 'm'] },
      label: [101, 769, 32, 0xd83e, 0xdeb4],
    });
  });
  it('retains all unseen inputs as distinct valid comparisons', () => {
    const samples = heldOut.map(encodeSample);
    expect(new Set(samples).size).toBe(samples.length);
    expect(samples.length).toBeGreaterThanOrEqual(32);
    for (const sample of samples) expect(replay(sample)).not.toBe('');
  });
  it.each(['invalid', 'null', '[]', '{}'])(
    'rejects malformed input %s',
    (encoded) => {
      expect(replay(encoded)).toBe('');
    },
  );
});
