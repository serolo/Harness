import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { validGitStagingMarker } from './tauri-dev-shell-git-staging-smoke.mjs';

describe('offline Git staging native evidence', () => {
  it.each([
    ['workflow', 0, 6, 6, 'a'],
    ['before', 1, 0, 0, 'a'],
    ['prepared', 1, 0, 0, 'a'],
    ['after', 1, 1, 0, 'b'],
    ['replace-before', 0, 0, 0, 'a'],
    ['replace-after', 0, 1, 0, 'b'],
  ] as const)(
    'requires the exact %s publication and event outcome',
    (phase, restartCount, revision, events, slot) => {
      const proof = {
        schemaVersion: 1,
        phase,
        status: 'passed',
        restartCount,
        revision,
        events,
        slot,
        monacoVerified: true,
        stagingVerified: true,
        deterministicShutdown: true,
      };
      expect(validGitStagingMarker(proof, phase)).toBe(true);
      const get = vi.fn(() => true);
      for (const invalid of [
        null,
        [],
        Object.create(proof),
        { ...proof, status: 'failed' },
        { ...proof, schemaVersion: 2 },
        { ...proof, phase: 'unknown' },
        { ...proof, restartCount: 1 - restartCount },
        { ...proof, revision: revision + 1 },
        { ...proof, events: events + 1 },
        { ...proof, slot: slot === 'a' ? 'b' : 'a' },
        { ...proof, monacoVerified: false },
        { ...proof, stagingVerified: false },
        { ...proof, deterministicShutdown: false },
        { ...proof, stderr: 'unexpected' },
        { ...proof, [Symbol('extra')]: true },
        Object.defineProperty({ ...proof }, 'eventData', {
          value: 'unexpected',
        }),
        Object.defineProperty({ ...proof }, 'monacoVerified', { get }),
      ])
        expect(validGitStagingMarker(invalid, phase)).toBe(false);
      expect(get).not.toHaveBeenCalled();
      expect(
        validGitStagingMarker({ ...proof, phase: 'unknown' }, 'unknown'),
      ).toBe(false);
      expect(
        validGitStagingMarker(
          proof,
          phase === 'prepared' ? 'before' : 'prepared',
        ),
      ).toBe(false);
    },
  );
});

describe('packaged Git staging WebView checks', () => {
  const source = readFileSync(
    'spikes/tauri-dev-shell/src-tauri/src/git_staging_smoke.js',
    'utf8',
  );
  function setup() {
    const document = {
      hidden: true,
      querySelector: vi.fn((_q: string): unknown => null),
      querySelectorAll: vi.fn((_q: string): unknown[] => []),
    };
    const window = { addEventListener: vi.fn() };
    const poll = runInNewContext('(' + source + ')', { window, document }) as (
      phase: string,
    ) => number;
    return { window, document, poll };
  }
  it.each([
    'initial',
    'workflow',
    'before',
    'prepared',
    'after',
    'reload',
    'replace-before',
    'replace-after',
    'replaced-old',
    'replaced-new',
  ])(
    'defers %s until visible and fails when a live Git action leaks through',
    (phase) => {
      const { document, poll } = setup();
      expect(poll(phase)).toBe(250);
      expect(poll(phase)).toBe(250);
      expect(document.querySelector).not.toHaveBeenCalled();
      expect(document.querySelectorAll).not.toHaveBeenCalled();
      document.hidden = false;
      expect(poll(phase)).toBe(0);
      document.querySelectorAll.mockImplementation((q) =>
        q === 'button' ? [{ textContent: 'Commit' }] : [],
      );
      expect(poll(phase)).toBe(251);
    },
  );
  it('retains a hidden WebView error as a fixed diagnostic after paint', () => {
    const { window, document, poll } = setup();
    expect(poll('initial')).toBe(250);
    const report = window.addEventListener.mock.calls.find(
      ([type]) => type === 'error',
    )?.[1];
    expect(report).toBeTypeOf('function');
    report({ type: 'error', message: 'private' });
    document.hidden = false;
    expect(poll('initial')).toBe(30);
    expect(document.querySelector).not.toHaveBeenCalled();
  });
  it('requires distinct painted old and new columns for a split preview', () => {
    const { document, poll } = setup();
    document.hidden = false;
    const click = vi.fn();
    let left = 0;
    const editor = {
      querySelector: (q: string) => ({
        getBoundingClientRect: () =>
          q.endsWith('original')
            ? { width: 120, right: 120 }
            : { width: 120, left },
      }),
      querySelectorAll: (q: string) => [
        { textContent: q.includes('original') ? 'One\nTwo' : 'Staged\nTwo' },
      ],
    };
    document.querySelector.mockImplementation((q) => {
      if (q === '.monaco-diff-editor') return editor;
      if (q.includes('git-file-staged-partial.txt'))
        return { getAttribute: () => 'true' };
      if (q.includes('diff-view-toggle-layout')) return { click };
      return null;
    });
    expect(poll('workflow')).toBe(0);
    expect(click).not.toHaveBeenCalled();
    left = 120;
    expect(poll('workflow')).toBe(1);
    expect(click).toHaveBeenCalledOnce();
  });
});
