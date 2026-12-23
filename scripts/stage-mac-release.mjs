import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { mergeMacUpdateMetadata } from './merge-mac-update-metadata.mjs';

const [, , input, output] = process.argv;
const { RELEASE_TAG: tag, GITHUB_REPOSITORY: repo } = process.env;
if (!input || !output || !repo || !tag)
  throw new Error('Missing release paths, repository or tag');

const sources = await Promise.all(
  ['arm64', 'x64'].map((arch) =>
    readFile(join(input, arch, `latest-mac-${arch}.yml`), 'utf8'),
  ),
);
const manifest = mergeMacUpdateMetadata(...sources);
const { version, files } = parse(manifest);
if (tag !== 'v' + version)
  throw new Error('Release tag and manifest version differ');

// The merger validates unique, safe file names and the arm64 naming convention.
await mkdir(output);
const base = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}`;
const links = [];
for (const { url } of files) {
  const arm = url.includes('arm64');
  const directory = join(input, arm ? 'arm64' : 'x64');
  await copyFile(join(directory, url), join(output, url));
  if (url.endsWith('.zip')) {
    const map = url + '.blockmap';
    await copyFile(join(directory, map), join(output, map));
  } else {
    links.push(
      `[Download for ${arm ? 'Apple Silicon' : 'Intel'}](${base}/${url})`,
    );
  }
}
await writeFile(join(output, 'latest-mac.yml'), manifest);
console.log(links.join(' · '));
