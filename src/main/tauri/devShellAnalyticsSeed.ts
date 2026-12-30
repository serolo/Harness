// These fixed-size facts belong only to the migrated in-memory analytics DB.
// Keep the sibling out of the launcher's project registration and chat store.
import type { AppDatabase } from '../db/openAtPath';

export const ANALYTICS_WORKSPACE = 'dev-workspace';
const SIBLING = 'analytics-sibling';
const PROJECT = 'dev-project';
const HISTORY_MS = 90 * 86_400_000;

export async function seedDevShellAnalytics(
  db: AppDatabase,
  epoch: number,
): Promise<void> {
  const earlier = epoch - HISTORY_MS;
  await db.transaction().execute(async (tx) => {
    // The normal create helpers allocate IDs and read the system clock. Pin
    // both so a replacement generation reconstructs exactly the same rows.
    await tx
      .insertInto('projects')
      .values({
        id: PROJECT,
        name: 'Synthetic analytics',
        origin_url: '',
        default_branch: 'main',
        repo_path: 'synthetic://analytics',
        created_at: earlier,
        directory_name: null,
        archived_at: null,
      })
      .execute();
    for (const id of [ANALYTICS_WORKSPACE, SIBLING]) {
      await tx
        .insertInto('workspaces')
        .values({
          id,
          project_id: PROJECT,
          name: id === ANALYTICS_WORKSPACE ? 'Development' : 'Sibling',
          branch: id,
          base_branch: 'main',
          worktree_path: null,
          status: 'idle',
          source_kind: null,
          source_ref: null,
          harness: 'codex',
          port: null,
          created_at: earlier,
          archived_at: null,
          pr_number: null,
          location: 'worktree',
          is_unread: 0,
          is_pinned: 0,
          jira_site: null,
          jira_issue_key: null,
          jira_issue_title: null,
          jira_issue_status: null,
          jira_attached_at: null,
          jira_refreshed_at: null,
        })
        .execute();
    }

    // Keep an explicit zero distinct from unreported usage. Costs are the
    // recorded estimates in microdollars, independent of current pricing.
    for (const [
      workspace_id,
      idx,
      started_at,
      status,
      input_tokens,
      output_tokens,
      cost_micros,
    ] of [
      [ANALYTICS_WORKSPACE, 0, earlier, 'completed', 50, 0, 25_000],
      [ANALYTICS_WORKSPACE, 1, epoch, 'completed', 100, 20, 125_000],
      [ANALYTICS_WORKSPACE, 2, epoch, 'error', null, 0, null],
      [SIBLING, 0, epoch, 'completed', 200, 40, 250_000],
      [SIBLING, 1, epoch, 'interrupted', 300, 60, null],
    ] as const) {
      await tx
        .insertInto('turns')
        .values({
          id: workspace_id + '-' + idx,
          workspace_id,
          idx,
          status,
          started_at,
          input_tokens,
          output_tokens,
          cost_micros,
          ended_at: null,
          session_id: null,
          mode: null,
          reverted_at: null,
          harness: null,
          model: null,
          cached_input_tokens: null,
          cache_write_input_tokens: null,
          pricing_key: null,
          context_id: null,
        })
        .execute();
    }
  });
}
