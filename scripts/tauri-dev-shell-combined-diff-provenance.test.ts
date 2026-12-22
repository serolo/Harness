// The T56 successor must prove both what runs today and exactly what T55
// measured. Historical source is data only, including in these checks.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyProvenance } from './tauri-dev-shell-combined-diff-provenance.mjs';

const shell = 'spikes/tauri-dev-shell/';
const native = shell + 'src-tauri/src/';
const stem = 'scripts/tauri-dev-shell-';
const current = shell + 'combined-diff-provenance.json';
const verifier = stem + 'combined-diff-provenance.mjs';
const previous = shell + 'ordinary-fork-first-pair-rs/provenance.json';
const priorVerifier = stem + 'ordinary-fork-first-pair-provenance.mjs';
const oldest = shell + 'ordinary-concurrency-rs/provenance.json';
const hash = (bytes: Buffer | string) =>
  createHash('sha256').update(bytes).digest('hex');
interface Reversal {
  original: string;
  edits: [number, number, string[]][];
}
interface Manifest {
  live: Record<string, string>;
  reverse: Record<string, Reversal>;
  preimages: Record<string, Reversal>;
}
const read = (path: string): Manifest => JSON.parse(readFileSync(path, 'utf8'));

// Files changed from 245bd19 which were outside T55's live input set.
const external = {
  [stem + 'project-folder-smoke.mjs']:
    'f20b05499c91eb9242deeb72e6fffaa274d64157ea37dbb9406557756f5c1b70',
  [stem + 'project-folder-smoke.test.ts']:
    'ba28e647623ff57198e65e7a916cb7c141e2c19aba83f5bf2b5ac1e22dd6d4aa',
  [stem + 'workspace-review.mjs']:
    '6e3db92be5b1f219582848bc434b4b90c950705a6180be83759867f54da2f789',
  'scripts/tauri-route-inventory.mjs':
    '8b6d59fc6000a39f2c42162bf0eb0a81d8dd3afb13f65e703ceaabff113a4a23',
  'scripts/tauri-route-inventory.test.ts':
    'd68f3a71687d47527e7a28474cff504b9d208bf7fe0480853c88e27854796eeb',
  [native + 'lib.rs']:
    '31aa86f3c0fcb5226b304384a5407eba39c496b9eb64fa9dbb934981e6626264',
  [native + 'project_registration.rs']:
    '97183297e2c42963122be32069c3aa486492b0bedbdf21443a2209a724d4ba8d',
  [native + 'registration_seal.rs']:
    '5646b1ed5e4179a2a8eaa18c07119015797a06b24fc9356122f9702a4d1d440b',
  [native + 'workspace_review.rs']:
    'b5f91ba45e5bc904069449b15e45059082e1ac4842978f5e1e0466b5c6d5f8de',
  'src/main/tauri/devShellWorkspace.ts':
    '67f97b298a538d3b3c72978e8079a513db6c98c9c17192196d8e81a519e225b0',
  'src/main/tauri/devShellWorkspaceReview.ts':
    '5b8c1a86963990154067c28962f0d066cd66e7fac91c6260cea75b925aeb0b99',
  'src/renderer/features/diff/DisposableWorkspaceReview.tsx':
    'ff66b4af3fa53a618208bdd78487c822cb2b34328eb64671d1870903a17290dd',
};
const witnesses = [
  previous,
  priorVerifier,
  oldest,
  ...Object.keys(external),
  'src/main/ipc/register.combinedDiff.test.ts',
  'src/test/tauriCombinedDiff.ts',
  'src/main/tauri/devShellCombinedDiff.ts',
  'src/main/tauri/devShellCombinedDiff.test.ts',
  'src/main/tauri/devShellDiffProjection.ts',
  'src/main/tauri/devShellRetainedWorktrees.ts',
  native + 'verified_repository.rs',
  'src/renderer/features/diff/useCombinedDiff.ts',
  'src/renderer/features/diff/CombinedDiffReview.tsx',
  'src/renderer/features/diff/CombinedDiffReview.test.tsx',
  shell + 'src/combinedDiff.ts',
  shell + 'src/transport.combinedDiff.test.ts',
  native + 'combined_diff.rs',
  native + 'combined_diff_tests.rs',
  stem + 'combined-diff.mjs',
  stem + 'combined-diff.test.ts',
  stem + 'combined-diff-smoke.mjs',
  stem + 'combined-diff-smoke.test.ts',
  stem + 'combined-diff-provenance.test.ts',
  'scripts/tauri-workflow/combined-diff.js',
  'scripts/tauri-workflow/combined-diff.rs',
  'scripts/tauri-workflow/tauri.mjs',
  stem + 'stage.mjs',
  shell + 'src-tauri/capabilities/main.json',
  'scripts/tauri-workflow/rust-evidence.mjs',
];

describe('combined review successor proof', () => {
  it('restores exactly the 235 T55 inputs and every additional modified preimage', () => {
    expect(hash(readFileSync(previous))).toBe(
      '2db225ada15c77d35d79b041ca957f62ca3f0bde61c7343b9e5eede25c1dd464',
    );
    expect(hash(readFileSync(priorVerifier))).toBe(
      'b6c88f6d63e131103639c09c8d3710d41edacb8b05a8dfc789e12adedaace058',
    );
    const old = read(previous).live;
    const { live, reverse, preimages } = read(current);
    expect(Object.keys(old)).toHaveLength(235);
    expect(Object.keys(live)).toEqual(
      expect.arrayContaining([...Object.keys(old), ...witnesses]),
    );
    const changed = Object.keys(old).filter((p) => live[p] !== old[p]);
    expect(Object.keys(reverse).sort()).toEqual(changed.sort());
    expect(Object.keys(preimages).sort()).toEqual(Object.keys(external).sort());
    for (const [path, digest] of Object.entries({ ...old, ...external })) {
      const bytes = readFileSync(path);
      expect(hash(bytes), path).toBe(live[path]);
      const delta = reverse[path] ?? preimages[path];
      if (!delta) continue;
      expect(live[path], path).not.toBe(digest);
      expect(delta.original, path).toBe(digest);
      // Rebuild forward from immutable input slices instead of splicing
      // backwards as the runtime verifier does.
      let start = 0;
      const lines = bytes.toString().split('\n');
      const output: string[] = [];
      for (const [from, count, insert] of delta.edits.slice().reverse()) {
        expect(from, path).toBeGreaterThanOrEqual(start);
        expect(count, path).toBeGreaterThanOrEqual(0);
        expect(from + count, path).toBeLessThanOrEqual(lines.length);
        output.push(...lines.slice(start, from), ...insert);
        start = from + count;
      }
      expect(hash(output.concat(lines.slice(start)).join('\n')), path).toBe(
        digest,
      );
    }
  });

  it('reads only the authenticated input set, once each, and returns all eight predecessor pins', () => {
    const remaining = new Set([
      verifier,
      current,
      ...Object.keys(read(current).live),
    ]);
    const pins = verifyProvenance((name: string) => {
      const path = relative(process.cwd(), name);
      expect(remaining.delete(path), path).toBe(true);
      return readFileSync(name);
    });
    expect([...remaining]).toEqual([]);
    expect(hash(readFileSync(oldest))).toBe(
      'ea9d698850448cd348e9422c3b4bb74b3251e90b1c62e12021808184e43fc7e4',
    );
    const originals = Object.entries(read(oldest).reverse).map(([path, v]) => [
      path,
      v.original,
    ]);
    expect(originals).toHaveLength(8);
    expect(Object.fromEntries(pins)).toEqual(Object.fromEntries(originals));
  });

  it.each([
    current,
    verifier,
    ...witnesses,
    shell + 'src/transport.ts',
    native + 'supervisor.rs',
    stem + 'ordinary-fork-first-pair-parity.mjs',
  ])('rejects independent corruption of %s', (path) => {
    let changed = 0;
    expect(() =>
      verifyProvenance((name: string) => {
        const data = readFileSync(name);
        if (relative(process.cwd(), name) === path) {
          changed++;
          // One trailing space preserves parseability, even in JSON.
          return Buffer.concat([data, Buffer.from(' ')]);
        }
        return data;
      }),
    ).toThrow(/provenance mismatch/);
    expect(changed).toBe(1);
  });
});
