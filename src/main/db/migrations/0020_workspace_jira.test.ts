import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';

import { removeTestDirectory } from '../../test-utils';
import { openDb, type AppDatabase } from '../index';
import { ProjectsRepo } from '../repos/projects';
import { WorkspacesRepo } from '../repos/workspaces';

let tmpDir: string;
let dbFile: string;
let db: AppDatabase;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'harness-workspace-jira-'));
  dbFile = join(tmpDir, 'test.db');
  db = openDb(dbFile);
});

afterEach(async () => {
  await db.destroy();
  removeTestDirectory(tmpDir);
});

describe('migration 0020 workspace Jira association', () => {
  it('round-trips create, replace, detach, and archive-compatible cache fields', async () => {
    const projects = new ProjectsRepo(db);
    const workspaces = new WorkspacesRepo(db);
    const project = await projects.create({
      name: 'demo',
      originUrl: '',
      defaultBranch: 'main',
      repoPath: '/tmp/demo',
    });
    const jiraIssue = {
      site: 'https://example.atlassian.net',
      key: 'TEAM-123',
      title: 'First issue',
      status: 'To Do',
      url: 'https://example.atlassian.net/browse/TEAM-123',
      attachedAt: 100,
      refreshedAt: 200,
    };
    const workspace = await workspaces.create({
      projectId: project.id,
      name: 'demo',
      branch: 'agent/demo',
      baseBranch: 'main',
      harness: 'claude_code',
      status: 'idle',
      sourceKind: 'pr',
      sourceRef: '42',
      jiraIssue,
    });
    expect(workspace.jiraIssue).toEqual(jiraIssue);

    const replacement = {
      ...jiraIssue,
      key: 'TEAM-456',
      title: 'Replacement',
      url: 'https://example.atlassian.net/browse/TEAM-456',
      attachedAt: 300,
      refreshedAt: 300,
    };
    await workspaces.update(workspace.id, { jiraIssue: replacement });
    await workspaces.update(workspace.id, {
      status: 'archived',
      archivedAt: 400,
    });
    await expect(workspaces.getById(workspace.id)).resolves.toMatchObject({
      status: 'archived',
      sourceKind: 'pr',
      sourceRef: '42',
      jiraIssue: replacement,
    });

    await workspaces.update(workspace.id, { jiraIssue: null });
    await expect(workspaces.getById(workspace.id)).resolves.toMatchObject({
      sourceKind: 'pr',
      sourceRef: '42',
      jiraIssue: null,
    });
  });

  it('adds all nullable cache columns for older-row compatibility', () => {
    const raw = new BetterSqlite3(dbFile, { readonly: true });
    try {
      const columns = raw.pragma('table_info(workspaces)') as Array<{
        name: string;
        notnull: number;
      }>;
      for (const name of [
        'jira_site',
        'jira_issue_key',
        'jira_issue_title',
        'jira_issue_status',
        'jira_attached_at',
        'jira_refreshed_at',
      ]) {
        expect(columns).toContainEqual(
          expect.objectContaining({ name, notnull: 0 }),
        );
      }
    } finally {
      raw.close();
    }
  });
});
