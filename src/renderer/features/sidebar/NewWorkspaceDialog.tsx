// New Workspace dialog — a plain React modal (fixed overlay + centered panel).
//
// NOT a Radix Dialog. There is no @radix-ui/react-dialog in this project.
//
// Manual setup shows location and worktree naming. Presets ask for their source first.
// Git source tabs:
//   - Branch  : base branch.
//   - From PR : lists the project's open PRs (`github:listPrs`); selecting one creates
//               a workspace seeded from the PR head (`sourceKind:'pr'`).
//   - From issue: lists the project's open issues (`github:listIssues`); selecting one
//               creates a normal (branch-from-base) workspace tagged `github_issue` AND
//               seeds a one-time `pendingPrompt` (the issue text) for the chat composer.
//
// The Jira preset links its selected issue while creating a branch worktree.
// All sources funnel through `runCreate`, which drives the `workspace:create` stream.
// Creation is handed to the app-level workspace-creation store. The dialog closes only
// after successful creation, explicit cancellation, or a click outside the modal panel.
//
// The PR/issue lists degrade gracefully: when no GitHub account is connected the
// `invoke` rejects with a typed AppError and an inline "Connect GitHub" empty state is
// shown instead of crashing the dialog.
//
// Design system note (Batch A): the overlay/panel chrome mirrors `components/ui/Dialog`
// (rounded-4/border-border-1/bg-surface-overlay/shadow-4) by hand rather than importing
// the primitive — Dialog has no slot for the tabbed source picker + streaming log body
// this component drives, so re-using its visual recipe (not its markup) keeps the same
// look without forcing the multi-tab logic through a single `children` slot. The source
// tabs (data-testid + aria-pressed + per-tab disabled) and the location/base-branch/PR/issue
// controls stay hand-rolled or adopt `Input`/`Select`/`Button`/`IconButton` where useful.

import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import { createPortal } from 'react-dom';
import {
  GitBranch,
  GitPullRequest,
  CircleDot,
  Check,
  Ticket,
} from 'lucide-react';
import type { CreateWorkspaceReq } from '@shared/models';
import type { IssueListItem, PrListItem } from '@shared/github';
import type { JiraIssueSummary } from '@shared/jira';
import {
  exactPrNumber,
  filterIssues,
  filterPrs,
  matchesFilter,
} from './githubPicker';
import { invoke, subscribeStream } from '@renderer/ipc';
import { useDevelopmentPresentation } from '@renderer/app/DevelopmentPresentation';
import { getRendererTransport } from '@renderer/ipc/transport';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useComposerStore } from '@renderer/stores/composer';
import {
  createWorkspaceInBackground,
  useWorkspaceCreationStore,
} from '@renderer/stores/workspaceCreation';
import { Button, Input } from '@renderer/components/ui';
import {
  readSavedWorkspaceSetups,
  type WorkspaceSetup,
} from './workspaceSetups';
import {
  applyJiraNamePattern,
  readJiraWorkspacePreferences,
  rememberJiraWorkspacePreferences,
  type SourceTab,
} from './jiraWorkspacePreferences';

const TABS: { id: SourceTab; label: string }[] = [
  { id: 'pr', label: 'PRs' },
  { id: 'branch', label: 'Branches' },
  { id: 'issue', label: 'Issues' },
];

interface BranchChoice {
  ref: string;
  label: string;
}

/**
 * Build the one-time composer prompt for a workspace seeded from a GitHub issue.
 * `IssueListItem` carries no body (the list DTO is title-only), so we seed the title
 * plus a reference URL — enough for the agent to pick up the thread.
 */
function issuePrompt(issue: IssueListItem): string {
  return `${issue.title}\n\n${issue.url}`;
}

/**
 * Treat GitHub auth as global app configuration. Settings may show a valid GitHub CLI
 * session even before it has been imported into the encrypted integration store; the
 * picker needs a stored integration for API calls, so import from `gh` on demand.
 */
async function ensureGithubConnected(): Promise<boolean> {
  const accounts = await invoke('github:accounts', undefined);
  if (accounts.length > 0) return true;

  let cliAuthenticated = false;
  try {
    const cli = await invoke('github:cliStatus', undefined);
    cliAuthenticated = cli.authenticated;
  } catch (err) {
    if (!isMissingIpcHandler(err)) throw err;
  }

  if (!cliAuthenticated) return false;

  try {
    await invoke('github:connectGhCli', undefined);
    return true;
  } catch (err) {
    if (isMissingIpcHandler(err)) return false;
    throw err;
  }
}

function isMissingIpcHandler(err: unknown): boolean {
  return err instanceof Error && /No handler registered/i.test(err.message);
}

function branchChoices(branches: string[]): BranchChoice[] {
  const remoteChoices: BranchChoice[] = [];
  const remoteLabels = new Set<string>();
  const localChoices: BranchChoice[] = [];

  for (const branch of branches) {
    if (branch === 'origin/HEAD') continue;
    if (branch.startsWith('origin/')) {
      const label = branch.slice('origin/'.length);
      if (label === '' || remoteLabels.has(label)) continue;
      remoteLabels.add(label);
      remoteChoices.push({ ref: branch, label });
      continue;
    }
    localChoices.push({ ref: branch, label: branch });
  }

  return [
    ...remoteChoices,
    ...localChoices.filter((choice) => !remoteLabels.has(choice.label)),
  ];
}

function isValidBranchName(branch: string): boolean {
  return (
    branch.length <= 128 &&
    /^(?!.*(?:\.\.|\/\/|@\{|\\))[A-Za-z0-9](?:[A-Za-z0-9._/-]*[A-Za-z0-9_-])?$/.test(
      branch,
    ) &&
    branch
      .split('/')
      .every(
        (part) =>
          part !== '' && !part.startsWith('.') && !part.endsWith('.lock'),
      )
  );
}

/** Match the main-process worktree directory limits while keeping typing ergonomic. */
function normalizeWorktreeName(
  value: string,
  preserveTrailingSeparator = false,
): string {
  const hadTrailingSeparator = /[^a-z0-9]$/i.test(value);
  let normalized = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .replace(/-{2,}/g, '-');
  if (!preserveTrailingSeparator || !hadTrailingSeparator) {
    normalized = normalized.replace(/-+$/, '');
  }
  return normalized
    .slice(0, 63)
    .replace(/-+$/, (separator) =>
      preserveTrailingSeparator && hadTrailingSeparator ? separator : '',
    );
}

function jiraNameDefaults(issue: JiraIssueSummary, slug: string) {
  const name = `${issue.key}-${slug}`.slice(0, 96);
  const gitName = normalizeWorktreeName(name);
  return { name, worktreeName: gitName, branch: gitName };
}

export interface NewWorkspaceDialogProps {
  /** The project to create the workspace under. Must be set before submission. */
  projectId: string | null;
  /** Called when creation succeeds, the user cancels, or clicks outside the modal panel. */
  onClose: () => void;
}

/**
 * A fixed-position modal for creating a new workspace. Plain React — no Radix
 * Dialog dependency. Streams workspace creation progress into SetupLogPanel.
 */
export function NewWorkspaceDialog({
  projectId: selectedProjectId,
  onClose,
}: NewWorkspaceDialogProps): React.JSX.Element {
  const transport = getRendererTransport();
  const presentation = useDevelopmentPresentation();
  const disposable =
    transport.disposableSettings === true || presentation !== null;
  // A keyboard shortcut can open this dialog while a settings-only project is selected.
  const settingsOnly = disposable && selectedProjectId !== 'dev-project';
  const ordinaryWorkspace =
    transport.disposableSettings === true &&
    !settingsOnly &&
    'disposableWorkspaceReview' in transport &&
    transport.disposableWorkspaceReview === true;
  // Retire pending dialog reads before a lost grant can make a former
  // Current workspace selection look like a newly chosen worktree.
  const projectId =
    settingsOnly || (presentation && (!presentation.live || !ordinaryWorkspace))
      ? null
      : selectedProjectId;
  const offlineGithub = ordinaryWorkspace;
  const authenticatedPreview =
    disposable && !settingsOnly && transport.disposableGithubReads === true;
  const githubPreview = offlineGithub || authenticatedPreview;
  const showGithubTabs = !disposable;
  const [needsBranch, setNeedsBranch] = useState(false);
  const outsidePointerDownRef = useRef<boolean | null>(null);
  const branchListRef = useRef<HTMLDivElement>(null);
  const rememberedBranchRowRef = useRef<HTMLButtonElement>(null);
  const jiraLookupGeneration = useRef(0);
  const selectWorkspace = useWorkspacesStore((s) => s.selectWorkspace);
  const setPendingPrompt = useComposerStore((s) => s.setPendingPrompt);
  const creation = useWorkspaceCreationStore((s) => s.current);
  const savedSetups = useMemo(
    () => (disposable ? [] : readSavedWorkspaceSetups(projectId)),
    [disposable, projectId],
  );
  const [setupChoice, setSetupChoice] = useState('');
  const [setup, setSetup] = useState<WorkspaceSetup | null>(null);

  // Form state
  const [sourceOverride, setActiveTab] = useState<SourceTab>();
  const [baseBranches, setBaseBranches] = useState<string[]>([]);
  const [branchListLoading, setBranchListLoading] = useState(false);
  const [branchListError, setBranchListError] = useState<string | null>(null);
  const [branchListWarning, setBranchListWarning] = useState<string | null>(
    null,
  );
  const [sourceFilter, setSourceFilter] = useState('');
  const [branchOverride, setSelectedBranch] = useState<BranchChoice | null>(
    null,
  );
  const [selectedPr, setSelectedPr] = useState<PrListItem | null>(null);
  const [selectedIssue, setSelectedIssue] = useState<IssueListItem | null>(
    null,
  );
  const [selectedJira, setSelectedJira] = useState<JiraIssueSummary | null>(
    null,
  );
  const [jiraPreferences, setJiraPreferences] =
    useState<ReturnType<typeof readJiraWorkspacePreferences>>();
  const [locationOverride, setLocation] = useState<'project' | 'worktree'>();
  const [workspaceName, setWorkspaceName] = useState('');
  const [worktreeName, setWorktreeName] = useState('');
  const [branchName, setBranchName] = useState('');
  const [branchModeOverride, setBranchMode] = useState<'new' | 'existing'>();
  const learned =
    setup?.source === 'jira' && selectedJira ? jiraPreferences : undefined;
  const activeTab = !showGithubTabs
    ? 'branch'
    : setup
      ? setup.source === 'pr'
        ? 'pr'
        : 'branch'
      : (sourceOverride ?? 'branch');
  // A preview losing its disclosure is not a choice of the old base branch.
  // Block the current render as well as subsequent project-folder submissions.
  const stalePreview =
    !!presentation &&
    !showGithubTabs &&
    (sourceOverride === 'pr' ||
      sourceOverride === 'issue' ||
      setup?.source === 'pr' ||
      !!selectedPr ||
      !!selectedIssue);
  const requireBranch = stalePreview || needsBranch;
  useLayoutEffect(() => {
    if (!stalePreview) return;
    setNeedsBranch(true);
    setActiveTab('branch');
    setSelectedBranch(null);
    setSelectedPr(null);
    setSelectedIssue(null);
    setSourceFilter('');
    setSetup(null);
    setSetupChoice('');
    setLocation('worktree');
  }, [stalePreview]);
  const allowLocation = setup === null && (!disposable || ordinaryWorkspace);
  const location = allowLocation
    ? (locationOverride ?? 'worktree')
    : 'worktree';
  const branchMode = setup ? 'new' : (branchModeOverride ?? 'new');
  const availableBranches = useMemo(
    () => branchChoices(baseBranches),
    [baseBranches],
  );
  const selectedBranch =
    branchOverride ??
    (!branchListLoading && branchMode === 'new' && learned?.baseRef
      ? availableBranches.find(({ ref }) => ref === learned.baseRef)
      : undefined) ??
    null;
  const rememberedBranchRef =
    branchOverride === null &&
    !sourceFilter.trim() &&
    selectedBranch?.ref === learned?.baseRef
      ? learned?.baseRef
      : undefined;
  useLayoutEffect(() => {
    const list = branchListRef.current;
    const row = rememberedBranchRowRef.current;
    if (!rememberedBranchRef || !list || !row) return;
    const listBounds = list.getBoundingClientRect();
    const rowBounds = row.getBoundingClientRect();
    if (
      rowBounds.top < listBounds.top ||
      rowBounds.bottom > listBounds.bottom
    ) {
      list.scrollTop +=
        rowBounds.top -
        listBounds.top -
        (listBounds.height - rowBounds.height) / 2;
    }
  }, [rememberedBranchRef, selectedJira?.key]);
  // A worktree hint must never enable a project checkout before its own
  // observation completes, even on a rapid switch back to the same location.
  const branchRequest = useMemo(
    () => ({ projectId, location, disposable }),
    [projectId, location, disposable],
  );
  const [branchResult, setBranchResult] = useState<{
    request: typeof branchRequest;
    branch?: string;
    error?: string;
  }>();
  const currentBranch =
    branchResult?.request === branchRequest ? branchResult.branch : undefined;
  const currentBranchError =
    branchResult?.request === branchRequest ? branchResult.error : undefined;
  const projectReady =
    ordinaryWorkspace && location === 'project' && !!currentBranch;

  // PR / issue list state (loaded lazily when the matching tab opens).
  const [githubReload, setGithubReload] = useState(0);
  const [exactPr, setExactPr] = useState<{
    projectId: string;
    number: number;
    result: PrListItem | null;
    error?: string;
  }>();
  const [jiraIssues, setJiraIssues] = useState<JiraIssueSummary[] | null>(null);
  const [jiraExpanded, setJiraExpanded] = useState(false);
  const [jiraFilter, setJiraFilter] = useState('');
  const [jiraExact, setJiraExact] = useState('');
  const [jiraExactLoading, setJiraExactLoading] = useState(false);
  const [jiraListLoading, setJiraListLoading] = useState(false);
  const [jiraListError, setJiraListError] = useState<string | null>(null);
  const prNumber = activeTab === 'pr' ? exactPrNumber(sourceFilter) : null;
  const recommendPrs =
    !offlineGithub &&
    (setup?.source === 'pr' || (authenticatedPreview && activeTab === 'pr')) &&
    (sourceFilter.trim() === '' || prNumber !== null);

  // A tab or grant change must retire the previous result before effects run.
  // In particular, switching back to the same tab starts a fresh request.
  const listRequest = useMemo(
    () => ({
      projectId,
      activeTab,
      recommendPrs,
      githubPreview,
      offlineGithub,
      githubReload,
      presentation,
    }),
    [
      presentation,
      projectId,
      activeTab,
      recommendPrs,
      githubPreview,
      offlineGithub,
      githubReload,
    ],
  );
  const [listResult, setListResult] = useState<{
    request: typeof listRequest;
    prs?: PrListItem[];
    issues?: IssueListItem[];
    error?: string;
  }>();
  const currentList =
    listResult?.request === listRequest ? listResult : undefined;
  const listLoading = activeTab !== 'branch' && !currentList;
  const listError = currentList?.error ?? null;
  const prs = currentList?.prs;
  const issues = currentList?.issues;
  const listedPr =
    prNumber === null ? undefined : prs?.find((pr) => pr.number === prNumber);
  const exactPrMatch =
    !offlineGithub &&
    exactPr?.projectId === projectId &&
    exactPr?.number === prNumber
      ? exactPr
      : undefined;
  const needsPrLookup =
    !offlineGithub && prNumber !== null && listedPr === undefined;

  // GitHub inline-connect affordance (shown in the GitHub empty state — no account yet).
  // `githubReload` bumps to re-run the list-load effect after a successful connect.
  const [githubToken, setGithubToken] = useState('');

  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  // Streaming state
  const [isStreaming, setIsStreaming] = useState(false);
  const [creationRunId, setCreationRunId] = useState<string | null>(null);

  useEffect(() => {
    if (
      creationRunId !== null &&
      creation?.runId === creationRunId &&
      creation.status === 'error'
    ) {
      folderCreation.current = null;
      setIsStreaming(false);
    }
  }, [creation, creationRunId]);

  useEffect(() => {
    if (projectId === null) return;
    let active = true;
    void invoke('workspace:suggestNames', { projectId })
      .then((names) => {
        if (!active) return;
        // Never overwrite a fast user edit if suggestions resolve after typing starts.
        setWorkspaceName((current) =>
          current === '' ? names.workspaceName : current,
        );
        setWorktreeName((current) =>
          current === '' ? names.worktreeName : current,
        );
        setBranchName((current) =>
          current === '' ? names.branchName : current,
        );
      })
      .catch(() => {
        // Creation stays disabled until collision-safe suggestions are available.
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  // Keep the served dialog's original branch request alive during sample
  // previews. Only an explicit return to Branches refreshes it. Hiding
  // previews must neither start a read nor strand an in-flight list.
  const [branchRefresh, setBranchRefresh] = useState(0);
  const branchSource = presentation ? 'branch' : activeTab;
  function chooseSource(source: SourceTab): void {
    if (presentation && activeTab !== 'branch' && source === 'branch') {
      setBranchRefresh((revision) => revision + 1);
    }
    setActiveTab(source);
  }

  useEffect(() => {
    if (
      projectId === null ||
      branchSource !== 'branch' ||
      (setup?.source === 'jira' && selectedJira === null)
    )
      return;

    let active = true;
    setBranchListLoading(true);
    setBranchListError(null);
    setBranchListWarning(null);

    void invoke('project:listBranches', { projectId })
      .then(({ branches, fetchWarning }) => {
        if (!active) return;
        setBaseBranches(branches);
        setBranchListWarning(fetchWarning ?? null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setBaseBranches([]);
        setBranchListError(
          isMissingIpcHandler(err)
            ? 'Restart the app to load the latest branch list support.'
            : err instanceof Error
              ? err.message
              : String(err),
        );
      })
      .finally(() => {
        if (active) setBranchListLoading(false);
      });

    return () => {
      active = false;
    };
  }, [branchSource, branchRefresh, projectId, setup?.source, selectedJira]);

  useEffect(() => {
    const { projectId, location, disposable } = branchRequest;
    if (projectId === null || (!disposable && location !== 'project')) return;
    let active = true;
    void invoke('project:getCurrentBranch', { projectId })
      .then(({ branch }) => {
        if (!active) return;
        if (
          disposable &&
          location === 'project' &&
          (branch === 'HEAD' || !isValidBranchName(branch))
        ) {
          setBranchResult({
            request: branchRequest,
            error: 'The project folder needs a checked-out branch.',
          });
          return;
        }
        setBranchResult({ request: branchRequest, branch });
      })
      .catch((err: unknown) => {
        if (active)
          setBranchResult({
            request: branchRequest,
            error: disposable
              ? 'Could not read the project branch. Choose Add worktree and try again.'
              : err instanceof Error
                ? err.message
                : String(err),
          });
      });
    return () => {
      active = false;
    };
  }, [branchRequest]);

  useEffect(() => {
    const { projectId, activeTab, githubPreview, recommendPrs, offlineGithub } =
      listRequest;
    if (projectId === null || activeTab === 'branch') return;
    let active = true;
    const current = () =>
      active &&
      (!listRequest.presentation || listRequest.presentation.isCurrent());
    if (!current()) return;

    async function load(projectId: string) {
      // Neither preview mode can connect accounts. Only the explicit
      // authenticated fixture may request recommendations or remote lookups.
      if (!githubPreview && !(await ensureGithubConnected()))
        return { error: 'no GitHub account connected' };
      if (activeTab === 'pr') {
        const prs = await invoke(
          recommendPrs ? 'github:listWorkspacePrs' : 'github:listPrs',
          { projectId },
        );
        return { prs };
      }
      return { issues: await invoke('github:listIssues', { projectId }) };
    }

    void load(projectId).then(
      (result) => {
        if (current()) setListResult({ request: listRequest, ...result });
      },
      (err: unknown) => {
        if (!current()) return;
        const error = offlineGithub
          ? 'Could not load the offline GitHub preview.'
          : err instanceof Error
            ? err.message
            : String(err);
        setListResult({ request: listRequest, error });
      },
    );
    return () => {
      active = false;
    };
  }, [listRequest]);

  useEffect(() => {
    if (
      projectId === null ||
      prNumber === null ||
      !needsPrLookup ||
      listLoading ||
      listError !== null
    )
      return;
    let active = true;
    const timer = window.setTimeout(() => {
      void invoke('github:findOpenPr', { projectId, number: prNumber }).then(
        (result) => {
          if (active) setExactPr({ projectId, number: prNumber, result });
        },
        (error: unknown) => {
          if (active)
            setExactPr({
              projectId,
              number: prNumber,
              result: null,
              error: error instanceof Error ? error.message : String(error),
            });
        },
      );
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    projectId,
    prNumber,
    needsPrLookup,
    listLoading,
    listError,
    githubReload,
  ]);

  // Jira recommendations are only fetched while the Jira preset picker is open.
  useEffect(() => {
    if (projectId === null || !jiraExpanded || setup?.source !== 'jira') return;

    let active = true;
    setJiraListLoading(true);
    setJiraListError(null);
    void invoke('jira:listWorkspaceRecommendations', { projectId })
      .then((rows) => {
        if (active) setJiraIssues(rows);
      })
      .catch((error: unknown) => {
        if (active) {
          setJiraIssues([]);
          setJiraListError(
            error instanceof Error ? error.message : String(error),
          );
        }
      })
      .finally(() => {
        if (active) setJiraListLoading(false);
      });

    return () => {
      active = false;
    };
  }, [jiraExpanded, projectId, setup?.source]);

  // Project-folder creation has no background setup. Retire its callback
  // when this dialog or its project changes, leaving worktree setup alone.
  const folderCreation = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => {
      folderCreation.current?.abort();
      folderCreation.current = null;
    },
    [projectId, ordinaryWorkspace],
  );

  function handleClose(): void {
    folderCreation.current?.abort();
    onClose();
  }

  function chooseLocation(next: 'project' | 'worktree'): void {
    if (
      presentation &&
      (!currentForm() || (next === 'project' && requireBranch))
    )
      return;
    if (ordinaryWorkspace && next !== location) {
      chooseSource('branch');
      setSourceFilter('');
      setSelectedPr(null);
      setSelectedIssue(null);
      setBranchMode('new');
    }
    setLocation(next);
  }

  function chooseSetup(choice: string): void {
    jiraLookupGeneration.current++;
    setJiraExactLoading(false);
    setSetupChoice(choice);
    setSelectedPr(null);
    setSelectedJira(null);
    setSourceFilter('');
    const next =
      choice === 'pr' || choice === 'jira'
        ? ({ source: choice } satisfies WorkspaceSetup)
        : choice.startsWith('saved:')
          ? (savedSetups.find(({ name }) => name === choice.slice(6)) ?? null)
          : null;
    setSetup(next);
    setJiraExpanded(next?.source === 'jira');
  }

  /**
   * Drive the `workspace:create` stream for a request. Shared by all three tabs.
   * `onCreated` runs (with the new workspace id) on the persisted `created` frame,
   * before selection and close — used by the issue flow to stash the pending prompt.
   */
  const runCreate = useCallback(
    (
      req: Omit<CreateWorkspaceReq, 'projectId'>,
      onCreated?: (workspaceId: string) => void,
    ): void => {
      if (projectId === null || isStreaming) return;
      if (
        disposable &&
        (setup !== null ||
          req.sourceKind !== 'branch' ||
          (req.location !== 'worktree' &&
            !(req.location === 'project' && projectReady)))
      )
        return;

      const controller =
        disposable && req.location === 'project' ? new AbortController() : null;
      if (folderCreation.current) return;
      folderCreation.current = controller;
      setIsStreaming(true);
      const request = {
        projectId,
        ...req,
        ...(setup ? { setupSteps: [] } : {}),
      };
      const runId = createWorkspaceInBackground(
        request,
        (workspaceId) => {
          if (controller) {
            if (
              controller.signal.aborted ||
              folderCreation.current !== controller
            )
              return;
            folderCreation.current = null;
          }
          if (selectedJira && request.jiraIssueKeyOrUrl === selectedJira.key) {
            const slug = normalizeWorktreeName(selectedJira.title) || 'issue';
            rememberJiraWorkspacePreferences(
              request,
              selectedJira,
              slug,
              branchMode,
              jiraNameDefaults(selectedJira, slug),
            );
          }
          onCreated?.(workspaceId);
          selectWorkspace(workspaceId);
          onClose();
        },
        controller?.signal,
      );
      setCreationRunId(runId);
    },
    [
      projectId,
      disposable,
      isStreaming,
      projectReady,
      selectedJira,
      branchMode,
      selectWorkspace,
      onClose,
      setup,
    ],
  );

  function locationOptions(): Pick<
    CreateWorkspaceReq,
    'location' | 'name' | 'worktreeName' | 'branch'
  > {
    return {
      location,
      name: workspaceName.trim(),
      ...(location === 'worktree'
        ? {
            worktreeName: worktreeName.trim(),
            branch:
              activeTab === 'branch' &&
              branchMode === 'existing' &&
              selectedBranch !== null
                ? selectedBranch.label
                : branchName.trim(),
          }
        : {}),
    };
  }

  function handleSelectBranch(branch: BranchChoice): void {
    if (presentation && (!currentForm() || activeTab !== 'branch')) return;
    if (
      customWorkspaceNameInvalid ||
      customWorktreeNameInvalid ||
      customBranchInvalid
    )
      return;
    setNeedsBranch(false);
    setSelectedBranch(branch);
  }

  function handleSelectPr(pr: PrListItem): void {
    setSelectedPr(pr);
  }

  function handleSelectIssue(issue: IssueListItem): void {
    setSelectedIssue(issue);
  }

  function handleSelectJira(issue: JiraIssueSummary): void {
    const preferences = projectId
      ? readJiraWorkspacePreferences(projectId)
      : undefined;
    setSelectedJira(issue);
    setJiraPreferences(preferences);
    setJiraExpanded(false);
    const titleSlug = normalizeWorktreeName(issue.title) || 'issue';
    const defaults = jiraNameDefaults(issue, titleSlug);
    const displayName = applyJiraNamePattern(
      preferences?.names.name,
      issue,
      titleSlug,
    )?.trim();
    const directory = applyJiraNamePattern(
      preferences?.names.worktreeName,
      issue,
      titleSlug,
    );
    const branch = applyJiraNamePattern(
      preferences?.names.branch,
      issue,
      titleSlug,
    );
    setWorkspaceName(
      displayName && !/[\p{Cc}\p{Cf}]/u.test(displayName)
        ? displayName.slice(0, 96)
        : defaults.name,
    );
    setWorktreeName(
      normalizeWorktreeName(directory ?? '') || defaults.worktreeName,
    );
    setBranchName(
      branch && isValidBranchName(branch) ? branch : defaults.branch,
    );
  }

  async function loadExactJira(): Promise<void> {
    const value = jiraExact.trim();
    if (value === '' || jiraExactLoading) return;
    const generation = ++jiraLookupGeneration.current;
    setJiraExactLoading(true);
    setJiraListError(null);
    try {
      const issue = await invoke('jira:getIssue', { issueKeyOrUrl: value });
      if (jiraLookupGeneration.current === generation) handleSelectJira(issue);
    } catch (error) {
      if (jiraLookupGeneration.current === generation) {
        setJiraListError(
          error instanceof Error ? error.message : String(error),
        );
      }
    } finally {
      if (jiraLookupGeneration.current === generation)
        setJiraExactLoading(false);
    }
  }

  // An old handler must not submit the branch that preceded a preview, even
  // if tools have since been hidden and revealed on the same document.
  const committedForm = useRef<(() => boolean) | null>(null);
  function currentForm(): boolean {
    return committedForm.current === currentForm && !!presentation?.isCurrent();
  }
  useLayoutEffect(() => {
    committedForm.current = currentForm;
    return () => {
      committedForm.current = null;
    };
  });

  function handleCreate(): void {
    if (presentation && (!currentForm() || !canCreate)) return;
    if (
      customWorkspaceNameInvalid ||
      customWorktreeNameInvalid ||
      customBranchInvalid
    )
      return;
    const jiraAssociation =
      selectedJira && setup?.source === 'jira'
        ? { jiraIssueKeyOrUrl: selectedJira.key }
        : {};
    if (selectedLocation === 'project') {
      runCreate({
        ...locationOptions(),
        sourceKind: 'branch',
        ...jiraAssociation,
      });
      return;
    }
    if (
      activeTab === 'branch' &&
      (selectedBranch !== null || setup?.source === 'jira')
    ) {
      runCreate({
        ...locationOptions(),
        baseBranch: selectedBranch?.ref,
        sourceKind: 'branch',
        ...jiraAssociation,
      });
      return;
    }
    if (activeTab === 'pr' && selectedPr !== null) {
      runCreate({
        ...locationOptions(),
        sourceKind: 'pr',
        sourceRef: String(selectedPr.number),
        ...jiraAssociation,
      });
      return;
    }
    if (activeTab === 'issue' && selectedIssue !== null) {
      const prompt = issuePrompt(selectedIssue);
      runCreate(
        {
          ...locationOptions(),
          sourceKind: 'github_issue',
          sourceRef: String(selectedIssue.number),
          ...jiraAssociation,
        },
        (workspaceId) => setPendingPrompt(workspaceId, prompt),
      );
      return;
    }
  }

  /**
   * Connect a GitHub account inline (PAT paste) when PR/issue listing reports none. Drives
   * the `github:connect` stream; on the terminal `connected` frame, clears the token and
   * bumps `githubReload` to refetch the active GitHub list. The token lives only in local
   * state — never logged.
   */
  async function handleConnectGithub(): Promise<void> {
    if (disposable) return;
    const token = githubToken.trim();
    if (token === '' || connecting) return;
    setConnecting(true);
    setConnectError(null);
    try {
      await subscribeStream(
        'github:connect',
        { mode: 'pat', token },
        (chunk) => {
          if (chunk.kind === 'connected') {
            setGithubToken('');
            setGithubReload((k) => k + 1);
          } else if (chunk.kind === 'error') {
            setConnectError(chunk.message);
          }
        },
      );
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  }

  const selectedLocation = location;
  const customWorkspaceNameInvalid =
    workspaceName.trim().length === 0 ||
    /[\p{Cc}\p{Cf}]/u.test(workspaceName.trim());
  const customWorktreeNameInvalid =
    selectedLocation === 'worktree' &&
    !/^[a-z0-9](?:[a-z0-9-]{0,62})$/.test(worktreeName.trim());
  const customBranchInvalid =
    selectedLocation === 'worktree' &&
    (activeTab !== 'branch' || branchMode === 'new') &&
    !isValidBranchName(branchName.trim());
  const branchRows = useMemo(
    () =>
      availableBranches.filter((branch) =>
        matchesFilter(branch.label, sourceFilter),
      ),
    [availableBranches, sourceFilter],
  );
  const prRows = useMemo(() => {
    const rows = filterPrs(prs ?? [], sourceFilter);
    return rows.length === 0 && exactPrMatch?.result
      ? [exactPrMatch.result]
      : rows;
  }, [prs, sourceFilter, exactPrMatch]);
  const issueRows = useMemo(
    () => filterIssues(issues ?? [], sourceFilter),
    [issues, sourceFilter],
  );
  const jiraRows = useMemo(
    () =>
      (jiraIssues ?? []).filter((issue) =>
        matchesFilter(
          `${issue.key} ${issue.title} ${issue.status}`,
          jiraFilter,
        ),
      ),
    [jiraIssues, jiraFilter],
  );
  const canCreate =
    !requireBranch &&
    (!presentation ||
      (presentation.live && ordinaryWorkspace && setup === null)) &&
    !isStreaming &&
    (!disposable ||
      (activeTab === 'branch' &&
        (selectedLocation === 'worktree' || projectReady))) &&
    !customWorkspaceNameInvalid &&
    !customWorktreeNameInvalid &&
    !customBranchInvalid &&
    (setup?.source !== 'jira' || selectedJira !== null) &&
    (selectedLocation === 'project' ||
      (activeTab === 'branch' && selectedBranch !== null) ||
      (setup?.source === 'jira' && selectedJira !== null) ||
      (activeTab === 'pr' && selectedPr !== null) ||
      (activeTab === 'issue' && selectedIssue !== null));

  const showWorkspaceFields =
    !settingsOnly &&
    (setup === null ||
      (setup.source === 'pr' ? selectedPr !== null : selectedJira !== null));
  const sourcePicker =
    selectedLocation === 'worktree' ? (
      <>
        <div
          className="mb-4"
          data-testid={setup?.source === 'pr' ? undefined : 'source-section'}
        >
          <h3 className="mb-2 text-xs font-medium uppercase tracking-caps text-fg-3">
            {disposable
              ? showGithubTabs
                ? 'Branches and GitHub previews'
                : 'Base branch'
              : setup?.source === 'pr'
                ? 'Pull request'
                : 'Create From'}
          </h3>
          {disposable && currentBranch && (
            <p
              className="mb-2 text-xs text-fg-3"
              data-testid="current-workspace-branch"
            >
              Current project branch: {currentBranch}
            </p>
          )}
          {showGithubTabs && setup?.source !== 'pr' ? (
            <div className="mb-3 flex gap-1 border-y border-border-1 py-2">
              {TABS.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  disabled={isStreaming || (setup !== null && activeTab !== id)}
                  onClick={() => {
                    if (presentation && !currentForm()) return;
                    if (githubPreview && id !== activeTab) setSourceFilter('');
                    chooseSource(id);
                  }}
                  data-testid={`source-tab-${id}`}
                  className={`rounded-2 px-3 py-2 text-sm font-medium transition-colors duration-fast ease-out disabled:cursor-not-allowed disabled:opacity-50 ${
                    activeTab === id
                      ? 'bg-bg-4 text-fg-1'
                      : 'text-fg-2 hover:text-fg-1'
                  }`}
                  aria-pressed={activeTab === id}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
          {offlineGithub && activeTab !== 'branch' ? (
            <p
              className="mb-2 text-xs text-fg-2"
              data-testid="offline-github-preview"
            >
              Offline GitHub preview. Sample data only. Choose a branch to
              create a worktree.
            </p>
          ) : githubPreview && activeTab !== 'branch' ? (
            <p className="mb-2 text-xs text-fg-2">
              Read-only GitHub preview. Choose a branch to create a worktree.
            </p>
          ) : null}
          <Input
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            placeholder={
              activeTab === 'pr'
                ? 'Search by title or PR number'
                : 'Search by name'
            }
            disabled={isStreaming}
            data-testid="source-filter"
            className="h-12 rounded-3 border-border-1 px-4 text-sm"
          />
        </div>

        {/* --- Branch tab --- */}
        {activeTab === 'branch' && (
          <div
            ref={branchListRef}
            className="h-64 overflow-y-auto"
            data-testid="branch-results"
          >
            {branchListLoading && (
              <p className="py-4 text-center text-xs text-fg-3">
                Loading branches...
              </p>
            )}

            {branchListError !== null && (
              <p
                data-testid="branch-list-error"
                className="mb-3 rounded-2 border border-danger/30 bg-danger-muted px-2 py-1.5 text-xs text-danger"
              >
                {branchListError}
              </p>
            )}

            {branchListWarning !== null && (
              <p
                data-testid="branch-list-warning"
                className="mb-3 rounded-2 border border-warning/30 bg-warning-muted px-2 py-1.5 text-xs text-warning"
              >
                {branchListWarning}
              </p>
            )}

            {!branchListLoading &&
              branchListError === null &&
              (branchRows.length > 0 ? (
                <ul className="space-y-1">
                  {branchRows.map((branch) => (
                    <li key={branch.ref}>
                      <button
                        type="button"
                        disabled={
                          isStreaming ||
                          customWorkspaceNameInvalid ||
                          customWorktreeNameInvalid ||
                          customBranchInvalid
                        }
                        onClick={() => handleSelectBranch(branch)}
                        data-testid="branch-item"
                        data-branch-ref={branch.ref}
                        ref={
                          branch.ref === rememberedBranchRef
                            ? rememberedBranchRowRef
                            : undefined
                        }
                        aria-pressed={selectedBranch?.ref === branch.ref}
                        className={`group flex w-full items-center gap-3 rounded-2 border px-3 py-2 text-left transition-colors duration-fast ease-out disabled:cursor-not-allowed disabled:opacity-50 ${
                          selectedBranch?.ref === branch.ref
                            ? 'border-accent bg-accent-muted'
                            : 'border-transparent bg-surface-well hover:bg-bg-4'
                        }`}
                      >
                        <GitBranch
                          className="h-4 w-4 shrink-0 text-fg-3"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate text-sm text-fg-1">
                          {branch.label}
                        </span>
                        {selectedBranch?.ref === branch.ref ? (
                          <Check className="h-4 w-4 text-accent" aria-hidden />
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="py-4 text-center text-xs text-fg-3">
                  No branches found.
                </p>
              ))}
          </div>
        )}

        {/* --- From PR / From issue tabs --- */}
        {activeTab !== 'branch' && (
          <div
            className="h-64 overflow-y-auto"
            data-testid={`${activeTab}-list`}
          >
            {listLoading && (
              <p className="py-4 text-center text-xs text-fg-3">Loading…</p>
            )}

            {/* No-account (or error) empty state — the invoke rejected. */}
            {!listLoading &&
              listError !== null &&
              (!disposable && listError === 'no GitHub account connected' ? (
                <div
                  data-testid="github-empty"
                  className="rounded-2 border border-border-1 bg-surface-well px-3 py-4"
                >
                  <p className="text-sm text-fg-2 text-center">
                    Connect GitHub to list{' '}
                    {activeTab === 'pr' ? 'pull requests' : 'issues'}.
                  </p>
                  <p className="mt-1 text-center text-xs text-fg-3">
                    Paste a GitHub personal access token with repo access.
                  </p>
                  <div className="mt-2 flex gap-2">
                    <Input
                      type="password"
                      value={githubToken}
                      onChange={(e) => setGithubToken(e.target.value)}
                      placeholder="github_pat_…"
                      disabled={connecting}
                      data-testid="github-token-input"
                      className="flex-1"
                    />
                    <Button
                      type="button"
                      variant="primary"
                      onClick={() => void handleConnectGithub()}
                      disabled={connecting || githubToken.trim() === ''}
                      data-testid="github-connect-submit"
                    >
                      {connecting ? 'Connecting…' : 'Connect'}
                    </Button>
                  </div>
                  {connectError && (
                    <p
                      data-testid="github-connect-error"
                      className="mt-2 text-xs text-danger"
                    >
                      {connectError}
                    </p>
                  )}
                </div>
              ) : (
                <div
                  data-testid="github-list-error"
                  className="rounded-2 border border-danger/30 bg-danger-muted px-3 py-4"
                >
                  <p className="text-xs text-danger">{listError}</p>
                  {offlineGithub && (
                    <button
                      type="button"
                      className="mt-2 text-xs text-fg-1 underline"
                      onClick={() => setGithubReload((k) => k + 1)}
                    >
                      Retry preview
                    </button>
                  )}
                </div>
              ))}

            {/* PR list */}
            {!listLoading &&
              listError === null &&
              activeTab === 'pr' &&
              (prRows.length > 0 ? (
                <ul className="space-y-1">
                  {prRows.map((pr) => (
                    <li key={pr.number}>
                      <button
                        type="button"
                        disabled={
                          disposable ||
                          isStreaming ||
                          (setup?.source !== 'pr' &&
                            (customWorkspaceNameInvalid ||
                              customWorktreeNameInvalid ||
                              customBranchInvalid))
                        }
                        onClick={() => handleSelectPr(pr)}
                        data-testid="pr-item"
                        data-pr-number={pr.number}
                        aria-pressed={selectedPr?.number === pr.number}
                        className={`group flex w-full items-center gap-3 rounded-2 border px-3 py-2 text-left transition-colors duration-fast ease-out disabled:cursor-not-allowed disabled:opacity-50 ${
                          selectedPr?.number === pr.number
                            ? 'border-accent bg-accent-muted'
                            : 'border-transparent bg-surface-well hover:bg-bg-4'
                        }`}
                      >
                        <GitPullRequest
                          className="h-4 w-4 shrink-0 text-fg-3"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-fg-1">
                            {pr.title}
                          </span>
                          <span className="text-xs text-fg-3">
                            #{pr.number}
                            {pr.author ? ` · ${pr.author}` : ''}
                          </span>
                        </span>
                        {selectedPr?.number === pr.number ? (
                          <Check className="h-4 w-4 text-accent" aria-hidden />
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p
                  role={exactPrMatch?.error ? 'alert' : 'status'}
                  className="py-4 text-center text-xs text-fg-3"
                >
                  {exactPrMatch?.error ??
                    (needsPrLookup
                      ? exactPrMatch
                        ? `No open pull request #${prNumber} found.`
                        : `Looking up PR #${prNumber}…`
                      : recommendPrs
                        ? 'No PRs in your review list. Search by title or PR number to find another.'
                        : 'No matching open pull requests.')}
                </p>
              ))}

            {/* Issue list */}
            {!listLoading &&
              listError === null &&
              activeTab === 'issue' &&
              (issueRows.length > 0 ? (
                <ul className="space-y-1">
                  {issueRows.map((issue) => (
                    <li key={issue.number}>
                      <button
                        type="button"
                        disabled={
                          disposable ||
                          isStreaming ||
                          customWorkspaceNameInvalid ||
                          customWorktreeNameInvalid ||
                          customBranchInvalid
                        }
                        onClick={() => handleSelectIssue(issue)}
                        data-testid="issue-item"
                        data-issue-number={issue.number}
                        aria-pressed={selectedIssue?.number === issue.number}
                        className={`group flex w-full items-center gap-3 rounded-2 border px-3 py-2 text-left transition-colors duration-fast ease-out disabled:cursor-not-allowed disabled:opacity-50 ${
                          selectedIssue?.number === issue.number
                            ? 'border-accent bg-accent-muted'
                            : 'border-transparent bg-surface-well hover:bg-bg-4'
                        }`}
                      >
                        <CircleDot
                          className="h-4 w-4 shrink-0 text-fg-3"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-fg-1">
                            {issue.title}
                          </span>
                          <span className="text-xs text-fg-3">
                            #{issue.number}
                          </span>
                        </span>
                        {selectedIssue?.number === issue.number ? (
                          <Check className="h-4 w-4 text-accent" aria-hidden />
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="py-4 text-center text-xs text-fg-3">
                  No open issues.
                </p>
              ))}
          </div>
        )}
      </>
    ) : null;

  const jiraPicker =
    setup?.source === 'jira' ? (
      <section
        className="mt-4 border-t border-border-1 pt-4"
        data-testid="jira-section"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-xs font-medium uppercase tracking-caps text-fg-3">
              Jira issue
            </h3>
            <p className="mt-1 text-xs text-fg-3">
              Select the issue for this workspace.
            </p>
          </div>
          {selectedJira ? (
            <Button
              type="button"
              variant="secondary"
              disabled={isStreaming}
              onClick={() => setJiraExpanded((expanded) => !expanded)}
              data-testid="jira-link-toggle"
            >
              {jiraExpanded ? 'Done' : 'Change'}
            </Button>
          ) : null}
        </div>

        {selectedJira ? (
          <div
            className="mt-3 flex items-center gap-3 rounded-2 border border-accent bg-accent-muted px-3 py-2"
            data-testid="selected-jira-issue"
          >
            <Ticket className="h-4 w-4 shrink-0 text-accent" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-fg-1">
                {selectedJira.title}
              </span>
              <span className="text-xs text-fg-3">
                {selectedJira.key} · {selectedJira.status}
              </span>
            </span>
            <button
              type="button"
              className="text-xs font-medium text-fg-2 hover:text-fg-1 disabled:opacity-50"
              disabled={isStreaming}
              onClick={() => {
                setSelectedJira(null);
                setJiraExpanded(true);
              }}
              data-testid="jira-unlink"
            >
              Remove
            </button>
          </div>
        ) : null}

        {jiraExpanded ? (
          <div
            className="mt-3 rounded-2 border border-border-1 bg-surface-well p-3"
            data-testid="jira-picker"
          >
            <label className="text-xs font-medium text-fg-2">
              Exact issue key or active-site URL
            </label>
            <div className="mt-2 flex gap-2">
              <Input
                value={jiraExact}
                onChange={(event) => setJiraExact(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void loadExactJira();
                  }
                }}
                placeholder="TEAM-123"
                disabled={isStreaming || jiraExactLoading}
                data-testid="jira-exact-input"
                className="min-w-0 flex-1"
              />
              <Button
                type="button"
                variant="secondary"
                onClick={() => void loadExactJira()}
                disabled={
                  isStreaming || jiraExactLoading || jiraExact.trim() === ''
                }
                data-testid="jira-exact-load"
              >
                {jiraExactLoading ? 'Loading…' : 'Load'}
              </Button>
            </div>

            <Input
              value={jiraFilter}
              onChange={(event) => setJiraFilter(event.target.value)}
              placeholder="Filter issues assigned to you"
              disabled={isStreaming}
              data-testid="jira-filter"
              className="mt-3"
            />

            <h4 className="mt-3 text-xs font-medium text-fg-2">
              Assigned to you
            </h4>
            {jiraListLoading ? (
              <p className="py-4 text-center text-xs text-fg-3">
                Loading Jira issues…
              </p>
            ) : null}

            {!jiraListLoading && jiraListError ? (
              <p
                className="mt-3 rounded-2 border border-danger/30 bg-danger-muted px-3 py-2 text-xs text-danger"
                data-testid="jira-list-error"
              >
                {jiraListError}
              </p>
            ) : null}

            {!jiraListLoading && jiraListError === null ? (
              jiraRows.length > 0 ? (
                <ul
                  className="mt-3 max-h-40 space-y-1 overflow-y-auto"
                  data-testid="jira-issue-list"
                >
                  {jiraRows.map((issue) => (
                    <li key={issue.key}>
                      <button
                        type="button"
                        disabled={isStreaming}
                        onClick={() => handleSelectJira(issue)}
                        data-testid="jira-issue-item"
                        data-issue-key={issue.key}
                        className="group flex w-full items-center gap-3 rounded-2 border border-transparent bg-surface-overlay px-3 py-2 text-left transition-colors duration-fast ease-out hover:bg-bg-4 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Ticket
                          className="h-4 w-4 shrink-0 text-fg-3"
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-fg-1">
                            {issue.title}
                          </span>
                          <span className="text-xs text-fg-3">
                            {issue.key} · {issue.status}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="py-4 text-center text-xs text-fg-3">
                  No unlinked Jira issues assigned to you. You can load an issue
                  by key or URL.
                </p>
              )
            ) : null}
          </div>
        ) : null}
      </section>
    ) : null;

  return createPortal(
    <>
      {/* Overlay */}
      <div
        className="fixed inset-0 z-[100] bg-scrim"
        data-testid="new-workspace-overlay"
        aria-hidden="true"
        onClick={handleClose}
      />

      {/* Panel */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New Workspace"
        className="fixed inset-0 z-[110] flex items-center justify-center p-4"
        data-testid="new-workspace-dialog"
        onPointerDown={(event) => {
          outsidePointerDownRef.current = event.target === event.currentTarget;
        }}
        onClick={(event) => {
          const endedOutside = event.target === event.currentTarget;
          const startedOutside = outsidePointerDownRef.current;
          outsidePointerDownRef.current = null;
          // Selecting text can start inside the panel and end over the scrim. Browsers
          // may target the resulting click at this outer layer; that is a drag gesture,
          // not an intentional outside click.
          if (endedOutside && startedOutside !== false) handleClose();
        }}
      >
        <div
          className="relative max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-4 border border-border-1 bg-surface-overlay shadow-4"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="border-b border-border-1 px-4 py-3">
            <h2 className="text-md font-semibold text-fg-1">New Workspace</h2>
          </div>

          {/* Body */}
          <div className="p-4 [&_input]:bg-transparent [&_select]:bg-transparent">
            {settingsOnly && (
              <p className="text-sm text-fg-2">
                Select the development project to create a worktree. Registered
                test projects support Settings only.
              </p>
            )}
            {!disposable && (
              <label className="mb-4 block space-y-1 text-xs text-fg-2">
                <span>Creation mode</span>
                <select
                  className="w-full rounded-2 border border-border-1 px-2 py-2 text-sm text-fg-1"
                  value={setupChoice}
                  disabled={isStreaming}
                  onChange={({ target }) => chooseSetup(target.value)}
                >
                  <option value="">Manual setup</option>
                  <option value="pr">Run a PR locally</option>
                  <option value="jira">Start a Jira ticket</option>
                  {savedSetups.map(({ name }) => (
                    <option key={name} value={`saved:${name}`}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {setup?.source === 'pr' ? sourcePicker : null}
            {jiraPicker}
            {setup?.source === 'pr' && selectedPr ? (
              <h3 className="mb-3 mt-4 border-t border-border-1 pt-4 text-sm font-semibold text-fg-1">
                Workspace setup
              </h3>
            ) : null}
            {requireBranch && (
              <p role="status" className="mb-3 text-sm text-fg-2">
                The sample preview closed. Choose a branch again to continue.
              </p>
            )}
            {allowLocation ? (
              <fieldset className="mb-4">
                <legend className="mb-1.5 text-xs font-medium uppercase tracking-caps text-fg-3">
                  Location
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    data-testid="location-project"
                    aria-pressed={selectedLocation === 'project'}
                    disabled={isStreaming || requireBranch}
                    onClick={() => chooseLocation('project')}
                    className={`rounded-2 border px-3 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      selectedLocation === 'project'
                        ? 'border-accent bg-accent-muted text-fg-1'
                        : 'border-border-1 bg-surface-well text-fg-2'
                    }`}
                  >
                    <span className="block font-medium">Current workspace</span>
                    <span className="mt-0.5 block text-fg-3">
                      {selectedLocation === 'project' && currentBranch
                        ? `Use checked-out branch: ${currentBranch}`
                        : 'Work in the project folder'}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="location-worktree"
                    aria-pressed={selectedLocation === 'worktree'}
                    disabled={isStreaming}
                    onClick={() => chooseLocation('worktree')}
                    className={`rounded-2 border px-3 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      selectedLocation === 'worktree'
                        ? 'border-accent bg-accent-muted text-fg-1'
                        : 'border-border-1 bg-surface-well text-fg-2'
                    }`}
                  >
                    <span className="block font-medium">Add worktree</span>
                    <span className="mt-0.5 block text-fg-3">
                      Create an isolated checkout
                    </span>
                  </button>
                </div>
                {selectedLocation === 'project' ? (
                  <p
                    className={`mt-2 text-xs ${
                      currentBranchError ? 'text-danger' : 'text-fg-3'
                    }`}
                    data-testid="current-workspace-branch"
                  >
                    {currentBranchError ??
                      (currentBranch
                        ? `New workspace will use the currently checked-out branch: ${currentBranch}.`
                        : 'Reading the currently checked-out branch…')}
                  </p>
                ) : null}
              </fieldset>
            ) : null}

            {showWorkspaceFields ? (
              <>
                <fieldset className="mb-4">
                  <legend className="mb-1 text-xs text-fg-2">
                    Workspace name
                  </legend>
                  <Input
                    className="w-full"
                    value={workspaceName}
                    onChange={(event) => setWorkspaceName(event.target.value)}
                    placeholder="Generating name…"
                    disabled={isStreaming}
                    data-testid="workspace-name-input"
                    aria-invalid={customWorkspaceNameInvalid}
                  />
                  {customWorkspaceNameInvalid && workspaceName.trim() !== '' ? (
                    <p className="mt-1 text-xs text-danger">
                      Workspace name is required.
                    </p>
                  ) : null}
                </fieldset>

                {selectedLocation === 'worktree' ? (
                  <fieldset className="mb-4">
                    <legend className="mb-1 text-xs text-fg-2">
                      Worktree name
                    </legend>
                    <Input
                      className="w-full"
                      value={worktreeName}
                      onChange={(event) =>
                        setWorktreeName(
                          normalizeWorktreeName(event.target.value, true),
                        )
                      }
                      onBlur={() =>
                        setWorktreeName((current) =>
                          normalizeWorktreeName(current),
                        )
                      }
                      onPaste={(event) => {
                        event.preventDefault();
                        const input = event.currentTarget;
                        const start =
                          input.selectionStart ?? input.value.length;
                        const end = input.selectionEnd ?? start;
                        const pasted =
                          event.clipboardData.getData('text/plain');
                        setWorktreeName(
                          normalizeWorktreeName(
                            `${input.value.slice(0, start)}${pasted}${input.value.slice(end)}`,
                          ),
                        );
                      }}
                      placeholder="Generating name…"
                      disabled={isStreaming}
                      data-testid="worktree-name-input"
                      aria-invalid={customWorktreeNameInvalid}
                    />
                    {customWorktreeNameInvalid && worktreeName.trim() !== '' ? (
                      <p className="mt-1 text-xs text-danger">
                        Use 1–63 lowercase letters, numbers, or hyphens.
                      </p>
                    ) : null}
                  </fieldset>
                ) : null}

                {selectedLocation === 'worktree' ? (
                  <fieldset className="mb-4">
                    <legend className="mb-1 text-xs text-fg-2">
                      Branch name
                    </legend>
                    {activeTab === 'branch' ? (
                      <div className="mb-2 flex gap-3 text-xs text-fg-2">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="radio"
                            name="branch-mode"
                            checked={branchMode === 'new'}
                            onChange={() => setBranchMode('new')}
                            disabled={isStreaming}
                            data-testid="branch-mode-new"
                          />
                          Create new branch
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input
                            type="radio"
                            name="branch-mode"
                            checked={branchMode === 'existing'}
                            onChange={() => setBranchMode('existing')}
                            disabled={isStreaming || setup !== null}
                            data-testid="branch-mode-existing"
                          />
                          Use selected branch
                        </label>
                      </div>
                    ) : null}
                    {activeTab === 'branch' && branchMode === 'existing' ? (
                      <div
                        className="w-full rounded-2 border border-border-1 px-3 py-2 text-sm text-fg-2"
                        data-testid="existing-branch-name"
                      >
                        {selectedBranch?.label ??
                          'Select an existing branch below.'}
                      </div>
                    ) : (
                      <>
                        <Input
                          className="w-full"
                          value={branchName}
                          onChange={(event) =>
                            setBranchName(event.target.value)
                          }
                          placeholder="Generating name…"
                          disabled={isStreaming}
                          data-testid="branch-name-input"
                          aria-invalid={customBranchInvalid}
                        />
                        {customBranchInvalid && branchName.trim() !== '' ? (
                          <p className="mt-1 text-xs text-danger">
                            Enter a valid Git branch name without spaces, double
                            dots, or consecutive slashes.
                          </p>
                        ) : null}
                      </>
                    )}
                  </fieldset>
                ) : null}
              </>
            ) : null}
            {setup?.source !== 'pr' && showWorkspaceFields
              ? sourcePicker
              : null}
            <div className="mt-4 flex justify-end gap-2 border-t border-border-1 pt-4">
              {creationRunId !== null && creation?.runId === creationRunId ? (
                <p
                  className={`mr-auto self-center text-xs ${
                    creation.status === 'error'
                      ? 'text-danger'
                      : creation.status === 'complete'
                        ? 'text-ok'
                        : 'text-fg-3'
                  }`}
                  data-testid="workspace-creation-status"
                >
                  {creation.error ?? creation.phase}
                </p>
              ) : null}
              <Button type="button" variant="ghost" onClick={handleClose}>
                Cancel
              </Button>
              {showWorkspaceFields ? (
                <Button
                  type="button"
                  variant="primary"
                  disabled={!canCreate}
                  onClick={handleCreate}
                  data-testid="create-workspace-submit"
                >
                  Create
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
