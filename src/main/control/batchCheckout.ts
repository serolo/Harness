import type { AppContext } from '../context';
import { ProjectsRepo } from '../db/repos/projects';
import { gitExeca, withLocalGit } from '../git';
import type { BatchItem } from './batchManifest';
import { configGuidance, jiraGuidance } from './batchDiagnostics';

// Resolve exactly once. The caller checks out this commit so a moving ref cannot
// swap in a different tree between inspection and worktree creation.
export async function preflightBatchCheckout(repoPath: string, ref: string) {
  const local = (args: string[]) =>
    withLocalGit(() => gitExeca(args, { timeout: 3000, maxBuffer: 4096 }));
  let flags = ['--no-lazy-fetch'];
  const inspect = (args: string[]) =>
    local([...flags, '-C', repoPath, ...args]);
  let commit: string;
  let incompatible: boolean;
  try {
    // Probe outside the repository. Never retry a failed object lookup with
    // weaker settings. Older Git can inspect complete repositories offline.
    try {
      await local([...flags, '--version']);
    } catch (error) {
      if (!(
        error instanceof Error &&
        'exitCode' in error &&
        error.exitCode === 129
      ))
        throw error;
      flags = [];
    }
    commit = (
      await inspect([
        'rev-parse',
        '--verify',
        '--end-of-options',
        ref + '^{commit}',
      ])
    ).stdout.trim();
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) throw new Error();
    // Git never descends through a symlink. Probe the parent separately so
    // the nested query stays bounded even in a large .codex directory.
    const entry = async (path: string) =>
      (await inspect(['ls-tree', commit, '--', path])).stdout;
    const parent = await entry('.codex');
    incompatible =
      parent.startsWith('120000 ') ||
      (parent.startsWith('040000 ') && !!(await entry('.codex/config.toml')));
  } catch {
    throw new Error('checkout_unverified');
  }
  if (incompatible) throw new Error('codex_project_config');
  return commit;
}

export async function batchCheckoutWarnings(
  ctx: Pick<AppContext, 'db'> & { jira: Pick<AppContext['jira'], 'status'> },
  items: readonly BatchItem[],
) {
  const projects = new ProjectsRepo(ctx.db);
  const warnings: string[] = [];
  let jiraWarning = '';
  if (items.some((item) => 'jira' in item.source)) {
    const status = await ctx.jira.status();
    if (!status.available) jiraWarning = jiraGuidance.jira_cli_missing;
    else if (!status.authenticated || !status.site)
      jiraWarning = jiraGuidance.jira_auth_required;
  }
  const cache = new Map<string, string>();
  for (const item of items) {
    // PR heads require remote confirmation. Planning is deliberately local only.
    if ('pr' in item.source) {
      warnings.push(
        item.id +
          ': Codex configuration will be checked after PR head approval.',
      );
      continue;
    }
    const project = await projects.getById(item.projectId);
    if (!project) throw new Error('not_found');
    const ref =
      'base' in item.source ? item.source.base : project.defaultBranch;
    const key = JSON.stringify([item.projectId, ref]);
    if (!cache.has(key)) {
      try {
        await preflightBatchCheckout(project.repoPath, ref);
        cache.set(key, '');
      } catch (error) {
        cache.set(
          key,
          error instanceof Error && error.message === 'codex_project_config'
            ? configGuidance
            : 'Local source unavailable for inspection. Desktop will check the resolved checkout before starting.',
        );
      }
    }
    const warning = ['jira' in item.source ? jiraWarning : '', cache.get(key)]
      .filter(Boolean)
      .join(' ');
    if (warning) warnings.push(item.id + ': ' + warning);
  }
  return warnings;
}
