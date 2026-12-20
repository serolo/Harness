// Check the live implementation before reconstructing T53 bytes in memory.
// The historical verifier consumes data only. Historical replay runners still
// execute the current implementation and their pinned decision helpers.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyProvenance as verify53 } from './tauri-dev-shell-ordinary-fork-first-provenance.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest =
  'spikes/tauri-dev-shell/ordinary-fork-first-established-rs/provenance.json';
const previous =
  'spikes/tauri-dev-shell/ordinary-fork-first-rs/provenance.json';
const pin = 'dab665a951fa77209e0b3a49a59190b91b9078e3f734726a6310ff31c39bc7b7';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function requireExact(ok) {
  if (!ok) throw new Error('Offline replay provenance mismatch');
}
function reconstruct(bytes, { original, edits }) {
  const lines = bytes.toString('utf8').split('\n');
  let boundary = lines.length + 1;
  requireExact(edits.length > 0);
  for (const [start, count, insert] of edits) {
    requireExact(
      Number.isSafeInteger(start) &&
        Number.isSafeInteger(count) &&
        start >= 0 &&
        count >= 0 &&
        start + count < boundary &&
        Array.isArray(insert) &&
        insert.every((line) => typeof line === 'string'),
    );
    lines.splice(start, count, ...insert);
    boundary = start;
  }
  const restored = Buffer.from(lines.join('\n'));
  requireExact(hash(restored) === original);
  return restored;
}
export function verifyProvenance(read = readFileSync) {
  const bytes = read(join(root, manifest));
  const verifier = read(fileURLToPath(import.meta.url)).toString('utf8');
  requireExact(
    verifier.split(pin).length === 2 &&
      hash(
        Buffer.concat([Buffer.from(verifier.replace(pin, '<digest>')), bytes]),
      ) === pin,
  );
  const { live, reverse, preimages } = JSON.parse(bytes);
  const checked = new Map();
  for (const [path, digest] of Object.entries(live)) {
    const name = join(root, path);
    const data = read(name);
    requireExact(hash(data) === digest);
    checked.set(name, data);
  }
  // Keep the smoke and integration preimages outside T53's historical
  // graph. They are audited data and cannot shadow prior dependencies.
  for (const [path, entry] of Object.entries(preimages)) {
    const name = join(root, path);
    requireExact(
      checked.has(name) &&
        !Object.hasOwn(reverse, path) &&
        entry.original !== live[path],
    );
    reconstruct(checked.get(name), entry);
  }
  requireExact(
    hash(checked.get(join(root, previous))) ===
      'cc10299d31a1b828f7d750e7e91d0ba8d137a8585aa3230c9fb50d31acc0682d',
  );
  const old = JSON.parse(checked.get(join(root, previous))).live;
  requireExact(
    Object.keys(old).length === 152 &&
      Object.keys(reverse).every((path) => Object.hasOwn(old, path)),
  );
  for (const [path, digest] of Object.entries(old)) {
    const name = join(root, path);
    requireExact(checked.has(name));
    if (Object.hasOwn(reverse, path)) {
      requireExact(reverse[path].original === digest && digest !== live[path]);
      checked.set(name, reconstruct(checked.get(name), reverse[path]));
    }
    requireExact(hash(checked.get(name)) === digest);
  }
  // Never fall through to an ambient directory on a missing dependency.
  const prior = verify53((name) => {
    requireExact(checked.has(name));
    return checked.get(name);
  });
  requireExact(prior.size === 8);
  return prior;
}
