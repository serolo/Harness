import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { stringify } from 'yaml';
import { validatedMetadata } from './merge-mac-update-metadata.mjs';

const [, , manifest, arch, mode] = process.argv;
if (
  !manifest ||
  !['arm64', 'x64'].includes(arch) ||
  (mode && mode !== '--verify')
) {
  throw new Error(
    'Usage: refresh-mac-dmg.mjs <manifest> <arm64|x64> [--verify]',
  );
}
const { version, files, zip, releaseDate } = validatedMetadata(
  await readFile(manifest, 'utf8'),
  arch,
);
const dmg = files.find((file) => file.url.endsWith('.dmg'));
const image = join(dirname(manifest), dmg.url);
const stream = createReadStream(image);
const hash = createHash('sha512');
for await (const chunk of stream) hash.update(chunk);
const size = stream.bytesRead;
const sha512 = hash.digest('base64');
if (mode === '--verify') {
  if (size !== dmg.size || sha512 !== dmg.sha512)
    throw new Error('Stale DMG size or SHA-512 for ' + dmg.url);
} else {
  Object.assign(dmg, { size, sha512 });
  await writeFile(
    manifest,
    stringify({
      version,
      files,
      path: zip.url,
      sha512: zip.sha512,
      releaseDate,
    }),
  );
}
