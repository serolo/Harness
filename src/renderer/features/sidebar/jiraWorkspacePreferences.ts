import type { JiraIssueSummary } from '@shared/jira';
import type { CreateWorkspaceReq } from '@shared/models';

export type SourceTab = 'branch' | 'pr' | 'issue';
type NameField = 'name' | 'worktreeName' | 'branch';

const NAME_FIELDS = ['name', 'worktreeName', 'branch'] as const;
const SLOT = /\{(key|lowerKey|title|slug)\}/g;

interface JiraWorkspacePreferences {
  location: 'project' | 'worktree';
  source: SourceTab;
  branchMode: 'new' | 'existing';
  baseRef?: string;
  names: Partial<Record<NameField, string>>;
}

function storageKey(projectId: string): string {
  return `harness:jira-workspace-preferences:${projectId}`;
}

export function readJiraWorkspacePreferences(
  projectId: string,
): JiraWorkspacePreferences | undefined {
  try {
    const value = JSON.parse(
      localStorage.getItem(storageKey(projectId)) ?? 'null',
    );
    if (
      !value ||
      !['project', 'worktree'].includes(value.location) ||
      !['branch', 'pr', 'issue'].includes(value.source) ||
      !['new', 'existing'].includes(value.branchMode)
    )
      return undefined;
    const names: JiraWorkspacePreferences['names'] = {};
    for (const field of NAME_FIELDS) {
      const template = value.names?.[field];
      if (typeof template === 'string' && template.length <= 512)
        names[field] = template;
    }
    return {
      location: value.location,
      source: value.source,
      branchMode: value.branchMode,
      baseRef: typeof value.baseRef === 'string' ? value.baseRef : undefined,
      names,
    };
  } catch {
    return undefined;
  }
}

function nameValues(issue: JiraIssueSummary, slug: string) {
  return {
    key: issue.key,
    lowerKey: issue.key.toLowerCase(),
    title: issue.title,
    slug,
  };
}

type NameSlot = keyof ReturnType<typeof nameValues>;

export function applyJiraNamePattern(
  template: string | undefined,
  issue: JiraIssueSummary,
  slug: string,
): string | undefined {
  const values = nameValues(issue, slug);
  return template?.replace(SLOT, (_, slot: NameSlot) => values[slot]);
}

function learnNamePattern(
  name: string,
  values: ReturnType<typeof nameValues>,
): string | undefined {
  if (name.length > 512 || /[{}]/.test(name)) return undefined;
  const tokens = (Object.entries(values) as [NameSlot, string][])
    .filter(([, value]) => value !== '' && value.length <= name.length)
    .sort((a, b) => b[1].length - a[1].length);
  if (tokens.length === 0) return undefined;
  const escaped = tokens.map(([, value]) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  );
  const pattern = new RegExp(
    `(?<![a-zA-Z0-9])(?:${escaped.join('|')})(?![a-zA-Z0-9])`,
    'g',
  );
  const slots = new Map(tokens.map(([slot, value]) => [value, `{${slot}}`]));
  const template = name.replace(pattern, (value) => slots.get(value) ?? value);
  return template === name ? undefined : template;
}

export function rememberJiraWorkspacePreferences(
  request: CreateWorkspaceReq,
  issue: JiraIssueSummary,
  slug: string,
  branchMode: JiraWorkspacePreferences['branchMode'],
  defaults: Record<NameField, string>,
): void {
  const location = request.location ?? 'worktree';
  const source =
    request.sourceKind === 'pr'
      ? 'pr'
      : request.sourceKind === 'github_issue'
        ? 'issue'
        : 'branch';
  const names: JiraWorkspacePreferences['names'] = {};
  for (const field of NAME_FIELDS) {
    if (field === 'branch' && source === 'branch' && branchMode === 'existing')
      continue;
    const name = request[field];
    if (name && name !== defaults[field]) {
      names[field] = learnNamePattern(name, nameValues(issue, slug));
    }
  }
  const preferences: JiraWorkspacePreferences = {
    location,
    source,
    branchMode,
    baseRef:
      source === 'branch' && branchMode === 'new'
        ? request.baseBranch
        : undefined,
    names,
  };
  try {
    localStorage.setItem(
      storageKey(request.projectId),
      JSON.stringify(preferences),
    );
  } catch {
    // Workspace creation succeeds even when local preferences cannot be saved.
  }
}
