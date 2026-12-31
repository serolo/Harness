import { readFile } from 'node:fs/promises';
import { matchesGlob } from 'node:path';
import { parse } from 'yaml';

it('packages Vite output without concurrent TypeScript build artifacts', async () => {
  const { files } = parse(await readFile('electron-builder.yml', 'utf8')) as {
    files: string[];
  };
  const included = (file: string) =>
    files.reduce((keep, pattern) => {
      const exclude = pattern.startsWith('!');
      return matchesGlob(file, exclude ? pattern.slice(1) : pattern)
        ? !exclude
        : keep;
    }, false);
  for (const file of [
    'out/main/index.js',
    'out/preload/index.cjs',
    'out/renderer/index.html',
    'out/renderer/assets/app.js',
  ]) {
    expect(included(file), file).toBe(true);
  }
  for (const file of [
    'out/types/main/main/control/projects.js',
    'out/tsconfig.shared.tsbuildinfo',
    'out/main/index.js.map',
  ]) {
    expect(included(file), file).toBe(false);
  }
});
