import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SettingsService } from './index';

let root: string;
let userPath: string;
let projectDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'harness-delegation-settings-'));
  userPath = join(root, 'user.toml');
  projectDir = join(root, 'project');
  mkdirSync(join(projectDir, '.harness'), { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function localSettings(contents: string): void {
  writeFileSync(
    join(projectDir, '.harness', 'settings.local.toml'),
    contents,
    'utf8',
  );
}

describe('worker delegation settings', () => {
  it('defaults both capabilities off with independent providers', () => {
    const service = new SettingsService();
    service.load({ userPath });

    expect(service.get().delegation).toEqual({
      bulkReader: {
        enabled: false,
        provider: 'gemini',
        minLines: 350,
      },
      codeWriter: {
        enabled: false,
        provider: 'kimi',
      },
    });
  });

  it('deep-merges the two roles and attributes project-local overrides per leaf', () => {
    writeFileSync(
      userPath,
      [
        '[delegation.bulkReader]',
        'enabled = true',
        'provider = "kimi"',
        'model = "kimi-for-reading"',
        '',
        '[delegation.codeWriter]',
        'enabled = true',
        'model = "gemini-2.5-flash"',
      ].join('\n'),
      'utf8',
    );
    localSettings(
      [
        '[delegation.bulkReader]',
        'minLines = 512',
        '',
        '[delegation.codeWriter]',
        'provider = "gemini"',
      ].join('\n'),
    );

    const service = new SettingsService();
    service.load({ userPath, projectDir });

    expect(service.get().delegation).toEqual({
      bulkReader: {
        enabled: true,
        provider: 'kimi',
        model: 'kimi-for-reading',
        minLines: 512,
      },
      codeWriter: {
        enabled: true,
        provider: 'gemini',
        model: 'gemini-2.5-flash',
      },
    });
    expect(service.getProvenance()).toMatchObject({
      'delegation.bulkReader.enabled': 'user',
      'delegation.bulkReader.provider': 'user',
      'delegation.bulkReader.minLines': 'project-local',
      'delegation.codeWriter.provider': 'project-local',
    });
  });

  it('round-trips project-local provider, model, threshold, and enabled values', () => {
    const service = new SettingsService();
    service.load({ userPath, projectDir });

    service.set('project-local', 'delegation.bulkReader.enabled', true);
    service.set('project-local', 'delegation.bulkReader.provider', 'kimi');
    service.set(
      'project-local',
      'delegation.bulkReader.model',
      'moonshot/kimi-k2.5',
    );
    service.set('project-local', 'delegation.bulkReader.minLines', 777);
    service.set('project-local', 'delegation.codeWriter.enabled', true);
    service.set('project-local', 'delegation.codeWriter.provider', 'gemini');
    service.set(
      'project-local',
      'delegation.codeWriter.model',
      'gemini-2.5-flash',
    );

    const reloaded = new SettingsService();
    reloaded.load({ userPath, projectDir });
    expect(reloaded.get().delegation).toEqual({
      bulkReader: {
        enabled: true,
        provider: 'kimi',
        model: 'moonshot/kimi-k2.5',
        minLines: 777,
      },
      codeWriter: {
        enabled: true,
        provider: 'gemini',
        model: 'gemini-2.5-flash',
      },
    });
    expect(
      readFileSync(join(projectDir, '.harness', 'settings.local.toml'), 'utf8'),
    ).not.toContain('undefined');
  });

  it.each([
    ['threshold below targeted-read allowance', 'minLines = 200'],
    ['zero threshold', 'minLines = 0'],
    ['negative threshold', 'minLines = -1'],
    ['fractional threshold', 'minLines = 350.5'],
    ['excessive threshold', 'minLines = 100001'],
  ])('rejects an invalid %s', (_label, assignment) => {
    localSettings(['[delegation.bulkReader]', assignment].join('\n'));
    const service = new SettingsService();

    expect(() => service.load({ userPath, projectDir })).toThrow();
  });

  it.each([
    ['unsupported provider', 'provider = "claude"'],
    ['blank model', 'model = ""'],
    ['whitespace model', 'model = "   "'],
    ['model containing shell syntax', 'model = "gemini; touch /tmp/pwned"'],
    ['model starting with an option', 'model = "--dangerous-flag"'],
  ])('rejects an invalid worker %s', (_label, assignment) => {
    localSettings(['[delegation.codeWriter]', assignment].join('\n'));
    const service = new SettingsService();

    expect(() => service.load({ userPath, projectDir })).toThrow();
  });

  it('surfaces the invalid project-local key without disabling a valid lower layer', () => {
    writeFileSync(
      userPath,
      ['[delegation.bulkReader]', 'enabled = true', 'provider = "kimi"'].join(
        '\n',
      ),
      'utf8',
    );
    localSettings('[delegation.bulkReader]\nminLines = 50\n');

    const service = new SettingsService();
    const result = service.loadResult({ userPath, projectDir });

    expect(result.settings.delegation.bulkReader).toMatchObject({
      enabled: true,
      provider: 'kimi',
      minLines: 350,
    });
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          keyPath: 'delegation.bulkReader.minLines',
        }),
      ]),
    );
  });
});
