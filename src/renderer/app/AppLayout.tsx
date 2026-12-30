// Three-pane app layout (Phase 0 scaffolding — README §3 renderer tree).
//
// Left: sidebar rail (workspace list). Center: the chat workspace. Right: context/work
// panel with checks, terminal, and Git changes for the selected workspace.
//
// Design system note (Harness Claude Design import, Batch A): a titlebar strip sits above
// the 3-pane grid — `src/main/index.ts` now sets macOS `titleBarStyle: 'hiddenInset'` +
// `trafficLightPosition`, so the strip reserves ~70px on the left for the native traffic
// lights (no fake ones drawn) and carries `-webkit-app-region: drag` so the window is
// draggable from any empty part of the bar; interactive children opt back out with
// `-webkit-app-region: no-drag`. These are the one legitimate inline-`style` exception —
// Tailwind has no utility for the WebKit app-region property.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { HarnessId } from '@shared/harness';
import type { UsageCoachFeature } from '@shared/usageCoach';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Bot,
  BookOpen,
  ChartNoAxesCombined,
  Folder,
  GitBranch,
  GitPullRequest,
  Globe,
  ListTodo,
  MoreHorizontal,
  PanelLeft,
  Play,
  Settings as SettingsIcon,
  Sparkles,
  SquareTerminal,
  Ticket,
  X,
} from 'lucide-react';
import { invoke, onEvent } from '@renderer/ipc';
import { useBuiltInBrowserEnabled } from '@renderer/app/providers';
import {
  DevelopmentPresentation,
  useDevelopmentOwner,
} from './DevelopmentPresentation';
import { getRendererTransport } from '@renderer/ipc/transport';
import { Sidebar } from '@renderer/features/sidebar/Sidebar';
import { BrowserPanel } from '@renderer/features/browser/BrowserPanel';
import { ChatPanel } from '@renderer/features/chat/ChatPanel';
import { FixtureGitStaging } from '@renderer/features/diff/FixtureGitStaging';
import { FixtureGitWorkbench } from '@renderer/features/diff/FixtureGitWorkbench';
import { FixtureDiffReview } from '@renderer/features/diff/FixtureDiffReview';
import { DisposableWorkspaceReview } from '@renderer/features/diff/DisposableWorkspaceReview';
import { DiffPanel } from '@renderer/features/diff/DiffPanel';
import { useWorkspacePr } from '@renderer/features/github/useWorkspacePr';
import {
  TasksPanel,
  type WorkspaceToolTab,
} from '@renderer/features/tasks/TasksPanel';
import { useSchedulerTurnEvents } from '@renderer/features/tasks/useSchedulerTurnEvents';
import { SettingsPanel } from '@renderer/features/settings/SettingsPanel';
import { RunPanel } from '@renderer/features/terminal/RunPanel';
import {
  UsagePanel,
  WorkspaceMetricsPanel,
} from '@renderer/features/usage/UsagePanel';
import { UpdateModal } from '@renderer/features/update/UpdateModal';
import { useAppUpdate } from '@renderer/features/update/useAppUpdate';
import { OpenInAppMenu } from '@renderer/features/workspace/OpenInAppMenu';
import {
  archiveWorkspaceWithConfirmation,
  reportWorkspaceLifecycleError,
} from '@renderer/features/workspace/actions';
import { ArchiveWorkspaceDialog } from '@renderer/features/workspace/ArchiveWorkspaceDialog';
import { CommandPalette } from '@renderer/features/palette/CommandPalette';
import { Dialog, IconButton, Tooltip } from '@renderer/components/ui';
import {
  useCommands,
  type CommandActions,
  type UpdateCommandActions,
} from '@renderer/features/palette/useCommands';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useNavStore } from '@renderer/stores/nav';
import { useUiStore } from '@renderer/stores/ui';
import { useComposerStore } from '@renderer/stores/composer';

// `-webkit-app-region` is a WebKit/Electron-only CSS property with no Tailwind utility —
// the one sanctioned inline-style use. The installed `csstype` doesn't type it, hence the
// double assertion rather than a direct `CSSProperties` literal (which would fail the
// excess-property check).
const DRAG_STYLE = { WebkitAppRegion: 'drag' } as unknown as CSSProperties;
const NO_DRAG_STYLE = {
  WebkitAppRegion: 'no-drag',
} as unknown as CSSProperties;

type SidePane = 'left' | 'right';
type RightTool =
  'browser' | 'run' | 'git' | 'files' | 'metrics' | WorkspaceToolTab;

function usesTasksPanel(tool: RightTool): tool is WorkspaceToolTab {
  return (
    tool !== 'git' &&
    tool !== 'files' &&
    tool !== 'metrics' &&
    tool !== 'browser' &&
    tool !== 'run'
  );
}

interface InspectFileRequest {
  id: number;
  workspaceId: string;
  path: string;
  mode: 'edit' | 'diff';
  diffQuery?: {
    targetRef: string;
    scope:
      | { kind: 'all' }
      | { kind: 'uncommitted' }
      | { kind: 'commit'; sha: string };
  };
}

interface WorkspaceMetricsTarget {
  openId: number;
  workspaceId: string;
  workspaceName: string;
  contextId?: string;
}

const RIGHT_TOOL_LABEL: Record<RightTool, string> = {
  activity: 'Live session',
  browser: 'Browser',
  git: 'GitHub',
  files: 'Files',
  terminal: 'Terminal',
  run: 'Run',
  tasks: 'Tasks',
  jira: 'Jira',
  'pull-request': 'Pull Request',
  agents: 'Agents',
  skills: 'Skills',
  knowledge: 'Knowledge',
  metrics: 'Workspace Metrics',
};

const DEFAULT_PANE_WIDTH: Record<SidePane, number> = {
  left: 280,
  right: 360,
};
const MIN_CENTER_PANE_WIDTH = 560;
const MIN_SIDE_PANE_WIDTH = 240;
const MAX_DEFAULT_RIGHT_PANE_WIDTH = 720;
const SIDE_PANE_DIVIDER_WIDTH = 1;
const PANE_STORAGE_KEY: Record<SidePane, string> = {
  left: 'harness.layout.leftPaneWidth',
  right: 'harness.layout.rightPaneWidth',
};
const PANE_OPEN_STORAGE_KEY: Record<SidePane, string> = {
  left: 'harness.layout.leftPaneOpen',
  right: 'harness.layout.rightPaneOpen',
};
function validSize(size: number): number {
  return Math.max(0, size);
}

function measuredSidePaneWidth(side: SidePane, fallback: number): number {
  const measuredWidth = document
    .querySelector<HTMLElement>(`[data-testid="${side}-pane"]`)
    ?.getBoundingClientRect().width;
  return measuredWidth && measuredWidth > 0 ? measuredWidth : fallback;
}

function maximumSidePaneWidth(currentWidth: number): number {
  const centerWidth = document
    .querySelector<HTMLElement>('[data-testid="center-pane"]')
    ?.getBoundingClientRect().width;
  return centerWidth && centerWidth > 0
    ? currentWidth + Math.max(0, centerWidth - MIN_CENTER_PANE_WIDTH)
    : Number.POSITIVE_INFINITY;
}

function constrainedSidePaneWidth(size: number, maximum: number): number {
  return Math.min(maximum, Math.max(MIN_SIDE_PANE_WIDTH, size));
}

function defaultPaneWidth(side: SidePane): number {
  if (side === 'left') return DEFAULT_PANE_WIDTH.left;

  // Give the Git workbench the center-sized surface its staging grid needs while
  // preserving the chat's minimum width. Small windows keep the compact legacy
  // width and the workbench remains horizontally scrollable.
  const available =
    window.innerWidth -
    DEFAULT_PANE_WIDTH.left -
    MIN_CENTER_PANE_WIDTH -
    SIDE_PANE_DIVIDER_WIDTH * 2;
  return Math.max(
    DEFAULT_PANE_WIDTH.right,
    Math.min(MAX_DEFAULT_RIGHT_PANE_WIDTH, available),
  );
}

function readStoredPaneWidth(side: SidePane): number {
  const stored = Number(window.localStorage.getItem(PANE_STORAGE_KEY[side]));
  return Number.isFinite(stored) && stored > 0
    ? validSize(stored)
    : defaultPaneWidth(side);
}

function readStoredPaneOpen(side: SidePane): boolean {
  const stored = window.localStorage.getItem(PANE_OPEN_STORAGE_KEY[side]);
  return stored === null ? side === 'left' : stored === 'true';
}

interface PaneResizeHandleProps {
  side: SidePane;
  width: number;
  onResize: (width: number) => void;
}

/** Mouse- and keyboard-accessible divider between a side pane and the center pane. */
function PaneResizeHandle({
  side,
  width,
  onResize,
}: PaneResizeHandleProps): React.JSX.Element {
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  const startResize = (event: React.MouseEvent<HTMLDivElement>): void => {
    event.preventDefault();
    cleanupRef.current?.();
    const startX = event.clientX;
    const startWidth = measuredSidePaneWidth(side, width);
    // Freeze the available center slack for this gesture. Once the center reaches its
    // minimum, further pointer movement is ignored instead of shrinking another pane.
    const maximumWidth = maximumSidePaneWidth(startWidth);
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    const handleMouseMove = (moveEvent: MouseEvent): void => {
      const pointerDelta = moveEvent.clientX - startX;
      const paneDelta = side === 'left' ? pointerDelta : -pointerDelta;
      onResize(constrainedSidePaneWidth(startWidth + paneDelta, maximumWidth));
    };
    const cleanup = (): void => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', cleanup);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      cleanupRef.current = null;
    };
    cleanupRef.current = cleanup;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', cleanup);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const pointerDelta = event.key === 'ArrowRight' ? 16 : -16;
    const paneDelta = side === 'left' ? pointerDelta : -pointerDelta;
    const currentWidth = measuredSidePaneWidth(side, width);
    onResize(
      constrainedSidePaneWidth(
        currentWidth + paneDelta,
        maximumSidePaneWidth(currentWidth),
      ),
    );
  };

  return (
    <div
      role="separator"
      aria-label={`Resize ${side} pane`}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuenow={width}
      tabIndex={0}
      className={`group relative z-10 w-px shrink-0 cursor-col-resize bg-border-2 outline-none transition-colors hover:bg-accent focus-visible:bg-accent ${side === 'right' ? 'max-[1199px]:hidden' : ''}`}
      data-testid={`${side}-resize-handle`}
      onMouseDown={startResize}
      onKeyDown={handleKeyDown}
    >
      <span
        className="absolute inset-y-0 -left-1.5 -right-1.5"
        aria-hidden="true"
      />
    </div>
  );
}

/** The top-level adjustable 3-pane shell: [rail | content | context]. */
export function AppLayout(): React.JSX.Element {
  const transport = getRendererTransport();
  if (transport.disposableFixtureGitStaging) return <DiffLayout staging />;
  if (transport.disposableFixtureGitWorkbench) return <DiffLayout workbench />;
  return transport.disposableFixtureDiff ? <DiffLayout /> : <WorkspaceLayout />;
}

function DiffLayout({
  workbench = false,
  staging = false,
}: {
  staging?: boolean;
  workbench?: boolean;
}): React.JSX.Element {
  const id = useWorkspacesStore((s) => s.selectedWorkspaceId);
  return (
    <main className="flex h-screen min-w-0 bg-surface-panel">
      <aside className="w-56 shrink-0 border-r border-border-1">
        <Sidebar readOnly />
      </aside>
      {id ? (
        staging ? (
          <FixtureGitStaging key={id} workspaceId={id} />
        ) : workbench ? (
          <FixtureGitWorkbench key={id} workspaceId={id} />
        ) : (
          <FixtureDiffReview key={id} workspaceId={id} />
        )
      ) : (
        <p className="m-auto text-sm text-fg-3">
          Select a workspace to review changes.
        </p>
      )}
    </main>
  );
}

function WorkspaceLayout(): React.JSX.Element {
  useSchedulerTurnEvents();
  const queryClient = useQueryClient();
  const appUpdate = useAppUpdate();
  const selectedWorkspaceId = useWorkspacesStore((s) => s.selectedWorkspaceId);
  const transport = getRendererTransport();
  // Discovery precedes mount. Losing the grant on teardown must never
  // replace this restricted surface with the live Git hooks.
  const [workspaceReview] = useState(
    () =>
      'disposableWorkspaceReview' in transport &&
      transport.disposableWorkspaceReview === true,
  );
  const presentation = useDevelopmentOwner(transport, workspaceReview);
  const fixtureChat = transport.disposableFixtureChat === true;
  const fixtureRuns = transport.disposableFixtureRuns === true;
  const browserSupported = !fixtureChat && !transport.disposableSettings;
  const browserAvailable = useBuiltInBrowserEnabled() && browserSupported;
  const selectedWorkspace = useWorkspacesStore((s) =>
    s.workspaces.find((workspace) => workspace.id === s.selectedWorkspaceId),
  );
  const selectedProjectId = useWorkspacesStore((s) => s.selectedProjectId);
  const settingsProject = useWorkspacesStore((s) =>
    workspaceReview && !selectedWorkspaceId
      ? s.projects.find(
          (row) =>
            row.id === selectedProjectId &&
            row.repoPath === 'synthetic://dev-shell/project-registration',
        )
      : undefined,
  );
  const selectWorkspace = useWorkspacesStore((s) => s.selectWorkspace);
  const setPendingModelTrial = useComposerStore((s) => s.setPendingModelTrial);
  const selectedWorkspaceContextId = useComposerStore((s) =>
    selectedWorkspaceId === null
      ? undefined
      : s.activeContextByWorkspace[selectedWorkspaceId],
  );
  // The new row may be selected before its first list refresh. Don't mount
  // workspace tools in that gap or give the project checkout a terminal.
  const restrictedFolder =
    workspaceReview &&
    selectedWorkspaceId !== null &&
    selectedWorkspaceId !== 'dev-workspace' &&
    (!selectedWorkspace || selectedWorkspace.location === 'project');
  const selectedWorkspacePr = useWorkspacePr({
    workspaceId: fixtureChat || restrictedFolder ? null : selectedWorkspaceId,
    branch: selectedWorkspace?.branch ?? null,
    prNumber: selectedWorkspace?.prNumber ?? null,
  });
  // The offline session cannot have a linked PR, even if the query cache
  // still contains a previous snapshot while a refresh is in flight.
  const workspacePr = workspaceReview
    ? null
    : (selectedWorkspacePr.data ?? null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsProjectId, setSettingsProjectId] = useState<string | null>(
    null,
  );
  const [usageOpen, setUsageOpen] = useState(false);
  const [workspaceMetricsTarget, setWorkspaceMetricsTarget] =
    useState<WorkspaceMetricsTarget | null>(null);
  const workspaceMetricsOpenId = useRef(0);
  const [leftPaneOpen, setLeftPaneOpen] = useState(() =>
    readStoredPaneOpen('left'),
  );
  const [rightPaneOpen, setRightPaneOpen] = useState(
    () => !fixtureChat && readStoredPaneOpen('right'),
  );
  const showWorkbench = rightPaneOpen && !restrictedFolder && !settingsProject;
  const [leftPaneWidth, setLeftPaneWidth] = useState(() =>
    readStoredPaneWidth('left'),
  );
  const [rightPaneWidth, setRightPaneWidth] = useState(() =>
    readStoredPaneWidth('right'),
  );
  const [activeRightTool, setActiveRightTool] = useState<RightTool>('activity');
  const [browserRequest, setBrowserRequest] = useState<string>();
  const [rightWorkbenchMounted, setRightWorkbenchMounted] =
    useState(rightPaneOpen);
  const [workspaceToolsMounted, setWorkspaceToolsMounted] =
    useState(rightPaneOpen);
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);
  const moreToolsRef = useRef<HTMLDivElement>(null);
  const lastToolTriggerRef = useRef<HTMLElement | null>(null);
  const [inspectFileRequest, setInspectFileRequest] =
    useState<InspectFileRequest | null>(null);

  const navTarget = useNavStore((s) => s.target);
  const navigate = useNavStore((s) => s.navigate);
  const consumeNav = useNavStore((s) => s.consume);

  const togglePalette = useUiStore((s) => s.togglePalette);
  const setNewWorkspaceOpen = useUiStore((s) => s.setNewWorkspaceOpen);

  const selectRightTool = useCallback(
    (tool: RightTool, trigger?: HTMLElement | null): void => {
      if (restrictedFolder) return;
      if (trigger) lastToolTriggerRef.current = trigger;
      setMoreToolsOpen(false);
      if (rightPaneOpen && activeRightTool === tool) {
        setRightPaneOpen(false);
        window.requestAnimationFrame(() => lastToolTriggerRef.current?.focus());
        return;
      }
      setRightWorkbenchMounted(true);
      if (usesTasksPanel(tool)) {
        setWorkspaceToolsMounted(true);
      }
      setActiveRightTool(tool);
      setRightPaneOpen(true);
    },
    [activeRightTool, rightPaneOpen, restrictedFolder],
  );

  const closeRightPane = useCallback((): void => {
    setRightPaneOpen(false);
    window.requestAnimationFrame(() => lastToolTriggerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!browserAvailable || !rightPaneOpen || activeRightTool !== 'browser')
      setBrowserRequest(undefined);
    if (!browserAvailable && activeRightTool === 'browser') {
      setRightPaneOpen(false);
      setActiveRightTool('activity');
    }
  }, [browserAvailable, rightPaneOpen, activeRightTool]);

  useEffect(() => {
    if (!browserSupported) return;
    return onEvent(
      'browser:reveal',
      ({ workspaceId, contextId, requestId }) => {
        if (
          !browserAvailable ||
          document.hidden ||
          workspaceId !== useWorkspacesStore.getState().selectedWorkspaceId ||
          contextId !==
            useComposerStore.getState().activeContextByWorkspace[workspaceId] ||
          contextId.startsWith('task:')
        )
          return;
        setBrowserRequest(requestId);
        setMoreToolsOpen(false);
        setRightWorkbenchMounted(true);
        setActiveRightTool('browser');
        setRightPaneOpen(true);
      },
    );
  }, [browserSupported, browserAvailable]);

  useEffect(() => {
    // Only the full dashboard needs a mutable coach action target. In the
    // restricted pane a lost selection must stay visibly unavailable.
    if (workspaceReview || !rightPaneOpen || activeRightTool !== 'metrics')
      return;
    if (!selectedWorkspace) {
      setWorkspaceMetricsTarget(null);
      closeRightPane();
      return;
    }
    setWorkspaceMetricsTarget((current) => {
      if (current?.workspaceId === selectedWorkspace.id) {
        if (
          current.workspaceName === selectedWorkspace.name &&
          current.contextId === selectedWorkspaceContextId
        ) {
          return current;
        }
        return {
          ...current,
          workspaceName: selectedWorkspace.name,
          contextId: selectedWorkspaceContextId,
        };
      }
      return {
        openId: (workspaceMetricsOpenId.current += 1),
        workspaceId: selectedWorkspace.id,
        workspaceName: selectedWorkspace.name,
        contextId: selectedWorkspaceContextId,
      };
    });
  }, [
    activeRightTool,
    closeRightPane,
    rightPaneOpen,
    selectedWorkspace,
    selectedWorkspaceContextId,
    workspaceReview,
  ]);

  const targetCoachWorkspace = useCallback(
    (workspaceId: string): boolean => {
      const workspace = useWorkspacesStore
        .getState()
        .workspaces.find(
          (candidate) =>
            candidate.id === workspaceId && candidate.status !== 'archived',
        );
      if (!workspace) return false;
      selectWorkspace(workspaceId);
      setWorkspaceMetricsTarget(null);
      return true;
    },
    [selectWorkspace],
  );

  const tryCoachModel = useCallback(
    (
      workspaceId: string,
      contextId: string | undefined,
      harness: HarnessId,
      model: string,
    ): void => {
      if (contextId === undefined) return;
      if (!targetCoachWorkspace(workspaceId)) return;
      setPendingModelTrial(workspaceId, { harness, model, contextId });
      setRightPaneOpen(false);
    },
    [setPendingModelTrial, targetCoachWorkspace],
  );

  const openCoachFeature = useCallback(
    (workspaceId: string, feature: UsageCoachFeature): void => {
      if (!targetCoachWorkspace(workspaceId)) return;
      if (feature === 'context') {
        setRightPaneOpen(false);
        return;
      }
      const tool: WorkspaceToolTab =
        feature === 'knowledge'
          ? 'knowledge'
          : feature === 'skills'
            ? 'skills'
            : feature === 'agents'
              ? 'agents'
              : 'tasks';
      selectRightTool(tool);
    },
    [selectRightTool, targetCoachWorkspace],
  );

  useEffect(() => {
    if (!moreToolsOpen) return;
    const handlePointerDown = (event: MouseEvent): void => {
      if (!moreToolsRef.current?.contains(event.target as Node)) {
        setMoreToolsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setMoreToolsOpen(false);
      lastToolTriggerRef.current?.focus();
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [moreToolsOpen]);

  useEffect(() => {
    window.localStorage.setItem(
      PANE_OPEN_STORAGE_KEY.left,
      String(leftPaneOpen),
    );
  }, [leftPaneOpen]);
  useEffect(() => {
    if (fixtureChat) return;
    window.localStorage.setItem(
      PANE_OPEN_STORAGE_KEY.right,
      String(rightPaneOpen),
    );
  }, [fixtureChat, rightPaneOpen]);
  useEffect(() => {
    window.localStorage.setItem(PANE_STORAGE_KEY.left, String(leftPaneWidth));
  }, [leftPaneWidth]);
  useEffect(() => {
    window.localStorage.setItem(PANE_STORAGE_KEY.right, String(rightPaneWidth));
  }, [rightPaneWidth]);
  // The shared action registry: the ⌘K palette renders + runs these, and the
  // `menu:action` dispatcher below runs the SAME `byId` entries, so a keyboard
  // accelerator and a palette entry can never diverge. `openPr` publishes/opens the PR
  // for the selected workspace (spec §5.6, ⌘⇧P); it no-ops when nothing is selected and
  // swallows errors (the Checks pane surfaces PR state — a menu action must not throw).
  const actions = useMemo<CommandActions & UpdateCommandActions>(
    () => ({
      showPane: (pane) => {
        if (pane === 'terminal') selectRightTool('terminal');
        if (pane === 'diff') selectRightTool('git');
      },
      openSettings: () => {
        setSettingsProjectId(null);
        setSettingsOpen(true);
      },
      newWorkspace: () => setNewWorkspaceOpen(true),
      openPr: () => {
        const { selectedWorkspaceId } = useWorkspacesStore.getState();
        if (!selectedWorkspaceId || restrictedFolder) return;
        void invoke('pr:open', { workspaceId: selectedWorkspaceId })
          .then(() =>
            queryClient.invalidateQueries({
              queryKey: ['workspace-pr', selectedWorkspaceId],
            }),
          )
          .catch(() => {
            /* PR errors surface in the Checks pane; a menu action must not throw. */
          });
      },
      checkForUpdates: () => {
        void appUpdate.manualCheck();
      },
      selectWorkspace: (id) => selectWorkspace(id),
    }),
    [
      appUpdate.manualCheck,
      queryClient,
      restrictedFolder,
      selectRightTool,
      selectWorkspace,
      setNewWorkspaceOpen,
    ],
  );

  // Keep the current registry reachable from the (once-subscribed) menu handler without
  // re-subscribing every time the workspace list changes the switch commands.
  const { byId } = useCommands(actions);
  const byIdRef = useRef(byId);
  byIdRef.current = byId;

  // Deep-link intake: a `nav:deepLink` broadcast (main resolved an `harness://…` URL)
  // becomes a pending nav target in the store. Torn down on unmount (no listener leak).
  useEffect(
    () => onEvent('nav:deepLink', (target) => navigate(target)),
    [navigate],
  );

  // Act on a pending deep-link target: focus the workspace and reveal the fixed right
  // work area for diff/PR targets, then clear it so the same target doesn't re-fire.
  useEffect(() => {
    if (fixtureChat || navTarget === null) return;
    selectWorkspace(navTarget.workspaceId);
    if (
      navTarget.pane === 'diff' ||
      navTarget.pane === 'pr' ||
      navTarget.pane === 'knowledge' ||
      navTarget.pane === 'terminal'
    ) {
      setRightWorkbenchMounted(true);
      setRightPaneOpen(true);
    }
    if (navTarget.pane === 'diff') setActiveRightTool('git');
    if (navTarget.pane === 'pr') {
      setWorkspaceToolsMounted(true);
      setActiveRightTool('pull-request');
    }
    if (navTarget.pane === 'knowledge') {
      setWorkspaceToolsMounted(true);
      setActiveRightTool('knowledge');
    }
    if (navTarget.pane === 'terminal') {
      setWorkspaceToolsMounted(true);
      setActiveRightTool('terminal');
    }
    consumeNav();
  }, [fixtureChat, navTarget, selectWorkspace, consumeNav]);

  // App-menu accelerators (spec §5.4): main broadcasts `menu:action` with an action id
  // from the keymap. ⌘K toggles the palette; the POSITIONAL `selectWorkspace:<n>` (⌘1…⌘9)
  // maps to list position; every other fixed id is dispatched through the SHARED command
  // registry (`byIdRef`) so a shortcut and a palette entry can't diverge. Subscribed once
  // (stable deps); the workspace list + registry are read via a ref / getState().
  useEffect(
    () =>
      fixtureChat
        ? undefined
        : onEvent('menu:action', ({ actionId }) => {
            if (actionId === 'commandPalette') return togglePalette();
            if (actionId === 'archiveWorkspace') {
              const { workspaces, selectedWorkspaceId } =
                useWorkspacesStore.getState();
              const workspace = workspaces.find(
                (row) =>
                  row.id === selectedWorkspaceId && row.status !== 'archived',
              );
              if (workspace) {
                void archiveWorkspaceWithConfirmation(workspace).catch(
                  (error) => {
                    reportWorkspaceLifecycleError('archive', error);
                  },
                );
              }
              return;
            }
            const match = /^selectWorkspace:(\d+)$/.exec(actionId);
            if (match) {
              const { workspaces, selectedProjectId } =
                useWorkspacesStore.getState();
              const list = workspaces.filter(
                (w) =>
                  (selectedProjectId === null ||
                    w.projectId === selectedProjectId) &&
                  w.status !== 'archived',
              );
              const target = list[Number(match[1]) - 1];
              if (target) selectWorkspace(target.id);
              return;
            }
            byIdRef.current.get(actionId)?.run();
          }),
    [fixtureChat, selectWorkspace, togglePalette],
  );

  const leftPaneToggle = (
    <IconButton
      label={leftPaneOpen ? 'Hide left pane' : 'Show left pane'}
      size="lg"
      active={leftPaneOpen}
      aria-pressed={leftPaneOpen}
      style={NO_DRAG_STYLE}
      data-testid="toggle-left-pane"
      onClick={() => setLeftPaneOpen((open) => !open)}
    >
      <PanelLeft className="h-4 w-4" aria-hidden="true" />
    </IconButton>
  );
  const primaryTools: Array<{
    tool: RightTool;
    label: string;
    icon: React.JSX.Element;
    available: boolean;
  }> = [
    {
      tool: 'activity',
      label: 'Live session',
      icon: <Activity className="h-4 w-4" aria-hidden="true" />,
      available: true,
    },
    {
      tool: 'git',
      label: 'GitHub',
      icon: <GitBranch className="h-4 w-4" aria-hidden="true" />,
      available: true,
    },
    {
      tool: 'terminal',
      label: 'Terminal',
      icon: <SquareTerminal className="h-4 w-4" aria-hidden="true" />,
      available: true,
    },
    {
      tool: 'browser',
      label: 'Browser',
      icon: <Globe className="h-4 w-4" aria-hidden="true" />,
      available: browserAvailable,
    },
    {
      tool: 'run',
      label: 'Run',
      icon: <Play className="h-4 w-4" aria-hidden="true" />,
      available:
        fixtureRuns &&
        selectedWorkspace != null &&
        selectedWorkspace.status !== 'archived',
    },
    {
      tool: 'jira',
      label: 'Jira',
      icon: <Ticket className="h-4 w-4" aria-hidden="true" />,
      available: selectedWorkspace?.jiraIssue != null,
    },
    {
      tool: 'pull-request',
      label: 'Pull Request',
      icon: <GitPullRequest className="h-4 w-4" aria-hidden="true" />,
      available: workspacePr?.state?.toLowerCase() === 'open',
    },
    {
      tool: 'files',
      label: 'Files',
      icon: <Folder className="h-4 w-4" aria-hidden="true" />,
      available: true,
    },
  ];
  const overflowTools: Array<{
    tool: WorkspaceToolTab;
    label: string;
    icon: React.JSX.Element;
  }> = [
    {
      tool: 'tasks',
      label: 'Tasks',
      icon: <ListTodo className="h-4 w-4" aria-hidden="true" />,
    },
    {
      tool: 'agents',
      label: 'Agents',
      icon: <Bot className="h-4 w-4" aria-hidden="true" />,
    },
    {
      tool: 'skills',
      label: 'Skills',
      icon: <Sparkles className="h-4 w-4" aria-hidden="true" />,
    },
    {
      tool: 'knowledge',
      label: 'Knowledge',
      icon: <BookOpen className="h-4 w-4" aria-hidden="true" />,
    },
  ];

  const layout = (
    <div
      className="relative flex h-screen w-screen flex-col bg-surface-app text-fg-2"
      data-testid="app-layout"
    >
      <div
        className="relative flex min-h-0 flex-1 overflow-hidden"
        data-testid="app-panes"
      >
        {/* Left rail: sidebar + IPC health footer. */}
        {leftPaneOpen ? (
          <>
            <aside
              className="flex min-w-[240px] shrink-0 flex-col bg-surface-panel"
              style={{ width: leftPaneWidth }}
              data-testid="left-pane"
            >
              <header
                className="flex h-titlebar shrink-0 items-center border-b border-border-1 pl-[88px] pr-3"
                style={DRAG_STYLE}
                data-testid="left-titlebar"
              >
                <div className="flex-1" />
                {leftPaneToggle}
              </header>
              <div className="shrink-0 border-b border-border-1 px-3 py-4">
                <div className="flex items-center gap-2.5 px-2">
                  <img
                    src={
                      new URL('../../../build/icon.png', import.meta.url).href
                    }
                    alt=""
                    className="h-10 w-10 shrink-0 rounded-2"
                    data-testid="sidebar-app-icon"
                  />
                  <div className="min-w-0 leading-none">
                    <div className="truncate text-sm font-bold tracking-tight text-fg-1">
                      Harness
                    </div>
                    <div className="mt-1 truncate font-mono text-[8px] uppercase tracking-[0.18em] text-fg-3">
                      Parallel Engine
                    </div>
                  </div>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <Sidebar readOnly={fixtureChat} />
              </div>
              {!fixtureChat && (
                <footer className="space-y-1 border-t border-border-1 p-3">
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 rounded-2 px-2 py-2 text-xs text-fg-2 hover:bg-bg-3 hover:text-fg-1"
                    data-testid="open-usage"
                    onClick={() => setUsageOpen(true)}
                  >
                    <Activity className="h-4 w-4" aria-hidden="true" />
                    Usage
                  </button>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 rounded-2 px-2 py-2 text-xs text-fg-2 hover:bg-bg-3 hover:text-fg-1"
                    data-testid="open-settings"
                    onClick={() => {
                      setSettingsProjectId(null);
                      setSettingsOpen(true);
                    }}
                  >
                    <SettingsIcon className="h-4 w-4" aria-hidden="true" />
                    Settings
                  </button>
                </footer>
              )}
            </aside>
            <PaneResizeHandle
              side="left"
              width={leftPaneWidth}
              onResize={setLeftPaneWidth}
            />
          </>
        ) : null}

        {/* Center content pane: chat stays central; terminal and Git changes live in
            the right work area so they remain visible beside the conversation. */}
        <main
          className="flex min-w-[560px] flex-1 flex-col overflow-hidden bg-surface-app"
          data-testid="center-pane"
        >
          {/* The workspace title belongs to the center column, so it remains centered
              over the working area rather than over the entire application window. */}
          <header
            className={`relative flex h-titlebar shrink-0 items-center border-b border-border-1 px-3 ${
              leftPaneOpen ? '' : 'pl-[96px]'
            }`}
            style={DRAG_STYLE}
            data-testid="center-titlebar"
          >
            {!leftPaneOpen ? leftPaneToggle : null}
            <span
              className="min-w-0 truncate px-3 text-sm font-semibold tracking-tight text-fg-1"
              data-testid="workspace-title"
            >
              {selectedWorkspace?.name ?? settingsProject?.name ?? 'Harness'}
            </span>
            {restrictedFolder && selectedWorkspace && (
              <span className="truncate text-xs text-fg-3">
                Project folder · {selectedWorkspace.branch}
              </span>
            )}
            {settingsProject && (
              <button
                type="button"
                className="ml-auto rounded-2 px-2 py-1.5 text-xs text-fg-2 hover:bg-bg-3 hover:text-fg-1"
                style={NO_DRAG_STYLE}
                data-testid="open-registered-settings"
                onClick={() => {
                  setSettingsProjectId(settingsProject.id);
                  setSettingsOpen(true);
                }}
              >
                Project settings
              </button>
            )}
            {!fixtureChat && !restrictedFolder && !settingsProject && (
              <div
                className="ml-auto flex items-center gap-1"
                style={NO_DRAG_STYLE}
              >
                <OpenInAppMenu workspaceId={selectedWorkspaceId} />
                {primaryTools
                  .filter(({ available }) => available)
                  .map(({ tool, label, icon }) => (
                    <Tooltip
                      key={tool}
                      content={tool === 'activity' ? 'Live Session' : label}
                      side="bottom"
                    >
                      <IconButton
                        label={`${rightPaneOpen && activeRightTool === tool ? 'Close' : 'Open'} ${label}`}
                        title={undefined}
                        size="lg"
                        disabled={tool === 'browser' && !selectedWorkspaceId}
                        active={rightPaneOpen && activeRightTool === tool}
                        aria-pressed={rightPaneOpen && activeRightTool === tool}
                        data-testid={`right-tool-${tool}`}
                        onClick={(event) =>
                          selectRightTool(tool, event.currentTarget)
                        }
                      >
                        {icon}
                      </IconButton>
                    </Tooltip>
                  ))}
                <Tooltip content="Workspace Metrics" side="bottom">
                  <IconButton
                    label={`${rightPaneOpen && activeRightTool === 'metrics' ? 'Close' : 'Open'} workspace metrics`}
                    title={undefined}
                    size="lg"
                    disabled={
                      !workspaceReview && selectedWorkspace === undefined
                    }
                    active={rightPaneOpen && activeRightTool === 'metrics'}
                    aria-pressed={
                      rightPaneOpen && activeRightTool === 'metrics'
                    }
                    data-testid="open-workspace-metrics"
                    onClick={(event) => {
                      if (
                        workspaceReview ||
                        (rightPaneOpen && activeRightTool === 'metrics')
                      ) {
                        selectRightTool('metrics', event.currentTarget);
                        return;
                      }
                      if (!selectedWorkspace) return;
                      setWorkspaceMetricsTarget({
                        openId: (workspaceMetricsOpenId.current += 1),
                        workspaceId: selectedWorkspace.id,
                        workspaceName: selectedWorkspace.name,
                        contextId: selectedWorkspaceContextId,
                      });
                      selectRightTool('metrics', event.currentTarget);
                    }}
                  >
                    <ChartNoAxesCombined
                      className="h-4 w-4"
                      aria-hidden="true"
                    />
                  </IconButton>
                </Tooltip>
                <div className="relative" ref={moreToolsRef}>
                  <Tooltip content="More" side="bottom">
                    <IconButton
                      label="More workspace tools"
                      title={undefined}
                      size="lg"
                      active={
                        moreToolsOpen ||
                        (rightPaneOpen &&
                          overflowTools.some(
                            ({ tool }) => tool === activeRightTool,
                          ))
                      }
                      aria-pressed={
                        rightPaneOpen &&
                        overflowTools.some(
                          ({ tool }) => tool === activeRightTool,
                        )
                      }
                      aria-expanded={moreToolsOpen}
                      aria-haspopup="menu"
                      data-testid="right-tool-more"
                      onClick={(event) => {
                        lastToolTriggerRef.current = event.currentTarget;
                        setMoreToolsOpen((open) => !open);
                      }}
                    >
                      <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                    </IconButton>
                  </Tooltip>
                  {moreToolsOpen ? (
                    <div
                      role="menu"
                      aria-label="More workspace tools"
                      className="absolute right-0 top-full z-50 mt-2 w-44 rounded-2 border border-border-2 bg-surface-overlay p-1.5 shadow-overlay"
                      data-testid="right-tool-more-menu"
                    >
                      {overflowTools.map(({ tool, label, icon }) => (
                        <button
                          key={tool}
                          type="button"
                          role="menuitem"
                          className="flex w-full items-center gap-2 rounded-2 px-2.5 py-2 text-left text-xs text-fg-2 transition-colors hover:bg-bg-3 hover:text-fg-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          data-testid={`right-tool-${tool}`}
                          onClick={() =>
                            selectRightTool(tool, lastToolTriggerRef.current)
                          }
                        >
                          {icon}
                          {label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            )}
          </header>
          {presentation && selectedWorkspaceId === 'dev-workspace' && (
            <p className="shrink-0 border-b border-border-1 px-4 py-2 text-xs text-fg-2">
              Temporary profile. Replies are simulated. Claude Code and Codex
              are unavailable. The terminal runs a real local shell.
            </p>
          )}
          <div className="min-h-0 flex-1">
            <ChatPanel
              workspaceId={selectedWorkspaceId}
              workspacePr={workspacePr}
              ordinaryChat={
                workspaceReview && selectedWorkspaceId === 'dev-workspace'
              }
              offlineGithub={
                workspaceReview && selectedWorkspaceId === 'dev-workspace'
              }
              workspacePrError={selectedWorkspacePr.error}
              workspacePrRefreshing={selectedWorkspacePr.isFetching}
              onRetryWorkspacePr={() => void selectedWorkspacePr.refetch()}
              onOpenWorkspacePr={() => {
                setRightWorkbenchMounted(true);
                setWorkspaceToolsMounted(true);
                setActiveRightTool('pull-request');
                setRightPaneOpen(true);
              }}
              onOpenWorkspaceJira={() => {
                setRightWorkbenchMounted(true);
                setWorkspaceToolsMounted(true);
                setActiveRightTool('jira');
                setRightPaneOpen(true);
              }}
              inspectFileRequest={inspectFileRequest}
            />
          </div>
        </main>

        {/* The right workbench keeps its tool bodies mounted while closed or switched.
            That preserves terminal sessions without presenting stacked tools. */}
        {!fixtureChat && showWorkbench ? (
          <PaneResizeHandle
            side="right"
            width={rightPaneWidth}
            onResize={setRightPaneWidth}
          />
        ) : null}
        {!fixtureChat && rightWorkbenchMounted ? (
          <aside
            className={`${showWorkbench ? 'flex' : 'hidden'} min-w-[240px] max-w-[calc(100vw-48px)] shrink-0 flex-col overflow-hidden bg-surface-panel max-[1199px]:absolute max-[1199px]:inset-y-0 max-[1199px]:right-0 max-[1199px]:z-40 max-[1199px]:shadow-overlay`}
            style={{ width: rightPaneWidth }}
            data-testid="right-pane"
            aria-hidden={!showWorkbench}
          >
            <header
              className="flex h-titlebar shrink-0 items-center gap-3 border-b border-border-1 px-4"
              data-testid="right-panel-header"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg-1">
                {RIGHT_TOOL_LABEL[activeRightTool]}
              </span>
              <IconButton
                label="Close right panel"
                size="lg"
                data-testid="close-right-pane"
                onClick={closeRightPane}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            </header>
            <div
              className={`relative min-h-0 flex-1 ${activeRightTool === 'metrics' ? 'bg-surface-app' : ''}`}
              data-testid="right-work-area"
            >
              <section
                className={`${activeRightTool === 'git' || activeRightTool === 'files' ? 'h-full' : 'hidden'}`}
                data-testid="right-git-pane"
              >
                {workspaceReview ? (
                  showWorkbench &&
                  (activeRightTool === 'git' ||
                    activeRightTool === 'files') && (
                    <DisposableWorkspaceReview
                      key={JSON.stringify([
                        selectedWorkspaceId,
                        selectedWorkspace?.projectId,
                        selectedWorkspace?.branch,
                        selectedWorkspace?.createdAt,
                        selectedWorkspace?.worktreePath,
                      ])}
                      workspaceId={
                        selectedWorkspace &&
                        selectedWorkspace.status !== 'archived'
                          ? selectedWorkspace.id
                          : null
                      }
                      requestedView={
                        activeRightTool === 'files' ? 'all' : 'changes'
                      }
                    />
                  )
                ) : (
                  <DiffPanel
                    workspaceId={selectedWorkspaceId}
                    workspaceBranch={selectedWorkspace?.branch ?? null}
                    workspacePrNumber={selectedWorkspace?.prNumber ?? null}
                    requestedView={
                      activeRightTool === 'files' ? 'all' : 'changes'
                    }
                    onInspectFile={(path, diffQuery) => {
                      if (!selectedWorkspaceId) return;
                      setInspectFileRequest({
                        id: Date.now(),
                        workspaceId: selectedWorkspaceId,
                        path,
                        mode: 'diff',
                        ...(diffQuery === undefined ? {} : { diffQuery }),
                      });
                    }}
                  />
                )}
              </section>
              {workspaceToolsMounted ? (
                <section
                  className={`${usesTasksPanel(activeRightTool) ? 'h-full' : 'hidden'}`}
                  data-testid="right-tasks-pane"
                >
                  <TasksPanel
                    workspaceId={selectedWorkspaceId}
                    suspended={restrictedFolder || !!settingsProject}
                    terminalVisible={
                      showWorkbench &&
                      activeRightTool === 'terminal' &&
                      !settingsOpen &&
                      !usageOpen
                    }
                    projectId={
                      restrictedFolder || settingsProject
                        ? null
                        : selectedProjectId
                    }
                    knowledgeVisible={
                      showWorkbench &&
                      activeRightTool === 'knowledge' &&
                      (selectedWorkspaceId === null ||
                        (selectedWorkspace?.projectId === selectedProjectId &&
                          selectedWorkspace?.status !== 'archived'))
                    }
                    workspacePr={workspacePr}
                    requestedTab={
                      usesTasksPanel(activeRightTool)
                        ? activeRightTool
                        : 'terminal'
                    }
                    showTabBar={false}
                    onConfigureActions={() => {
                      if (!selectedProjectId) return;
                      setSettingsProjectId(selectedProjectId);
                      setSettingsOpen(true);
                    }}
                  />
                </section>
              ) : null}
              {browserAvailable &&
              showWorkbench &&
              activeRightTool === 'browser' ? (
                selectedWorkspaceId &&
                selectedWorkspaceContextId &&
                !selectedWorkspaceContextId.startsWith('task:') ? (
                  <BrowserPanel
                    key={selectedWorkspaceId + ':' + selectedWorkspaceContextId}
                    requestId={browserRequest}
                    workspaceId={selectedWorkspaceId}
                    contextId={selectedWorkspaceContextId}
                  />
                ) : (
                  <p className="p-4 text-sm text-fg-2">
                    Select a workspace chat to browse.
                  </p>
                )
              ) : null}
              {fixtureRuns && activeRightTool === 'run' && showWorkbench ? (
                <section
                  className="h-full overflow-auto"
                  aria-label="Workspace actions"
                >
                  <RunPanel
                    key={selectedWorkspaceId}
                    workspaceId={selectedWorkspaceId}
                  />
                </section>
              ) : null}
              {workspaceReview &&
              showWorkbench &&
              activeRightTool === 'metrics' ? (
                <section
                  className="h-full min-w-0 overflow-hidden"
                  data-testid="right-metrics-pane"
                >
                  {selectedWorkspace?.id === 'dev-workspace' &&
                  selectedWorkspace.projectId === 'dev-project' &&
                  selectedWorkspace.branch === 'feature/tauri-dev-shell' &&
                  selectedWorkspace.status !== 'archived' &&
                  selectedWorkspace.archivedAt === null ? (
                    <WorkspaceMetricsPanel
                      key={JSON.stringify([
                        selectedWorkspace.createdAt,
                        selectedWorkspace.worktreePath,
                      ])}
                      overviewOnly
                      workspaceId={selectedWorkspace.id}
                      workspaceName={selectedWorkspace.name}
                    />
                  ) : (
                    <p role="status" className="p-4 text-sm text-fg-2">
                      Workspace Metrics unavailable. Select the original
                      Development workspace.
                    </p>
                  )}
                </section>
              ) : null}
              {!workspaceReview &&
              activeRightTool === 'metrics' &&
              workspaceMetricsTarget?.workspaceId === selectedWorkspaceId ? (
                <section
                  className="h-full min-w-0 overflow-hidden"
                  data-testid="right-metrics-pane"
                >
                  <WorkspaceMetricsPanel
                    key={workspaceMetricsTarget.openId}
                    workspaceId={workspaceMetricsTarget.workspaceId}
                    workspaceName={workspaceMetricsTarget.workspaceName}
                    onTryModel={
                      workspaceMetricsTarget.contextId === undefined
                        ? undefined
                        : (harness, model) =>
                            tryCoachModel(
                              workspaceMetricsTarget.workspaceId,
                              workspaceMetricsTarget.contextId,
                              harness,
                              model,
                            )
                    }
                    onOpenFeature={(feature) =>
                      openCoachFeature(
                        workspaceMetricsTarget.workspaceId,
                        feature,
                      )
                    }
                  />
                </section>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>

      {/* Settings overlay (Phase 6). It normally opens on user settings; project action
          Configure links provide a project id so it opens directly on that Actions page.
          The shared Dialog owns the scrim/panel chrome while SettingsPanel renders its
          own header and close button, so no `title` is passed here. */}
      {settingsOpen ? (
        <Dialog
          data-testid="settings-overlay"
          onClose={() => setSettingsOpen(false)}
          width={1360}
          height={860}
          contentClassName="h-full overflow-hidden p-0"
        >
          <SettingsPanel
            initialProjectId={settingsProjectId}
            onClose={() => setSettingsOpen(false)}
          />
        </Dialog>
      ) : null}
      {usageOpen ? (
        <Dialog
          data-testid="usage-overlay"
          onClose={() => setUsageOpen(false)}
          fullScreen
          dialogLabelledBy="usage-title"
          contentClassName="h-full overflow-hidden p-0"
        >
          <UsagePanel
            overviewOnly={workspaceReview}
            onClose={() => setUsageOpen(false)}
          />
        </Dialog>
      ) : null}
      <UpdateModal
        status={appUpdate.status}
        open={appUpdate.open}
        installing={appUpdate.installing}
        onClose={appUpdate.close}
        onRetry={() => void appUpdate.manualCheck()}
        onInstall={() => void appUpdate.install()}
      />
      {/* ⌘K command palette (Phase 6, Track H2) — renders only when open (ui store). */}
      {!fixtureChat && (
        <>
          <CommandPalette actions={actions} />
          <ArchiveWorkspaceDialog />
        </>
      )}
    </div>
  );
  return (
    <DevelopmentPresentation.Provider value={presentation}>
      {layout}
    </DevelopmentPresentation.Provider>
  );
}
