import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NativeModules } from './native';
import { sqliteRoundTrip } from './sqlite';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function fixture(row: unknown = { value: 'ready' }): {
  native: NativeModules;
  opened: string[];
  close: ReturnType<typeof vi.fn>;
} {
  const opened: string[] = [];
  const close = vi.fn();
  class Database {
    constructor(path: string) {
      opened.push(path);
    }

    exec(): void {}

    prepare(): { get(): unknown } {
      return { get: () => row };
    }

    close(): void {
      close();
    }
  }
  return {
    native: {
      Database,
      pty: { spawn: vi.fn() },
      versions: { betterSqlite3: '12.11.1', nodePty: '1.1.0' },
    },
    opened,
    close,
  };
}

describe('synthetic SQLite readiness proof', () => {
  it('opens only beneath the canonical temp root and closes once', () => {
    const root = mkdtempSync(join(tmpdir(), 'tauri-sidecar-sqlite-'));
    roots.push(root);
    const { native, opened, close } = fixture();

    expect(sqliteRoundTrip(native, root)).toEqual({
      written: true,
      read: true,
      closed: true,
    });
    expect(opened).toHaveLength(1);
    expect(relative(realpathSync(root), dirname(opened[0]))).toBe('');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes the database when the read fails', () => {
    const root = mkdtempSync(join(tmpdir(), 'tauri-sidecar-sqlite-'));
    roots.push(root);
    const { native, close } = fixture();
    class FailingDatabase {
      exec(): void {}
      prepare(): { get(): never } {
        return {
          get: () => {
            throw new Error('synthetic read failure');
          },
        };
      }
      close(): void {
        close();
      }
    }
    native.Database = FailingDatabase;

    expect(() => sqliteRoundTrip(native, root)).toThrow(
      'synthetic read failure',
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('rejects a missing or non-directory root before opening SQLite', () => {
    const { native, opened } = fixture();
    expect(() =>
      sqliteRoundTrip(native, join(tmpdir(), 'missing-sidecar-root')),
    ).toThrow();
    expect(opened).toEqual([]);
  });
});
