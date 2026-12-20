import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('uses the same increased build heap for checks and releases', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  const heap = scripts.build.match(/^node --max-old-space-size=(\d+) /);
  expect(Number(heap?.[1])).toBeGreaterThanOrEqual(6144);
  for (const task of ['check', 'release:mac', 'release:win', 'release:linux']) {
    expect(scripts[task].split(' && ')).toContain('npm run build');
  }
});
