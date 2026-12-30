// TerminalPanel — the terminal + run-scripts surface for the selected workspace.
//
// Layout: a compact tab bar with new-terminal and collapse controls, followed by the
// stacked terminal surfaces. All tabs stay mounted so their shells survive tab switches
// and collapsing the section — see `TerminalTab`. Tab identity lives in the client-side
// `terminalStore`; the shells themselves live in main.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  ChevronDown,
  ChevronUp,
  Layers,
  Play,
  Plus,
  RotateCw,
  Settings,
  Square,
  SquareTerminal,
  Trash2,
  X,
} from 'lucide-react';
import type { TerminalActionInfo } from '@shared/ipc';
import { Button, Dialog, IconButton } from '@renderer/components/ui';
import { invoke } from '@renderer/ipc';
import { getRendererTransport } from '@renderer/ipc/transport';
import { useWorkspaceArchiveStore } from '@renderer/stores/workspaceArchive';
import { useWorkspaceCreationStore } from '@renderer/stores/workspaceCreation';
import { subscribeToProjectActionUpdates } from './projectActionUpdates';
import { dispatchTerminalControl } from './terminalControls';
import { getTerminalSession, useTerminalSessions } from './terminalSessions';
import { TerminalTab } from './TerminalTab';
import {
  runningAction,
  useTerminalStore,
  type TerminalTabInfo,
} from './terminalStore';

/** Stable empty-array reference so the `tabs` selector doesn't loop on `?? []`. */
const EMPTY_TABS: readonly TerminalTabInfo[] = [];

export interface TerminalPanelProps {
  workspaceId: string | null;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onConfigureActions: () => void;
  /** Render inside the workspace-tools Terminal tab without duplicate top-level actions. */
  embedded?: boolean;
  /** A retained surface may own a shell without being able to ask for consent. */
  closeEligible?: boolean;
}

export interface TerminalPanelActionsProps {
  workspaceId: string;
  onConfigureActions: () => void;
}

interface ScriptGroup {
  name: string;
  total: number;
  members: TerminalActionInfo[];
}

/** Automatic lifecycle jobs run outside the terminal tab store. */
function useLifecycleActivity(workspaceId: string | null) {
  const setup = useWorkspaceCreationStore(
    ({ current }) =>
      current?.workspaceId === workspaceId && current?.status === 'creating',
  );
  const archive = useWorkspaceArchiveStore(
    ({ current }) =>
      current?.workspaceId === workspaceId && current?.status === 'running',
  );
  return (actionId?: string) =>
    (setup && actionId === 'lifecycle:setup') ||
    (archive && actionId === 'lifecycle:archive');
}

/** Keep a partly running group available, but hide groups left with fewer
 * than two configured actions until the user repairs them in Settings. */
function availableGroups(
  actions: readonly TerminalActionInfo[],
  idle: ReadonlySet<TerminalActionInfo>,
): ScriptGroup[] {
  const groups = new Map<string, ScriptGroup>();
  for (const action of actions) {
    if (action.kind !== 'custom') continue;
    for (const name of new Set(action.groups)) {
      const group = groups.get(name) ?? { name, total: 0, members: [] };
      group.total += 1;
      if (idle.has(action)) group.members.push(action);
      groups.set(name, group);
    }
  }
  return [...groups.values()].filter(
    (group) => group.total >= 2 && group.members.length > 0,
  );
}

function ProjectActionMenu({
  workspaceId,
  onRun,
  onConfigure,
}: {
  workspaceId: string;
  onRun: (action: TerminalActionInfo) => void;
  onConfigure: () => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [actions, setActions] = useState<TerminalActionInfo[]>([]);
  const tabs = useTerminalStore(
    (state) => state.tabsByWorkspace[workspaceId] ?? EMPTY_TABS,
  );
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const requestIdRef = useRef(0);

  const loadActions = useCallback((): void => {
    const requestId = ++requestIdRef.current;
    setError(null);
    setLoading(true);

    void invoke('terminal:listActions', { workspaceId })
      .then((projectActions) => {
        if (requestId !== requestIdRef.current) return;
        setActions(
          projectActions.filter(
            (action) =>
              action.title.trim() !== '' && action.command.trim() !== '',
          ),
        );
      })
      .catch((reason: unknown) => {
        if (requestId !== requestIdRef.current) return;
        setActions([]);
        setError(
          reason instanceof Error
            ? reason.message
            : 'Project actions could not be loaded.',
        );
      })
      .finally(() => {
        if (requestId === requestIdRef.current) setLoading(false);
      });
  }, [workspaceId]);

  useEffect(() => {
    setOpen(false);
    setActions([]);
    loadActions();

    return () => {
      requestIdRef.current += 1;
    };
  }, [loadActions]);

  useEffect(
    () => subscribeToProjectActionUpdates(() => loadActions()),
    [loadActions],
  );

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  const toggleMenu = (): void => {
    if (loading || error !== null || actions.length === 0) return;
    if (open) {
      setOpen(false);
      return;
    }

    setOpen(true);
  };

  const isAutomatic = useLifecycleActivity(workspaceId);
  const available = open
    ? actions.filter(
        (action) =>
          !isAutomatic(action.id) &&
          !runningAction(tabs, action.id, action.scriptName),
      )
    : [];
  const lifecycleActions = available.filter(
    (action) => action.kind === 'setup' || action.kind === 'archive',
  );
  const customActions = available.filter((action) => action.kind === 'custom');
  const groups = open ? availableGroups(actions, new Set(customActions)) : [];
  const buttonLabel = loading
    ? 'Loading project actions'
    : error !== null
      ? 'Project actions unavailable'
      : actions.length === 0
        ? 'No project actions configured'
        : 'Run project action';

  const renderAction = (action: TerminalActionInfo): React.JSX.Element => (
    <button
      key={action.id}
      type="button"
      role="menuitem"
      className="flex w-full items-center gap-2.5 rounded-2 px-2.5 py-2 text-left hover:bg-bg-3"
      data-testid={`terminal-project-action-${action.id}`}
      onClick={() => {
        onRun(action);
        setOpen(false);
      }}
    >
      <Play
        className="h-3.5 w-3.5 shrink-0 fill-current text-success"
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate text-xs text-fg-1 ${action.kind === 'custom' ? 'font-medium' : 'font-semibold'}`}
        >
          {action.title}
        </span>
        {action.kind === 'custom' ? (
          <span className="block truncate font-mono text-2xs text-fg-3">
            {action.command}
          </span>
        ) : null}
      </span>
    </button>
  );

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        aria-label={buttonLabel}
        title={buttonLabel}
        disabled={loading || error !== null || actions.length === 0}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="terminal-project-actions"
        className={`group inline-flex h-8 items-stretch overflow-hidden rounded-3 border border-border-2 text-fg-1 shadow-1 transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${open ? 'bg-bg-4' : 'bg-surface-card hover:bg-bg-3'}`}
        onClick={toggleMenu}
      >
        <span className="flex items-center gap-2 px-2.5 text-xs font-semibold">
          <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          Run
        </span>
        <span className="flex w-7 items-center justify-center border-l border-border-2 bg-bg-2/60 group-hover:bg-bg-3">
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </span>
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Project actions"
          className="absolute right-0 top-full z-50 mt-1 max-h-[60vh] w-72 overflow-y-auto rounded-3 border border-border-1 bg-surface-card p-1.5 shadow-4"
          data-testid="terminal-project-actions-menu"
        >
          {available.length === 0 ? (
            <p className="px-2.5 py-2 text-xs text-fg-3">
              All scripts are running.
            </p>
          ) : null}
          {groups.length > 0 ? (
            <>
              <div role="group" aria-label="Script groups">
                {groups.map(({ name, members, total }) => {
                  const titles = members
                    .map((action) => action.title)
                    .join(', ');
                  return (
                    <button
                      key={name}
                      type="button"
                      role="menuitem"
                      title={`Run ${titles}`}
                      className="flex w-full items-center gap-2.5 rounded-2 px-2.5 py-2 text-left hover:bg-bg-3"
                      onClick={() => {
                        members.forEach(onRun);
                        setOpen(false);
                      }}
                    >
                      <Layers
                        className="h-3.5 w-3.5 shrink-0 text-success"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-fg-1">
                          {name}
                        </span>
                        <span className="block truncate text-2xs text-fg-3">
                          {titles}
                        </span>
                      </span>
                      <span className="shrink-0 text-2xs tabular-nums text-fg-3">
                        {members.length}/{total}
                      </span>
                    </button>
                  );
                })}
              </div>
              <ActionDivider />
            </>
          ) : null}
          {lifecycleActions.map(renderAction)}
          {lifecycleActions.length > 0 && customActions.length > 0 ? (
            <ActionDivider />
          ) : null}
          {customActions.map(renderAction)}
          <ActionDivider />
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2.5 rounded-2 px-2.5 py-2 text-left text-fg-1 hover:bg-bg-3"
            data-testid="terminal-project-actions-configure"
            onClick={() => {
              setOpen(false);
              onConfigure();
            }}
          >
            <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="text-xs font-semibold">Configure</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ActionDivider(): React.JSX.Element {
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      className="mx-1 my-1 border-t border-border-1"
    />
  );
}

/** Actions hosted in the shared workspace-tools header while Terminal is active. */
export function TerminalPanelActions({
  workspaceId,
  onConfigureActions,
}: TerminalPanelActionsProps): React.JSX.Element | null {
  const openTab = useTerminalStore((state) => state.openTab);
  // The disposable shell exposes only its separate fixture Run pane.
  if (getRendererTransport().disposableSettings === true) return null;

  return (
    <ProjectActionMenu
      workspaceId={workspaceId}
      onConfigure={onConfigureActions}
      onRun={(action) =>
        openTab(workspaceId, {
          title: action.title,
          actionId: action.id,
          scriptName: action.scriptName,
        })
      }
    />
  );
}

interface CloseTarget {
  workspaceId: string;
  tabId: string;
  lifetime?: symbol;
}

interface CloseDecision extends CloseTarget {
  lifetime: symbol;
  ptyId: string;
}

export function TerminalPanel({
  workspaceId,
  collapsed,
  onToggleCollapsed,
  onConfigureActions,
  embedded = false,
  closeEligible = true,
}: TerminalPanelProps): React.JSX.Element {
  const tabs = useTerminalStore((s) =>
    workspaceId ? (s.tabsByWorkspace[workspaceId] ?? EMPTY_TABS) : EMPTY_TABS,
  ) as TerminalTabInfo[];
  const activeTabId = useTerminalStore((s) =>
    workspaceId ? (s.activeTabByWorkspace[workspaceId] ?? null) : null,
  );
  const openTab = useTerminalStore((s) => s.openTab);
  const closeTab = useTerminalStore((s) => s.closeTab);
  const setActiveTab = useTerminalStore((s) => s.setActiveTab);
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const sessionMenuRef = useRef<HTMLDivElement>(null);
  const sessions = useTerminalSessions();
  const eligible = closeEligible && !collapsed;
  const closeRequests = useRef(new Map<string, CloseTarget>());
  const consent = useRef<CloseDecision>();
  const [pendingClose, setPendingClose] = useState<CloseDecision>();
  const [closeError, setCloseError] = useState<
    CloseTarget & { message: string }
  >();

  async function stopStartupRun(owner: string, runId: string): Promise<void> {
    await invoke('run:stop', { workspaceId: owner, runId });
  }

  function visibleTarget(target: CloseTarget | undefined) {
    if (!eligible || !target || target.workspaceId !== workspaceId) return;
    const session = sessions.get(target.tabId);
    if (
      target.lifetime &&
      (session?.state !== 'live' || session.lifetime !== target.lifetime)
    )
      return;
    return tabs.find((tab) => tab.id === target.tabId);
  }

  const pendingTab = visibleTarget(pendingClose);
  const errorTab = visibleTarget(closeError);
  useLayoutEffect(() => {
    if (!pendingTab && pendingClose) {
      consent.current = undefined;
      setPendingClose(undefined);
    }
    if (!errorTab && closeError) setCloseError(undefined);
  }, [pendingTab, pendingClose, errorTab, closeError]);

  useLayoutEffect(() => {
    const requests = closeRequests.current;
    return () => {
      consent.current = undefined;
      requests.clear();
    };
  }, []);

  function dismissClose(): void {
    if (consent.current !== pendingClose) return;
    consent.current = undefined;
    setPendingClose(undefined);
  }

  function confirmClose(): void {
    if (!pendingClose || consent.current !== pendingClose || !pendingTab)
      return;
    // Consume immediately, even if React batches multiple activation events.
    dismissClose();
    void requestCloseTab(pendingClose.workspaceId, pendingTab, pendingClose);
  }

  async function requestCloseTab(
    owner: string,
    tab: TerminalTabInfo,
    confirmed?: CloseDecision,
  ): Promise<void> {
    if (!eligible || owner !== workspaceId) return;
    const tabId = tab.id;
    const currentTab = () =>
      useTerminalStore
        .getState()
        .tabsByWorkspace[owner]?.find((entry) => entry.id === tabId);
    const target = currentTab();
    if (!target) return;
    const session = getTerminalSession(tabId);
    const runId = target.startupRun?.runId;
    const ptyId = session?.state === 'live' ? session.ptyId : undefined;
    if (
      confirmed &&
      (runId ||
        confirmed.lifetime !== session?.lifetime ||
        confirmed.ptyId !== ptyId)
    )
      return;
    const previous = closeRequests.current.get(tabId);
    if (previous && previous.lifetime === session?.lifetime) return;
    setCloseError(undefined);
    if (session?.state === 'opening' && !runId) return;
    if (!confirmed && consent.current) dismissClose();
    // The disposable shell cannot inspect foreground processes. Always ask
    // before terminating a live PTY and bind consent to this session only.
    if (
      session?.state === 'live' &&
      !runId &&
      !confirmed &&
      getRendererTransport().disposableSettings === true
    ) {
      const decision = {
        workspaceId: owner,
        tabId,
        lifetime: session.lifetime,
        ptyId: session.ptyId,
      };
      consent.current = decision;
      setPendingClose(decision);
      return;
    }
    if (!ptyId && !runId) {
      closeTab(owner, tabId);
      return;
    }
    const request = { workspaceId: owner, tabId, lifetime: session?.lifetime };
    closeRequests.current.set(tabId, request);
    const ownsRequest = () => closeRequests.current.get(tabId) === request;
    try {
      if (runId) {
        if (
          window.confirm(
            `Closing “${tab.title}” will stop its running script. Continue?`,
          )
        ) {
          await stopStartupRun(owner, runId);
          closeTab(owner, tabId);
        }
        return;
      }
      if (!ptyId) return;
      const allowed = await invoke('pty:requestClose', { ptyId });
      const current = getTerminalSession(tabId);
      if (
        allowed &&
        ownsRequest() &&
        currentTab() &&
        current &&
        current.lifetime === request.lifetime &&
        (current.state === 'ended' ||
          (current.state === 'live' && current.ptyId === ptyId))
      )
        closeTab(owner, tabId);
    } catch {
      const current = getTerminalSession(tabId);
      if (
        ownsRequest() &&
        currentTab() &&
        (runId ||
          (current?.state === 'live' && current.lifetime === request.lifetime))
      )
        setCloseError({
          ...request,
          message: 'Harness could not close this terminal. Try again.',
        });
    } finally {
      if (ownsRequest()) closeRequests.current.delete(tabId);
    }
  }

  useEffect(() => {
    if (!sessionMenuOpen) return;
    const closeOnOutsideClick = (event: MouseEvent): void => {
      if (!sessionMenuRef.current?.contains(event.target as Node)) {
        setSessionMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setSessionMenuOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [sessionMenuOpen]);

  useEffect(() => {
    setSessionMenuOpen(false);
  }, [workspaceId]);

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
  const activeRunTab = activeTab?.actionStatus ? activeTab : null;
  const isAutomatic = useLifecycleActivity(workspaceId);
  const lifecycleBusy = isAutomatic(activeRunTab?.actionId);
  const alreadyRunning = activeRunTab?.actionId
    ? runningAction(
        tabs,
        activeRunTab.actionId,
        activeRunTab.scriptName,
        activeRunTab.id,
      )
    : undefined;
  const startupRun = activeTab?.startupRun;

  // Give each workspace a ready-to-use shell the first time its terminal section is
  // mounted. This only reacts to workspace changes, so closing the last tab still leaves
  // the section empty until the user opens another terminal or revisits the workspace.
  useEffect(() => {
    if (!workspaceId) return;
    const existing = useTerminalStore.getState().tabsByWorkspace[workspaceId];
    if (!existing || existing.length === 0) openTab(workspaceId);
  }, [workspaceId, openTab]);

  if (!workspaceId) {
    return (
      <div
        className="flex h-full items-center justify-center p-6 text-sm text-fg-3"
        data-testid="terminal-empty"
      >
        Select a workspace to open a terminal.
      </div>
    );
  }

  return (
    <div
      className={`flex flex-col overflow-hidden border-0 bg-transparent outline-none ${collapsed ? '' : 'h-full'}`}
      data-testid="terminal-panel"
      data-collapsed={collapsed}
    >
      <div
        className="flex h-12 shrink-0 items-center gap-2 border-b border-border-1 bg-transparent px-3"
        data-testid="terminal-tabs"
        data-ui="terminal-session-bar"
      >
        <div
          className="flex min-w-0 items-center gap-1 overflow-x-auto"
          role="tablist"
          aria-label="Terminal sessions"
        >
          {tabs.map((tab) => {
            const active = tab.id === activeTabId;
            const isRun = Boolean(tab.actionId || tab.startupRun);
            return (
              <div
                key={tab.id}
                className={`flex h-8 shrink-0 items-center rounded-3 border transition-colors duration-fast ease-out ${
                  active
                    ? 'border-accent-border bg-accent-muted text-fg-1'
                    : 'border-transparent text-fg-2 hover:bg-bg-3 hover:text-fg-1'
                }`}
                data-active={active}
                data-terminal-kind={isRun ? 'run' : 'terminal'}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className="flex h-full max-w-40 items-center gap-2 whitespace-nowrap pl-3 pr-1.5 text-xs font-medium"
                  data-testid={`terminal-tab-${tab.id}`}
                  onClick={() => setActiveTab(workspaceId, tab.id)}
                >
                  {isRun ? (
                    <Play
                      className={`h-3.5 w-3.5 shrink-0 fill-current ${tab.actionStatus === 'running' || tab.startupRun?.runId ? 'text-success' : 'text-fg-3'}`}
                      data-testid="terminal-tab-icon-run"
                      aria-hidden="true"
                    />
                  ) : (
                    <SquareTerminal
                      className="h-3.5 w-3.5 shrink-0 text-fg-3"
                      data-testid="terminal-tab-icon-terminal"
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{tab.title}</span>
                </button>
                <button
                  type="button"
                  className="mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-1 text-fg-3 hover:bg-bg-4 hover:text-fg-1"
                  aria-label={`Close ${tab.title}`}
                  disabled={
                    !eligible ||
                    sessions.get(tab.id)?.state === 'opening' ||
                    tab.startupRun?.status === 'Starting…'
                  }
                  data-testid={`terminal-tab-close-${tab.id}`}
                  onClick={(event) => {
                    event.currentTarget.focus();
                    void requestCloseTab(workspaceId, tab);
                  }}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
        {tabs.length === 0 ? (
          <span className="min-w-0 flex-1 truncate text-xs text-fg-3">
            No terminals open.
          </span>
        ) : (
          <span className="min-w-0 flex-1" />
        )}
        <TerminalPanelActions
          workspaceId={workspaceId}
          onConfigureActions={onConfigureActions}
        />
        <IconButton
          label="New terminal"
          size="md"
          data-testid="terminal-new"
          onClick={() => openTab(workspaceId)}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </IconButton>
        <div className="relative" ref={sessionMenuRef}>
          <IconButton
            label="Terminal options"
            size="md"
            aria-haspopup="menu"
            aria-expanded={sessionMenuOpen}
            onClick={() => setSessionMenuOpen((open) => !open)}
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform ${sessionMenuOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </IconButton>
          {sessionMenuOpen ? (
            <div
              role="menu"
              aria-label="Terminal options"
              className="absolute right-0 top-full z-40 mt-1 w-48 rounded-3 border border-border-1 bg-surface-card p-1.5 shadow-3"
            >
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 rounded-2 px-2.5 py-2 text-left text-xs font-medium text-fg-1 hover:bg-bg-3"
                onClick={() => {
                  openTab(workspaceId);
                  setSessionMenuOpen(false);
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New local terminal
              </button>
            </div>
          ) : null}
        </div>
        {!embedded ? (
          <IconButton
            label={
              collapsed
                ? 'Expand terminal section'
                : 'Collapse terminal section'
            }
            size="sm"
            data-testid="terminal-collapse-toggle"
            aria-expanded={!collapsed}
            onClick={onToggleCollapsed}
          >
            {collapsed ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </IconButton>
        ) : null}
      </div>

      {pendingTab ? (
        <Dialog
          key={pendingTab.id}
          title="Close this terminal?"
          onClose={dismissClose}
          footer={
            <>
              <Button onClick={dismissClose}>Cancel</Button>
              <Button variant="danger" onClick={confirmClose}>
                Terminate
              </Button>
            </>
          }
        >
          Closing “{pendingTab.title}” will end its shell and may stop running
          processes.
        </Dialog>
      ) : null}
      {errorTab ? (
        <p role="alert" className="px-3 py-1 text-xs text-danger">
          {closeError?.message}
        </p>
      ) : null}
      {activeRunTab ? (
        <div
          className="flex h-10 shrink-0 items-center gap-1 border-b border-border-1 px-3"
          data-testid="terminal-run-toolbar"
        >
          <IconButton
            label="Rerun action"
            size="md"
            disabled={lifecycleBusy || Boolean(alreadyRunning)}
            onClick={() => dispatchTerminalControl(activeRunTab.id, 'rerun')}
          >
            <RotateCw className="h-4 w-4 text-success" aria-hidden="true" />
          </IconButton>
          <IconButton
            label="Stop action"
            size="md"
            disabled={activeRunTab.actionStatus !== 'running'}
            onClick={() => dispatchTerminalControl(activeRunTab.id, 'stop')}
          >
            <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          </IconButton>
          <span className="mx-1 h-5 w-px bg-border-1" aria-hidden="true" />
          <IconButton
            label="Clear output"
            size="md"
            onClick={() => dispatchTerminalControl(activeRunTab.id, 'clear')}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </IconButton>
          <span className="ml-1 truncate text-xs text-fg-3">
            {lifecycleBusy
              ? 'Running automatically'
              : alreadyRunning
                ? 'Running in another tab'
                : activeRunTab.actionStatus === 'running'
                  ? 'Running'
                  : activeRunTab.actionStatus === 'failed'
                    ? 'Failed to start'
                    : 'Finished'}
          </span>
        </div>
      ) : null}
      {startupRun && activeTab ? (
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border-1 px-3 text-xs text-fg-3">
          {startupRun.runId ? (
            <IconButton
              label="Stop script"
              size="md"
              onClick={() => {
                void stopStartupRun(workspaceId, startupRun.runId!).catch(() =>
                  setCloseError({
                    workspaceId,
                    tabId: activeTab.id,
                    message: 'Harness could not stop this script. Try again.',
                  }),
                );
              }}
            >
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            </IconButton>
          ) : null}
          <span>{startupRun.status}</span>
        </div>
      ) : null}

      {/* Keep surfaces mounted while collapsed so live shells survive expansion. */}
      <div
        className={`relative min-h-0 flex-1 border-0 outline-none ${collapsed ? 'hidden' : ''}`}
        data-testid="terminal-surfaces"
      >
        {tabs.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-fg-3">
            Open a terminal to get a shell in this workspace.
          </div>
        ) : (
          tabs.map((tab) =>
            tab.startupRun ? (
              <pre
                key={tab.id}
                aria-label={`${tab.title} output`}
                hidden={tab.id !== activeTabId}
                className="absolute inset-0 overflow-auto whitespace-pre-wrap bg-[var(--terminal-bg)] p-3 font-mono text-xs text-[var(--terminal-fg)]"
              >
                {tab.startupRun.output}
              </pre>
            ) : (
              <TerminalTab
                key={tab.id}
                workspaceId={workspaceId}
                tabId={tab.id}
                active={tab.id === activeTabId}
                actionId={tab.actionId}
              />
            ),
          )
        )}
      </div>
    </div>
  );
}
