import {
  chmod,
  mkdtemp,
  mkdir,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

interface SmokeResult {
  schemaVersion: 1;
  command: true;
  typedError: true;
  streamError: true;
  broadcast: true;
  stream: true;
  cancellation: true;
  hardening: true;
  streamBytes: number;
  streamChecksum: number;
}

interface SmokeOptions {
  appPath: string;
  timeoutMs: number;
}

interface SmokeModule {
  SpikeSmokeError: new (
    stage: string,
    errorClass: string,
    options?: ErrorOptions,
  ) => Error & { stage: string; errorClass: string };
  parseArgs(argv: string[]): SmokeOptions;
  assertSmokeResult(value: unknown): SmokeResult;
  resolveBundleExecutable(appPath: string): Promise<string>;
  runSmoke(options: SmokeOptions): Promise<SmokeResult>;
}

const smokeModuleUrl = pathToFileURL(
  join(process.cwd(), 'scripts', 'tauri-spike-smoke.mjs'),
).href;
const smoke = (await import(smokeModuleUrl)) as SmokeModule;
const ownedTempRoots: string[] = [];

const VALID_RESULT: SmokeResult = {
  schemaVersion: 1,
  command: true,
  typedError: true,
  streamError: true,
  broadcast: true,
  stream: true,
  cancellation: true,
  hardening: true,
  streamBytes: 4 * 1024 * 1024,
  streamChecksum: 123456,
};

async function createFakeApp(source: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'tauri-spike-smoke-test-'));
  ownedTempRoots.push(root);
  const appPath = join(root, 'Harness Spike.app');
  const macosPath = join(appPath, 'Contents', 'MacOS');
  await mkdir(macosPath, { recursive: true });
  await writeFile(
    join(appPath, 'Contents', 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Harness Spike</string>
</dict></plist>`,
  );
  const executablePath = join(macosPath, 'Harness Spike');
  await writeFile(executablePath, source);
  await chmod(executablePath, 0o755);
  return appPath;
}

async function smokeTempRoots(): Promise<string[]> {
  return (await readdir(tmpdir()))
    .filter((entry) => entry.startsWith('harness-tauri-spike-'))
    .sort();
}

async function expectNoNewSmokeTempRoots(before: string[]): Promise<void> {
  const existing = new Set(before);
  const createdAndLeaked = (await smokeTempRoots()).filter(
    (entry) => !existing.has(entry),
  );
  expect(createdAndLeaked).toEqual([]);
}

afterEach(async () => {
  await Promise.all(
    ownedTempRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe('Tauri spike smoke arguments and result schema', () => {
  it('accepts only an absolute app path and a bounded integer timeout', () => {
    expect(
      smoke.parseArgs([
        '--app',
        '/tmp/Harness Spike.app',
        '--timeout-ms',
        '1000',
      ]),
    ).toEqual({ appPath: '/tmp/Harness Spike.app', timeoutMs: 1000 });

    for (const argv of [
      [],
      ['--app', 'relative.app'],
      ['--app', '/tmp/not-an-app'],
      ['--app', '/tmp/Harness.app', '--timeout-ms', '999'],
      ['--app', '/tmp/Harness.app', '--timeout-ms', '300001'],
      ['--app', '/tmp/Harness.app', '--timeout-ms', 'NaN'],
      ['--app', '/tmp/Harness.app', '--unknown', 'value'],
    ]) {
      expect(() => smoke.parseArgs(argv)).toThrow(smoke.SpikeSmokeError);
    }
  });

  it('accepts the exact sanitized marker and rejects missing, false, extra, or unsafe fields', () => {
    expect(smoke.assertSmokeResult(VALID_RESULT)).toEqual(VALID_RESULT);

    const missingStreamError: Partial<SmokeResult> = { ...VALID_RESULT };
    delete missingStreamError.streamError;

    const invalidResults: unknown[] = [
      null,
      [],
      missingStreamError,
      { ...VALID_RESULT, command: false },
      { ...VALID_RESULT, streamError: false },
      { ...VALID_RESULT, streamBytes: 1024 },
      { ...VALID_RESULT, streamChecksum: 0 },
      { ...VALID_RESULT, streamChecksum: 1.5 },
      { ...VALID_RESULT, schemaVersion: 2 },
      { ...VALID_RESULT, path: '/Users/private/workspace' },
      { ...VALID_RESULT, token: 'secret' },
      { ...VALID_RESULT, terminalOutput: 'private output' },
    ];

    for (const result of invalidResults) {
      expect(() => smoke.assertSmokeResult(result)).toThrow(
        smoke.SpikeSmokeError,
      );
    }
  });
});

describe.runIf(process.platform === 'darwin')(
  'Tauri spike smoke lifecycle',
  () => {
    it('resolves only the executable declared by the bundle plist', async () => {
      const appPath = await createFakeApp(
        '#!/usr/bin/env node\nprocess.exit(0);\n',
      );

      await expect(smoke.resolveBundleExecutable(appPath)).resolves.toBe(
        await realpath(join(appPath, 'Contents', 'MacOS', 'Harness Spike')),
      );
    });

    it('returns a bounded artifact error when the declared executable is missing', async () => {
      const appPath = await createFakeApp(
        '#!/usr/bin/env node\nprocess.exit(0);\n',
      );
      await rm(join(appPath, 'Contents', 'MacOS', 'Harness Spike'));

      await expect(
        smoke.resolveBundleExecutable(appPath),
      ).rejects.toMatchObject({
        name: 'SpikeSmokeError',
        stage: 'artifact-inspection',
        errorClass: 'missing-executable',
      });
    });

    it('accepts a sanitized marker, waits for clean exit, and removes its temporary root', async () => {
      const source = `#!/usr/bin/env node
const { writeFileSync } = require('node:fs');
writeFileSync(process.env.HARNESS_TAURI_SPIKE_SMOKE_RESULT, ${JSON.stringify(
        JSON.stringify(VALID_RESULT),
      )});
`;
      const appPath = await createFakeApp(source);
      const before = await smokeTempRoots();

      await expect(
        smoke.runSmoke({ appPath, timeoutMs: 5_000 }),
      ).resolves.toEqual(VALID_RESULT);
      await expectNoNewSmokeTempRoots(before);
    });

    it('rejects an unsafe marker without echoing its content and still cleans up', async () => {
      const unsafe = { ...VALID_RESULT, path: '/Users/private/repository' };
      const source = `#!/usr/bin/env node
const { writeFileSync } = require('node:fs');
writeFileSync(process.env.HARNESS_TAURI_SPIKE_SMOKE_RESULT, ${JSON.stringify(
        JSON.stringify(unsafe),
      )});
`;
      const appPath = await createFakeApp(source);
      const before = await smokeTempRoots();

      const pending = smoke.runSmoke({ appPath, timeoutMs: 5_000 });
      await expect(pending).rejects.toMatchObject({
        name: 'SpikeSmokeError',
        stage: 'result-validation',
        errorClass: 'incomplete-result',
      });
      await expect(pending).rejects.not.toThrow('/Users/private/repository');
      await expectNoNewSmokeTempRoots(before);
    });

    it('terminates a timed-out app and removes its temporary root', async () => {
      const source = `#!/usr/bin/env node
setInterval(() => undefined, 1000);
`;
      const appPath = await createFakeApp(source);
      const before = await smokeTempRoots();

      await expect(
        smoke.runSmoke({ appPath, timeoutMs: 1_000 }),
      ).rejects.toMatchObject({
        name: 'SpikeSmokeError',
        errorClass: 'timeout',
      });
      await expectNoNewSmokeTempRoots(before);
    });
  },
);
