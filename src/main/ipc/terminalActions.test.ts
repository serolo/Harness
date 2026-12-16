import { describe, expect, it } from 'vitest';

import type { ScriptsSettings } from '@shared/settings';
import {
  resolveTerminalAction,
  terminalActionsForScripts,
} from './terminalActions';
import { EffectiveSettingsSchema } from '../settings/schema';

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
        scriptName: 'test',
        title: 'Run tests',
        command: 'npm test',
        kind: 'custom',
      },
    ]);
  });

  it('keeps group membership on custom scripts and resolves only saved action IDs', () => {
    const { scripts: saved } = EffectiveSettingsSchema.parse({
      scripts: {
        setup: 'npm install',
        run: [
          {
            name: 'api',
            label: 'Server',
            command: 'npm run api',
            groups: [' Dev ', 'Dev', 'Backend'],
          },
          { name: 'web', command: 'npm run web', groups: ['Dev'] },
        ],
      },
    });
    const [setup, api, web] = terminalActionsForScripts(saved);
    expect(setup).not.toHaveProperty('groups');
    expect(api).toMatchObject({
      scriptName: 'api',
      title: 'Server',
      groups: ['Dev', 'Backend'],
    });
    expect(web?.groups).toEqual(['Dev']);
    expect(resolveTerminalAction(saved, 'custom:0:api')).toEqual(api);
    for (const id of ['Dev', 'npm run api', 'custom:1:api', '', null, {}]) {
      expect(() => resolveTerminalAction(saved, id)).toThrow();
    }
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

  it('keeps existing tab IDs valid after reordering scripts', () => {
    const saved = scripts({
      run: [
        { name: 'api', command: 'npm run api' },
        { name: 'web', command: 'npm run web' },
      ],
    });
    const actions = terminalActionsForScripts(saved);
    saved.run.reverse();
    for (const action of actions) {
      expect(resolveTerminalAction(saved, action.id)).toEqual(action);
    }
  });

  it('keeps duplicate names individually runnable and excludes ambiguous group members', () => {
    const saved = scripts({
      run: ['api', 'web'].map((target) => ({
        name: 'dev',
        command: `npm run ${target}`,
        groups: ['Development'],
      })),
    });
    const actions = terminalActionsForScripts(saved);
    expect(new Set(actions.map(({ id }) => id)).size).toBe(2);
    saved.run.reverse();
    for (const action of actions) {
      expect(action.groups).toBeUndefined();
      expect(resolveTerminalAction(saved, action.id)).toEqual(action);
    }
  });
});
