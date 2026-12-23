import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { buildBlockMap } from 'app-builder-lib/out/targets/blockmap/blockmap.js';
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
const blockmap = image + '.blockmap';
const temp = await mkdtemp(join(tmpdir(), 'harness-blockmap-'));
try {
  // Always supply a separate output. Omitting it appends data to the notarized image.
  const generated = join(temp, 'image.blockmap');
  const { size, sha512 } = await buildBlockMap(image, 'gzip', generated);
  const bytes = await readFile(generated);
  if (mode === '--verify') {
    if (size !== dmg.size || sha512 !== dmg.sha512)
      throw new Error('Stale DMG size or SHA-512 for ' + dmg.url);
    // macOS and Linux may produce different gzip headers for identical maps.
    if (!gunzipSync(bytes).equals(gunzipSync(await readFile(blockmap))))
      throw new Error('Stale blockmap for ' + dmg.url);
  } else {
    Object.assign(dmg, { size, sha512 });
    await writeFile(blockmap, bytes);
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
} finally {
  await rm(temp, { recursive: true, force: true });
}
