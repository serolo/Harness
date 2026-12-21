// Check the live implementation before reconstructing T54 bytes in memory.
// The historical verifier consumes data only. Historical replay runners still
// execute the current implementation and their pinned decision helpers.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyProvenance as verify54 } from './tauri-dev-shell-ordinary-fork-first-established-provenance.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest =
  'spikes/tauri-dev-shell/ordinary-fork-first-pair-rs/provenance.json';
const previous =
  'spikes/tauri-dev-shell/ordinary-fork-first-established-rs/provenance.json';
const pin = '994fff7b1fb9a9764419cdacedd8294eb20aa3dd56f7c92d64533acfa64a49b6';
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
    /^[0-9a-f]{64}$/u.test(pin) &&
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
  // Reconstruct separately audited inputs outside the previous manifest
  // without admitting them to the historical verifier.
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
      'eaaa2e0eeb84b3bd8a40f41871ccfdb4578b30b931839b0ca4a841076d147e84',
  );
  const old = JSON.parse(checked.get(join(root, previous))).live;
  requireExact(
    Object.keys(old).length === 185 &&
      Object.keys(reverse).every((path) => Object.hasOwn(old, path)) &&
      Object.keys(preimages).every((path) => !Object.hasOwn(old, path)),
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
  // The predecessor consumes exactly its own graph plus its verifier and
  // manifest. A missing witness cannot fall through to the filesystem.
  const allowed = new Set([
    ...Object.keys(old).map((path) => join(root, path)),
    join(root, previous),
    join(
      root,
      'scripts/tauri-dev-shell-ordinary-fork-first-established-provenance.mjs',
    ),
  ]);
  const prior = verify54((name) => {
    requireExact(allowed.has(name) && checked.has(name));
    return checked.get(name);
  });
  requireExact(prior.size === 8);
  return prior;
}
