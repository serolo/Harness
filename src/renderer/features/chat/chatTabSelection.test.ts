import { describe, expect, it } from 'vitest';
import {
  closedChatTab,
  createdChatTab,
  restoreChatTab,
  chatTabLabel,
} from './chatTabSelection';

// Cases fixed from the original ChatPanel selection and rename handlers.
const ids = Object.freeze(['a', 'c', 'e']);
describe('manual tab selection', () => {
  it('restores a live remembered ID or the first persisted ID', () => {
    expect(restoreChatTab(ids, 'c')).toBe('c');
    expect(restoreChatTab(ids, 'b')).toBe('a');
    expect(restoreChatTab(ids, null)).toBe('a');
    expect(restoreChatTab([], 'a')).toBeNull();
  });
  it('adopts the ID returned by create without disturbing prior order', () => {
    expect(createdChatTab(ids, 'b')).toEqual({
      ids: ['a', 'c', 'e', 'b'],
      activeId: 'b',
    });
    expect(createdChatTab([], 'b')).toEqual({ ids: ['b'], activeId: 'b' });
  });
  it.each([
    ['a', 'a', ['c', 'e'], 'c'],
    ['c', 'c', ['a', 'e'], 'e'],
    ['e', 'e', ['a', 'c'], 'c'],
    ['c', 'a', ['c', 'e'], 'c'],
    ['a', 'missing', ['a', 'c', 'e'], 'a'],
    [null, 'c', ['a', 'e'], null],
  ] as const)(
    'selects after close (active %s, closed %s)',
    (active, id, remaining, next) => {
      expect(closedChatTab(ids, active, id)).toEqual({
        ids: remaining,
        activeId: next,
      });
    },
  );
  it('leaves last-tab replacement to authoritative storage', () => {
    expect(closedChatTab(['a'], 'a', 'a')).toEqual({ ids: [], activeId: null });
    expect(closedChatTab([], null, 'a')).toEqual({ ids: [], activeId: null });
  });
  it.each([
    ['  ', 'Untitled'],
    ['\u00a0\ufeff', 'Untitled'],
    ['\u0085x\u0085', '\u0085x\u0085'],
    ['  e\u0301 🪴 ', 'e\u0301 🪴'],
  ])('normalizes JS whitespace only: %j', (raw, expected) => {
    expect(chatTabLabel(raw)).toBe(expected);
  });
});
