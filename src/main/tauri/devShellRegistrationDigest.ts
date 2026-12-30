import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  type BigIntStats,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { AppError } from '../error';
import { NO_LINKS } from './devShellDiffGit';
import { checkedStream } from './devShellProjectFolderCheckout';

const MAX_ENTRIES = 128;
const MAX_BYTES = 1024 * 1024;
const MAX_DEPTH = 12;

function requireFixture(value: unknown): asserts value {
  if (!value)
    throw new AppError(
      'conflict',
      'Project registration fixture is unavailable.',
    );
}

function same(before: BigIntStats, after: BigIntStats) {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.ctimeNs === after.ctimeNs &&
    before.size === after.size
  );
}

// Match the launcher's separately authenticated seal. Never execute Git or
// follow a gitdir, symlink, alias or unbounded directory named by the fixture.
export async function ordinaryRegistrationDigest(
  root: string,
): Promise<string> {
  const digest = createHash('sha256');
  let remaining = MAX_BYTES;
  let entries = MAX_ENTRIES;

  function visit(path: string, depth: number): void {
    requireFixture(depth <= MAX_DEPTH && --entries >= 0);
    const before = lstatSync(path, { bigint: true });
    const directory = before.isDirectory();
    requireFixture(
      before.uid === BigInt(process.getuid?.() ?? -1) &&
        !(before.mode & (depth === 0 ? 0o077n : 0o022n)) &&
        (directory ||
          (before.isFile() &&
            before.nlink === 1n &&
            before.size <= BigInt(remaining))),
    );
    const fd = openSync(
      path,
      constants.O_RDONLY |
        NO_LINKS |
        constants.O_NONBLOCK |
        (directory ? constants.O_DIRECTORY : 0),
    );
    try {
      requireFixture(same(before, fstatSync(fd, { bigint: true })));
      digest.update(
        JSON.stringify([
          path.slice(root.length),
          Number(before.mode),
          String(before.dev),
          String(before.ino),
          String(before.size),
        ]),
      );
      if (directory) {
        const stream = checkedStream(dirname(root), path, fd);
        const names: string[] = [];
        try {
          for (
            let child = stream.readSync();
            child;
            child = stream.readSync()
          ) {
            requireFixture(
              names.length < entries &&
                /^[A-Za-z0-9._-]+$/u.test(child.name) &&
                child.name !== '.' &&
                child.name !== '..',
            );
            names.push(child.name);
          }
        } finally {
          stream.closeSync();
        }
        for (const name of names.sort()) visit(join(path, name), depth + 1);
      } else {
        const size = Number(before.size);
        const data = Buffer.alloc(size + 1);
        requireFixture(readSync(fd, data, 0, data.length, 0) === size);
        digest.update(data.subarray(0, size));
        remaining -= size;
      }
      requireFixture(
        same(before, fstatSync(fd, { bigint: true })) &&
          same(before, lstatSync(path, { bigint: true })),
      );
    } finally {
      closeSync(fd);
    }
  }

  visit(root, 0);
  return digest.digest('hex');
}
