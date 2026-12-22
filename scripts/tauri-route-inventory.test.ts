import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contractRoutes, renderInventory } from './tauri-route-inventory.mjs';

describe('Tauri development shell route inventory', () => {
  it('keeps declaration merging and independent channel kinds', () => {
    const routes = contractRoutes(`
      interface Commands { 'app:echoStream': unknown }
      interface Commands { 'browser:control': unknown }
      interface StreamChannels { 'app:echoStream': unknown }
      interface Unrelated { 'private:control': unknown }
    `);
    expect([...routes.Commands]).toEqual(['app:echoStream', 'browser:control']);
    expect([...routes.StreamChannels]).toEqual(['app:echoStream']);
    expect(routes.Events.size).toBe(0);
  });

  it('fails closed if IPC starts using inheritance or computed keys', () => {
    expect(() => contractRoutes('interface Events extends Extra {}')).toThrow(
      /inherited/,
    );
    expect(() =>
      contractRoutes('interface Commands { [key]: unknown }'),
    ).toThrow(/computed/);
  });

  it('keeps chat reads, tab edits and conversation actions separate', () => {
    const rows = renderInventory()
      .split('\n')
      .filter(
        (row) =>
          row.startsWith('| Ordinary and fixture offline chat |') ||
          row.startsWith('| Ordinary and fixture offline tab editing |') ||
          row.startsWith('| Ordinary and fixture offline history clearing |') ||
          row.startsWith('| Ordinary and fixture offline fork creation |'),
      );
    expect(rows).toEqual([
      '| Ordinary and fixture offline chat | 2 | `chat:contexts:list`, `chat:history` |',
      '| Ordinary and fixture offline tab editing | 3 | `chat:contexts:close`, `chat:contexts:create`, `chat:contexts:rename` |',
      '| Ordinary and fixture offline history clearing | 2 | `chat:clear`, `chat:clearContext` |',
      '| Ordinary and fixture offline fork creation | 1 | `chat:contexts:fork` |',
    ]);
  });

  it('limits the diff menu to the fixture and admits only two combined reads in Development', () => {
    const inventory = renderInventory();
    const rows = inventory
      .split('\n')
      .filter((row) => /`diff:(?:menu|fileQuery|query)`/u.test(row));
    expect(rows).toEqual([
      '| Offline diff fixture | 1 | `diff:menu` |',
      '| Ordinary combined and offline diff fixture | 2 | `diff:fileQuery`, `diff:query` |',
    ]);
    expect(inventory).toContain('| Commands | 214 | 64 | 150 |');
  });

  it('limits ordinary GitHub support to disconnected status and two synthetic lists', () => {
    const rows = renderInventory()
      .split('\n')
      .filter(
        (row) =>
          row.startsWith('| ') &&
          row.includes('`github:') &&
          !row.includes('Unavailable'),
      );
    expect(rows).toEqual([
      '| Ordinary synthetic and GitHub read fixture | 3 | `github:getWorkspacePr`, `github:listIssues`, `github:listPrs` |',
      '| GitHub read fixture | 4 | `github:findOpenPr`, `github:getPrActivityPage`, `github:getPrWorkspace`, `github:listWorkspacePrs` |',
    ]);
  });
  it('admits the overview only, once for both ordinary scopes', () => {
    const rows = renderInventory().split('\n');
    expect(
      rows.filter((row) => row.includes('`observability:dashboard`')),
    ).toEqual([
      '| Ordinary synthetic analytics | 1 | `observability:dashboard` |',
    ]);
    const blocked = rows.find((row) =>
      row.startsWith('| Unavailable · observability |'),
    );
    for (const name of [
      'dashboardPanel',
      'scopedTrace',
      'summary',
      'trace',
      'clearLocalData',
      'workspaceSummary',
      'workspaceTrace',
    ])
      expect(blocked).toContain('`observability:' + name + '`');
  });

  it('keeps workbench reads separate from combined diffs and Git writes', () => {
    const rows = renderInventory().split('\n');
    expect(
      rows.filter((row) =>
        row.includes('Ordinary synthetic and offline Git review'),
      ),
    ).toEqual([
      '| Ordinary synthetic and offline Git review | 2 | `git:fileChange`, `git:workingChanges` |',
    ]);
    expect(
      rows.filter((row) => row.includes('Ordinary synthetic files')),
    ).toEqual([
      '| Ordinary synthetic files | 2 | `workspace:listDirectory`, `workspace:readFile` |',
    ]);
    const unavailable = rows.find((row) =>
      row.startsWith('| Unavailable · git |'),
    );
    expect(
      rows.filter((row) => row.startsWith('| Offline Git staging fixture |')),
    ).toEqual([
      '| Offline Git staging fixture | 2 | `git:stage`, `git:unstage` |',
      '| Offline Git staging fixture | 1 | `diff:changed` |',
    ]);
    expect(rows).toContain('| Events | 24 | 7 | 17 |');
    expect(rows).toContain('| StreamChannels | 11 | 6 | 5 |');
    for (const route of ['git:stash', 'git:commit', 'git:push', 'git:pull'])
      expect(unavailable).toContain('`' + route + '`');
  });

  it('keeps the reviewed cross-runtime inventory current', () => {
    const rendered = renderInventory();
    expect(rendered).toBe(
      readFileSync(
        join(process.cwd(), 'reports/tauri-route-inventory.md'),
        'utf8',
      ),
    );
    expect(rendered).toContain('Unavailable · browser');
    expect(rendered).not.toContain('__harness:');
  });
});
