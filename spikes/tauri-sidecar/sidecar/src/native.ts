import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

interface DatabaseHandle {
  exec(sql: string): void;
  prepare(sql: string): { get(...values: unknown[]): unknown };
  close(): void;
}

interface DatabaseConstructor {
  new (path: string): DatabaseHandle;
}

interface PtyModule {
  spawn(
    file: string,
    args: string[],
    options: {
      name: string;
      cwd: string;
      env: Record<string, string>;
      cols: number;
      rows: number;
    },
  ): PtyProcess;
}

export interface PtyProcess {
  readonly pid: number;
  onData(listener: (data: string) => void): { dispose(): void };
  onExit(listener: (event: { exitCode: number; signal?: number }) => void): {
    dispose(): void;
  };
  write(data: string): void;
  resize(cols: number, rows: number): void;
  pause(): void;
  resume(): void;
  kill(signal?: string): void;
}

export interface NativeModules {
  Database: DatabaseConstructor;
  pty: PtyModule;
  versions: { betterSqlite3: string; nodePty: string };
}

export function loadNativeModules(): NativeModules {
  try {
    const Database = require('better-sqlite3') as DatabaseConstructor;
    const pty = require('node-pty') as PtyModule;
    if (typeof Database !== 'function' || typeof pty.spawn !== 'function') {
      throw new Error('invalid native export');
    }
    const betterSqlite3 = require('better-sqlite3/package.json') as {
      version?: unknown;
    };
    const nodePty = require('node-pty/package.json') as { version?: unknown };
    if (betterSqlite3.version !== '12.11.1' || nodePty.version !== '1.1.0') {
      throw new Error('native module version mismatch');
    }
    return {
      Database,
      pty,
      versions: {
        betterSqlite3: betterSqlite3.version,
        nodePty: nodePty.version,
      },
    };
  } catch {
    throw new Error('native module readiness failed');
  }
}
