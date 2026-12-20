import { describe, it, expect } from 'vitest';
import { parseRustEvidence } from './rust-evidence.mjs';

// Values from the independently rerun Tauri 33 gate. Never invoke native tools here.
const evidence = {
  version: 'rust-anything 6.1.0',
  node: 'v22.12.0',
  icu: '76.1',
  locale: 'en-US',
  rust: 'rustc 1.100.0 (0ef1bc386 2026-11-09)',
  git: 'git version 2.50.1 (Apple Git-155)',
  fingerprint: 'fb4ef27b347c2da2',
  inputs: '53e66ba11e19f2df2b5d8c14b92357ac6ebb85073e4d2ace62471ba117cf49b9',
  recording: 'ac4af476fbca7ddfdb756b68589a2fd97879823de1c8f1ca2c012a090fcb271f',
  cli: '3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46',
  metadataDigest:
    '7538bf984048e0b7757396d33012df4a13a81551aaaaddf11f21987090193f99',
  referenceDigest:
    '73ec26a0f4c08e59cd4aa3630733b9073ab2425ec156b72b072668aa2223b116',
  independentDigest:
    'ad860b2ec426abfc5645c1b42872ea4966fff8eb9eaba5bedb7f3ec078e3a62a',
  lock: 'f72b4afc4a4a23a55f93641df26b86035c72bd23db37f4c7d4842a66898f7cd8',
  port: '728ad67994bfc9fa81c1cf6f898671f77cf362ce5f168a7f914acf482fa8ca20',
  expanded: '6cd9c5d3017157c345321b4d4bd0111a4c87cff294d4fa89b3960db9b169afad',
  matched: 44,
  heldOut: {
    seed: 33,
    fresh: 100,
    perturbed: 50,
    failed: 0,
    accepted: 0,
    ill_typed: 0,
  },
  additional: 8,
  independent: 6,
  invalidInputs: 10,
  malformedRefused: 7,
  gitCases: 58,
  differences: 0,
  negativeDetected: { emptyAll: 2, partialSource: 2, renameExpansion: 1 },
};
const success = {
  status: 0,
  signal: null,
  stdout: JSON.stringify(evidence) + '\n',
  stderr: '',
};
describe('Rust Anything supplemental evidence', () => {
  it('projects only the bounded Git decision proof', () => {
    expect(parseRustEvidence(success)).toStrictEqual({
      status: 'passed',
      fingerprint: 'fb4ef27b347c2da2',
      matched: 44,
      gitCases: 58,
    });
  });
  it('refuses process failure, multiple reports, syntax errors or private diagnostics', () => {
    const secret = 'private-gate-canary';
    for (const invalid of [
      { status: null },
      { status: 1 },
      { signal: 'SIGTERM' },
      { error: new Error(secret) },
      { stdout: success.stdout.repeat(2) },
      { stdout: secret },
      { stderr: secret },
      { stdout: success.stdout + secret.repeat(5000) },
    ]) {
      const attempt = () => parseRustEvidence({ ...success, ...invalid });
      expect(attempt).toThrow();
      expect(attempt).not.toThrow(/private-gate-canary/);
    }
  });
  it('requires all controls, exact counts and source pins even if the CLI exited zero', () => {
    const badPins = Object.keys(evidence)
      .filter((key) => String(Reflect.get(evidence, key)).length === 64)
      .map((key) => ({ [key]: 'd'.repeat(64) }));
    for (const patch of [
      ...badPins,
      { version: 'rust-anything 0.1.0' },
      { fingerprint: '1'.repeat(16) },
      { matched: 43 },
      { gitCases: 57 },
      { additional: 9 },
      { independent: 5 },
      { invalidInputs: 9 },
      { malformedRefused: 6 },
      { differences: 1 },
      { unknown: true },
      ...Object.keys(evidence.negativeDetected).map((key) => ({
        negativeDetected: { ...evidence.negativeDetected, [key]: 0 },
      })),
      ...Object.keys(evidence.heldOut).map((key) => ({
        heldOut: { ...evidence.heldOut, [key]: 1 },
      })),
      { heldOut: { ...evidence.heldOut, perturbed: undefined } },
    ])
      expect(() =>
        parseRustEvidence({
          ...success,
          stdout: JSON.stringify({ ...evidence, ...patch }),
        }),
      ).toThrow();
  });
});
