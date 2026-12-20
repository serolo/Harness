// The T49 proof binds whole integration files. Prove their original identity
// with reviewed reverse line edits in memory, AND require the exact new live
// source set. No historical source is ever imported or run.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest =
  'spikes/tauri-dev-shell/ordinary-concurrency-rs/provenance.json';
const pin = 'f4c74c86a3a5a1598630323413ec105fca88530343b5b741cbbcbb966c1c8b15';
const runner = 'scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function requireExact(ok) {
  if (!ok) throw new Error('Offline replay provenance mismatch');
}

export function verifyProvenance(read = readFileSync) {
  const bytes = read(join(root, manifest));
  const verifier = read(fileURLToPath(import.meta.url)).toString('utf8');
  // A single root digest covers the manifest and this verifier. Exclude only
  // the digest literal itself so the measurement is non-recursive.
  requireExact(
    verifier.split(pin).length === 2 &&
      hash(
        Buffer.concat([Buffer.from(verifier.replace(pin, '<digest>')), bytes]),
      ) === pin,
  );
  const { live, reverse } = JSON.parse(bytes);
  const historical = new Map();
  for (const [path, digest] of Object.entries(live)) {
    const current = read(join(root, path));
    requireExact(hash(current) === digest);
    if (!Object.hasOwn(reverse, path)) continue;
    const { original, edits } = reverse[path];
    const lines = current.toString('utf8').split('\n');
    let boundary = lines.length;
    for (const [start, count, insert] of edits) {
      requireExact(start >= 0 && count >= 0 && start + count <= boundary);
      lines.splice(start, count, ...insert);
      boundary = start;
    }
    const prior = hash(lines.join('\n'));
    requireExact(prior === original);
    historical.set(path, prior);
  }
  requireExact(
    historical.size === 8 &&
      historical.get(runner) ===
        'bb96910a115f7c058f745a58c7d5bd6be9ea9780dce62dffc00ca0e93fa8c8cb',
  );
  return historical;
}
