import { describe, expect, it } from 'vitest';

import type { ScriptsSettings } from '@shared/settings';
import { terminalActionsForScripts } from './terminalActions';

function scripts(overrides: Partial<ScriptsSettings>): ScriptsSettings {
  return {
    run: [],
    run_mode: 'single',
    ...overrides,
  };
}

describe('terminalActionsForScripts', () => {
  it('includes configured custom, setup, and archive actions', () => {
    expect(
      terminalActionsForScripts(
        scripts({
          run: [
            {
              name: 'test',
              label: 'Run tests',
              command: 'npm test',
            },
          ],
          setup: 'npm install',
          archive: 'npm run cleanup',
        }),
      ),
    ).toEqual([
      {
        id: 'lifecycle:setup',
        title: 'Setup script',
        command: 'npm install',
        kind: 'setup',
      },
      {
        id: 'lifecycle:archive',
        title: 'Archive script',
        command: 'npm run cleanup',
        kind: 'archive',
      },
      {
        id: 'custom:0:test',
        title: 'Run tests',
        command: 'npm test',
        kind: 'custom',
      },
    ]);
  });

  it('omits missing and blank lifecycle actions', () => {
    expect(
      terminalActionsForScripts(
        scripts({
          setup: '   ',
        }),
      ),
    ).toEqual([]);
  });
});
