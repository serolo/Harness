import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, it, expect, vi } from 'vitest';
import { validDiffMarker } from './tauri-dev-shell-diff-smoke.mjs';
describe('offline diff native evidence', () => {
  it.each(['workflow', 'restart'])(
    'requires an exact %s marker with all proof fields and no hidden values',
    (phase) => {
      const proof = {
        schemaVersion: 1,
        phase,
        status: 'passed',
        restartCount: phase === 'workflow' ? 0 : 1,
        monacoVerified: true,
        staleDenied: true,
        deterministicShutdown: true,
      };
      expect(validDiffMarker(proof, phase)).toBe(true);
      const get = vi.fn(() => true);
      for (const invalid of [
        null,
        [],
        { ...proof, phase: 'unsupported' },
        { ...proof, status: 'failed' },
        { ...proof, restartCount: 1 - proof.restartCount },
        { ...proof, monacoVerified: false },
        { ...proof, staleDenied: false },
        { ...proof, deterministicShutdown: false },
        { ...proof, stderr: 'unexpected' },
        { ...proof, [Symbol('extra')]: 1 },
        Object.create(proof),
        Object.defineProperty({ ...proof }, 'content', { value: 'unexpected' }),
        Object.defineProperty({ ...proof }, 'monacoVerified', { get }),
      ])
        expect(validDiffMarker(invalid, phase)).toBe(false);
      expect(get).not.toHaveBeenCalled();
      expect(validDiffMarker({ ...proof, phase: 'other' }, 'other')).toBe(
        false,
      );
      expect(
        validDiffMarker(proof, phase === 'restart' ? 'workflow' : 'restart'),
      ).toBe(false);
    },
  );
});

describe('packaged diff driver visibility and Monaco evidence', () => {
  const source = readFileSync(
    'spikes/tauri-dev-shell/src-tauri/src/diff_smoke.js',
    'utf8',
  );
  function setup() {
    const workspace = { textContent: 'Development', click: vi.fn() };
    const story = { click: vi.fn() };
    const original = { width: 450, right: 450, textContent: 'Before' };
    const modified = { width: 450, left: 0, textContent: 'After' };
    const editor = {
      getBoundingClientRect: () => ({ width: 900 }),
      querySelector: (selector: string) => {
        if (selector === '.editor.original')
          return { getBoundingClientRect: () => original };
        if (selector === '.editor.modified')
          return { getBoundingClientRect: () => modified };
        return null;
      },
      querySelectorAll: (selector: string) => {
        if (selector === '.editor.original .view-lines') return [original];
        if (selector === '.editor.modified .view-lines') return [modified];
        return [];
      },
    };
    const elements = new Map<string, unknown>([
      ['.monaco-diff-editor', editor],
      ['select[aria-label="Review target"]', { value: 'main' }],
      [
        'select[aria-label="Review commit"]',
        {
          value: '',
          options: ['a', 'b', 'c'].map((c) => ({ value: c.repeat(40) })),
        },
      ],
      ['[data-testid="diff-file-committed file.txt"]', {}],
      ['[data-testid="diff-file-story.txt"]', story],
    ]);
    const document = {
      hidden: false,
      querySelector: vi.fn(
        (selector: string) => elements.get(selector) ?? null,
      ),
      querySelectorAll: vi.fn((selector: string) =>
        selector === '[data-testid="workspace-item"] button' ? [workspace] : [],
      ),
    };
    const window = { addEventListener: vi.fn() };
    const poll = runInNewContext('(' + source + ')', { window, document }) as (
      phase: string,
    ) => number;
    function openStory(phase = 'initial') {
      expect(poll(phase)).toBe(1);
      expect(poll(phase)).toBe(2);
      expect(poll(phase)).toBe(202);
      expect(story.click).toHaveBeenCalledTimes(1);
    }
    return {
      document,
      window,
      workspace,
      story,
      original,
      modified,
      poll,
      openStory,
    };
  }

  it('waits without querying or clicking a hidden workspace', () => {
    const { document, workspace, poll, openStory } = setup();
    document.hidden = true;
    expect(poll('initial')).toBe(250);
    expect(poll('initial')).toBe(250);
    expect(document.querySelector).not.toHaveBeenCalled();
    expect(document.querySelectorAll).not.toHaveBeenCalled();
    expect(workspace.click).not.toHaveBeenCalled();
    document.hidden = false;
    openStory();
    expect(workspace.click).toHaveBeenCalledTimes(1);
  });

  it.each(['initial', 'reload'])(
    'suspends %s mid-preview even with matching lines and resumes without clicking again',
    (phase) => {
      const { document, story, modified, poll, openStory } = setup();
      openStory(phase);
      document.hidden = true;
      expect(poll(phase)).toBe(250);
      modified.left = 450;
      expect(poll(phase)).toBe(250);
      document.hidden = false;
      expect(poll(phase)).toBe(255);
      expect(story.click).toHaveBeenCalledTimes(1);
    },
  );

  it('reports the first error recorded while hidden before returning a visibility code', () => {
    const { document, window, poll } = setup();
    document.hidden = true;
    expect(poll('initial')).toBe(250);
    const listener = window.addEventListener.mock.calls.find(
      ([type]) => type === 'error',
    )?.[1];
    expect(listener).toBeTypeOf('function');
    listener({ type: 'error' });
    expect(poll('initial')).toBe(30);
    document.hidden = false;
    expect(poll('workflow')).toBe(30);
    expect(document.querySelector).not.toHaveBeenCalled();
  });

  it('keeps 202 for overlapping panes at width 900 and requires both rendered lines on the correct sides', () => {
    const { original, modified, poll, openStory } = setup();
    openStory();
    expect(poll('initial')).toBe(202);
    modified.left = 450;
    original.width = 50;
    expect(poll('initial')).toBe(202);
    original.width = 450;
    modified.width = 50;
    expect(poll('initial')).toBe(202);
    modified.width = 450;
    original.textContent = '';
    expect(poll('initial')).toBe(236);
    original.textContent = 'After';
    expect(poll('initial')).toBe(238);
    original.textContent = 'Before';
    modified.textContent = '';
    expect(poll('initial')).toBe(237);
    modified.textContent = 'Before';
    expect(poll('initial')).toBe(238);
    modified.textContent = 'After';
    expect(poll('initial')).toBe(255);
  });

  it('requires a fresh document to prove reload after initial success', () => {
    const { modified, poll, openStory } = setup();
    openStory();
    modified.left = 450;
    expect(poll('initial')).toBe(255);
    expect(poll('reload')).toBe(0);
    const fresh = setup();
    fresh.openStory('reload');
    fresh.modified.left = 450;
    expect(fresh.poll('reload')).toBe(255);
  });
});
