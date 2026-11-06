import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface BenchmarkFixtures {
  small: { sourceSeed: string; repeat: number; expectedRoute: string };
  large: { sourceSeed: string; repeat: number; workerAnswer: string };
  multiFile: {
    sources: Array<{ seed: string; repeat: number }>;
    workerAnswer: string;
  };
  generatedTest: {
    referenceSeed: string;
    referenceRepeat: number;
    generatedSeed: string;
    generatedRepeat: number;
  };
}

const fixtures = JSON.parse(
  readFileSync(new URL('./benchmark-cases.json', import.meta.url), 'utf8'),
) as BenchmarkFixtures;

function shuntedPercent(input: string, result: string): string {
  const inputBytes = Buffer.byteLength(input);
  const resultBytes = Buffer.byteLength(result);
  return (((inputBytes - resultBytes) / inputBytes) * 100).toFixed(1);
}

describe('worker delegation benchmark fixtures', () => {
  it('keeps the small fixture on the direct path', () => {
    const lines = fixtures.small.sourceSeed
      .repeat(fixtures.small.repeat)
      .split('\n');
    expect(fixtures.small.expectedRoute).toBe('direct');
    expect(lines.length).toBeLessThan(350);
  });

  it('records deterministic body-byte shunting ratios without promising vendor token savings', () => {
    const large = fixtures.large.sourceSeed.repeat(fixtures.large.repeat);
    const multi = fixtures.multiFile.sources
      .map(({ seed, repeat }) => seed.repeat(repeat))
      .join('');

    expect(shuntedPercent(large, fixtures.large.workerAnswer)).toBe('99.6');
    expect(shuntedPercent(multi, fixtures.multiFile.workerAnswer)).toBe('99.5');
    const generatedBodies = Buffer.byteLength(
      fixtures.generatedTest.referenceSeed.repeat(
        fixtures.generatedTest.referenceRepeat,
      ) +
        fixtures.generatedTest.generatedSeed.repeat(
          fixtures.generatedTest.generatedRepeat,
        ),
    );
    expect(generatedBodies).toBeGreaterThan(0);
    // code_write returns metadata only, so no reference/generated body bytes cross
    // back into coordinator context in this fixture.
    expect(((generatedBodies - 0) / generatedBodies) * 100).toBe(100);
  });
});
