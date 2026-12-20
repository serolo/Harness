import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, it, expect, vi } from 'vitest';
import { validGitWorkbenchMarker } from './tauri-dev-shell-git-workbench-smoke.mjs';
describe('offline workbench native evidence', () => {
  it.each(['workflow', 'restart'])(
    'requires an exact %s marker with all proof fields and no hidden values',
    (phase) => {
      const proof = {
        schemaVersion: 1,
        phase,
        status: 'passed',
        restartCount: phase === 'workflow' ? 0 : 1,
        workbenchVerified: true,
        monacoVerified: true,
        staleDenied: true,
        deterministicShutdown: true,
      };
      expect(validGitWorkbenchMarker(proof, phase)).toBe(true);
      const get = vi.fn(() => true);
      for (const invalid of [
        null,
        [],
        { ...proof, phase: 'unsupported' },
        { ...proof, status: 'failed' },
        { ...proof, restartCount: 1 - proof.restartCount },
        { ...proof, workbenchVerified: false },
        { ...proof, monacoVerified: false },
        { ...proof, staleDenied: false },
        { ...proof, deterministicShutdown: false },
        { ...proof, stderr: 'unexpected' },
        { ...proof, [Symbol('extra')]: 1 },
        Object.create(proof),
        Object.defineProperty({ ...proof }, 'content', { value: 'unexpected' }),
        Object.defineProperty({ ...proof }, 'monacoVerified', { get }),
      ])
        expect(validGitWorkbenchMarker(invalid, phase)).toBe(false);
      expect(get).not.toHaveBeenCalled();
      expect(
        validGitWorkbenchMarker({ ...proof, phase: 'other' }, 'other'),
      ).toBe(false);
      expect(
        validGitWorkbenchMarker(
          proof,
          phase === 'restart' ? 'workflow' : 'restart',
        ),
      ).toBe(false);
    },
  );
});

describe('packaged workbench driver visibility', () => {
  const source = readFileSync(
    'spikes/tauri-dev-shell/src-tauri/src/git_workbench_smoke.js',
    'utf8',
  );
  function setup() {
    const document = {
      hidden: true,
      querySelector: vi.fn(() => null),
      querySelectorAll: vi.fn(() => []),
    };
    const window = {
      addEventListener: vi.fn(),
      __workbenchProof: undefined as { index?: number } | undefined,
    };
    const poll = runInNewContext('(' + source + ')', { window, document }) as (
      phase: string,
    ) => number;
    return { window, document, poll };
  }
  it.each(['initial', 'workflow'])(
    'defers %s until the WebView can paint',
    (phase) => {
      const { window, document, poll } = setup();
      expect(poll(phase)).toBe(250);
      expect(poll(phase)).toBe(250);
      expect(window.__workbenchProof?.index ?? 0).toBe(0);
      expect(document.querySelector).not.toHaveBeenCalled();
      expect(document.querySelectorAll).not.toHaveBeenCalled();
      document.hidden = false;
      expect(poll(phase)).toBe(0);
      expect(document.querySelector).toHaveBeenCalled();
    },
  );
  it('retains errors recorded while the WebView is occluded after becoming visible', () => {
    const { window, document, poll } = setup();
    expect(poll('initial')).toBe(250);
    const listener = window.addEventListener.mock.calls.find(
      ([type]) => type === 'error',
    )?.[1];
    expect(listener).toBeTypeOf('function');
    listener({ type: 'error' });
    document.hidden = false;
    expect(poll('initial')).toBe(30);
    expect(poll('workflow')).toBe(30);
    expect(document.querySelector).not.toHaveBeenCalled();
  });
});
