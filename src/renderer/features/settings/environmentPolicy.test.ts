import { describe, it, expect } from 'vitest';
import {
  envRecord,
  normalizeSamples,
  mcpConfig,
  mcpDraft,
  hasDuplicateMcpEnvKeys,
  duplicateMcpEnvKeys,
} from './environmentPolicy';

describe('Environment projection', () => {
  it('preserves original key order and the last assigned value while ignoring blanks', () => {
    expect(
      Object.entries(
        envRecord([
          ['C', 'one'],
          ['', 'two'],
          ['A', 'two'],
          ['C', ''],
        ]),
      ),
    ).toEqual([
      ['C', ''],
      ['A', 'two'],
    ]);
    expect(
      normalizeSamples([
        [3, 1],
        [0, 2],
        [1, 2],
        [3, 3],
      ]),
    ).toEqual([
      [3, 3],
      [1, 2],
    ]);
    expect(
      normalizeSamples([
        [0, 1],
        [0, 2],
      ]),
    ).toEqual([]);
  });
  it('omits absent collections without merging arguments or servers', () => {
    const server = { name: 'fixture', command: 'inert' };
    const empty = mcpDraft(server);
    empty.env.push(['', 'one'], ['', 'two']);
    expect(mcpConfig(empty)).toStrictEqual(server);
    const full = {
      ...server,
      args: ['one two', '', 'one two'],
      env: { A: 'one' },
    };
    const draft = mcpDraft(full);
    expect(mcpConfig(draft)).toStrictEqual(full);
    expect(hasDuplicateMcpEnvKeys([empty, draft, mcpDraft(full)])).toBe(false);
    draft.env.push(['A', ''], ['A', 'two']);
    expect(duplicateMcpEnvKeys(draft)).toEqual(new Set(['A']));
    expect(hasDuplicateMcpEnvKeys([empty, draft])).toBe(true);
  });
});
