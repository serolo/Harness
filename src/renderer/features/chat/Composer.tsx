// The chat composer: multiline prompt, mode selector (gated by harness capabilities),
// a minimal file-attach affordance, and a Send/Interrupt button tied to `isBusy`.

import {
  type DragEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUp,
  BookOpenText,
  Check,
  DollarSign,
  FileText,
  Folder,
  Gauge,
  Info,
  Map,
  MoreHorizontal,
  Plus,
  Star,
  X,
  Zap,
} from 'lucide-react';
import type {
  AgentMode,
  Attachment,
  HarnessId,
  ReasoningEffort,
  Usage,
} from '@shared/harness';
import type { SlashCommand } from '@shared/slash';
import type { WorkspaceDirectoryEntry } from '@shared/ipc';
import {
  expandSlashTemplate,
  matchSlashCommands,
  parseSlash,
} from '@shared/slash';
import { invoke } from '@renderer/ipc';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useHarnessStore } from '@renderer/stores/harness';
import { useComposerStore } from '@renderer/stores/composer';
import type { RenderedTurn } from '@renderer/stores/chat';
import { Textarea, Tooltip } from '@renderer/components/ui';
import { calculateTurnBilling, formatUsdMicros } from '@shared/billing';
import { AttachmentBar } from './AttachmentBar';
import { readModelPreferences } from '../settings/modelPreferences';
import {
  readChatModelSelection,
  writeChatModelSelection,
  type ChatModelSelection,
} from './chatModelSelection';
import {
  contextWindowTokensForModel,
  isOpenCodeConfigured,
  PROVIDER_MODEL_GROUPS,
  runtimeProviderModel,
  type ProviderModelGroup,
} from './modelCatalog';
import {
  CLAUDE_EFFORT_OPTIONS,
  CODEX_EFFORT_OPTIONS,
  type EffortOption,
} from './effortCatalog';
import {
  commandDescription,
  commandOrigin,
  commandPrefix,
  SlashCommandDetails,
} from './SlashCommandDetails';

export interface ComposerProps {
  isBusy: boolean;
  workspaceId?: string | null;
  contextId?: string;
  defaultModeRevision?: number;
  turns?: RenderedTurn[];
  initialHarness?: HarnessId;
  initialModel?: string;
  modelSelectionLocked?: boolean;
  disabled?: boolean;
  onSend: (
    prompt: string,
    attachments: Attachment[],
    mode: AgentMode,
    harness?: HarnessId,
    model?: string,
    effort?: ReasoningEffort,
    displayPrompt?: string,
  ) => void | Promise<void>;
  onInterrupt: () => void | Promise<void>;
  onForceInterrupt?: () => void | Promise<void>;
  onClear?: () => void | Promise<void>;
}

interface ContextStats {
  capacity?: number;
  status: 'pending' | 'estimated' | 'inputOnly' | 'reported';
  firstRequestInput?: number;
  used: number;
  input: number;
  output: number;
  messageCount: number;
  toolCount: number;
  compactionCount: number;
  latestCompaction?: {
    trigger: string;
    preTokens: number;
    postTokens: number;
  };
}

const MODEL_LABELS: Record<HarnessId, string> = {
  claude_code: 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
};

interface ComposerIssue {
  id: string;
  label: string;
}

function defaultModelIdForHarness(
  harness: HarnessId | undefined,
): string | undefined {
  return PROVIDER_MODEL_GROUPS.find((group) => group.harness === harness)
    ?.options[0]?.id;
}

function slashQuery(input: string): string | null {
  const match = /^\/([A-Za-z0-9_:-]*)$/.exec(input);
  return match?.[1] ?? null;
}

interface ActiveFileMention {
  start: number;
  end: number;
  directory: string;
  filter: string;
}

/** Resolve only the @ token touching the caret; completed mentions remain plain text. */
function activeFileMention(
  input: string,
  caret: number,
): ActiveFileMention | null {
  const prefix = input.slice(0, caret);
  const match = /(?:^|\s)@((?:\\.|[^\s@])*)$/.exec(prefix);
  if (!match) return null;
  const query = (match[1] ?? '').replace(/\\(.)/g, '$1');
  if (
    query.startsWith('/') ||
    query.split('/').some((segment) => segment === '.' || segment === '..')
  ) {
    return null;
  }
  const slash = query.lastIndexOf('/');
  let end = caret;
  while (end < input.length) {
    if (input[end] === '\\' && end + 1 < input.length) {
      end += 2;
      continue;
    }
    if (/\s/.test(input[end] ?? '')) break;
    end += 1;
  }
  return {
    start: match.index + (match[0].startsWith('@') ? 0 : 1),
    end,
    directory: slash < 0 ? '' : query.slice(0, slash),
    filter: slash < 0 ? query : query.slice(slash + 1),
  };
}

function encodeMentionPath(path: string): string {
  return path.replace(/([\\\s@])/g, '\\$1');
}

function commandMatchesText(command: SlashCommand, input: string): boolean {
  const invocation = `${commandPrefix(command)}${command.name}`;
  const trimmed = input.trim();
  return trimmed === invocation || trimmed.startsWith(`${invocation} `);
}

function skillArgumentHint(
  command: SlashCommand | null,
  input: string,
): string | null {
  if (command === null) return null;
  const hint = command.argumentHint?.trim();
  if (hint === undefined || hint === '') return null;
  const emptyInvocation = `${commandPrefix(command)}${command.name} `;
  return input === emptyInvocation ? hint : null;
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

function percent(value: number, capacity: number): string {
  if (capacity <= 0) return '0.0%';
  return `${((value / capacity) * 100).toFixed(1)}%`;
}

function estimatedTokens(value: unknown): number {
  let text: string;
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    text = String(value);
  }
  return Math.max(0, Math.ceil(text.length / 4));
}

function isEmptyUsage(usage: Usage | undefined): boolean {
  return usage?.inputTokens === 0 && !usage.outputTokens;
}

function contextStats(
  turns: readonly RenderedTurn[] | undefined,
  selectedModelId: string | undefined,
  selectedHarness: HarnessId | undefined,
): ContextStats {
  const source = turns ?? [];
  let status: ContextStats['status'] =
    selectedHarness === 'claude_code' ? 'pending' : 'reported';
  let firstRequestInput: number | undefined;
  let input = 0;
  let output = 0;
  let messageCount = 0;
  let toolCount = 0;
  let compactionCount = 0;
  let latestCompaction: ContextStats['latestCompaction'];
  let latestSnapshotModel: string | undefined;
  let hasProviderSnapshot = false;

  for (const turn of source) {
    const isClaude =
      turn.harness === 'claude_code' ||
      (turn.harness === undefined && turn.model?.startsWith('claude-'));
    if (turn.harness && !isClaude) firstRequestInput = undefined;
    let estimatedInput = 0;
    let estimatedOutput = 0;
    let contextUsage: Usage | undefined;
    let localCommand = isClaude && isEmptyUsage(turn.usage);
    for (const event of turn.events) {
      if (event.kind === 'user_message' || event.kind === 'text') {
        messageCount += 1;
      }
      if (event.kind === 'user_message') {
        estimatedInput += estimatedTokens(event.text);
      }
      if (event.kind === 'text') {
        estimatedOutput += estimatedTokens(event.delta);
      }
      if (event.kind === 'tool_use' || event.kind === 'tool_result') {
        toolCount += 1;
      }
      if (event.kind === 'tool_use') {
        estimatedOutput += estimatedTokens(event.input);
      }
      if (event.kind === 'tool_result') {
        estimatedInput += estimatedTokens(event.output);
      }
      if (event.kind === 'context_usage') {
        // Local Claude commands such as /context can emit a synthetic zero-usage
        // assistant message. It does not describe the conversation's footprint.
        if (isClaude && isEmptyUsage(event.usage)) {
          localCommand = true;
          continue;
        }
        if (event.usage.inputTokens == null) continue;
        contextUsage = event.usage;
        if ((isClaude || contextUsage.inputOnly) && contextUsage.inputTokens) {
          firstRequestInput ??= contextUsage.inputTokens;
        }
      }
      if (event.kind === 'context_compaction') {
        compactionCount += 1;
        latestCompaction = event;
        // A boundary supersedes any earlier request, including its output.
        contextUsage = { inputTokens: event.postTokens, outputTokens: 0 };
      }
    }
    if (localCommand && !contextUsage) continue;
    // Prefer the latest per-call snapshot. Claude's terminal usage adds every
    // request in the tool loop, while older histories may have only a total.
    const usage = contextUsage ?? turn.usage;
    if (usage?.inputTokens != null) {
      input = usage.inputTokens;
      output = usage.inputOnly ? 0 : (usage.outputTokens ?? estimatedOutput);
      latestSnapshotModel = turn.model;
      hasProviderSnapshot = true;
      status = usage.inputOnly ? 'inputOnly' : 'reported';
    } else {
      // No provider snapshot yet (normally the live turn). Roll the preceding model
      // output into the next request's input, then add only this turn's new material.
      input += output + estimatedInput;
      output = turn.usage?.outputTokens ?? estimatedOutput;
      status = isClaude && input + output === 0 ? 'pending' : 'estimated';
    }
  }

  // Provider snapshots belong to the model that produced their turn. Once one exists,
  // using the current selection could silently apply a different model's capacity.
  const capacity = contextWindowTokensForModel(
    hasProviderSnapshot ? latestSnapshotModel : selectedModelId,
  );

  return {
    capacity,
    status,
    firstRequestInput,
    used: input + output,
    input,
    output,
    messageCount,
    toolCount,
    compactionCount,
    latestCompaction,
  };
}

function ContextIndicator({
  stats,
}: {
  stats: ContextStats;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const indicatorRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const [popoverPosition, setPopoverPosition] = useState({
    bottom: 0,
    left: 0,
  });
  const capacity = stats.capacity;
  const hasKnownCapacity = capacity !== undefined;
  const pending = stats.status === 'pending';
  const estimatePrefix = stats.status === 'estimated' ? '≈' : '';
  const usageLabel = pending ? '—' : estimatePrefix + compactNumber(stats.used);
  const formatShare = (count: number): string => {
    if (pending) return '—';
    return hasKnownCapacity ? percent(count, capacity) : compactNumber(count);
  };
  const usedPct = hasKnownCapacity ? stats.used / capacity : 0;
  const free = hasKnownCapacity
    ? Math.max(capacity - stats.used, 0)
    : undefined;

  const cancelHoverClose = (): void => {
    if (hoverCloseTimerRef.current === null) return;
    window.clearTimeout(hoverCloseTimerRef.current);
    hoverCloseTimerRef.current = null;
  };

  const scheduleHoverClose = (): void => {
    cancelHoverClose();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = null;
      setOpen(false);
    }, 100);
  };

  useEffect(
    () => () => {
      cancelHoverClose();
    },
    [],
  );

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent): void {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (indicatorRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    }

    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;

    function positionPopover(): void {
      const rect = indicatorRef.current?.getBoundingClientRect();
      if (!rect) return;
      const margin = 16;
      const width = 320;
      setPopoverPosition({
        bottom: window.innerHeight - rect.top + 10,
        left: Math.max(
          margin,
          Math.min(rect.left, window.innerWidth - width - margin),
        ),
      });
    }

    positionPopover();
    window.addEventListener('resize', positionPopover);
    window.addEventListener('scroll', positionPopover, true);
    return () => {
      window.removeEventListener('resize', positionPopover);
      window.removeEventListener('scroll', positionPopover, true);
    };
  }, [open]);

  return (
    <div className="relative" ref={indicatorRef}>
      <button
        type="button"
        className={`flex h-9 items-center gap-2 rounded-2 px-2 text-sm font-medium transition-colors duration-fast ease-out ${
          open ? 'bg-bg-3 text-fg-1' : 'text-fg-3 hover:bg-bg-3 hover:text-fg-1'
        }`}
        data-testid="composer-context"
        aria-label="Context usage"
        aria-expanded={open}
        onMouseEnter={() => {
          cancelHoverClose();
          setOpen(true);
        }}
        onMouseLeave={scheduleHoverClose}
        onClick={() => setOpen((value) => !value)}
      >
        <BookOpenText className="h-5 w-5" aria-hidden />
        <span className="hidden tabular-nums sm:inline">{usageLabel}</span>
        {hasKnownCapacity && !pending ? (
          <span
            className="h-1.5 w-12 overflow-hidden rounded-full bg-bg-4"
            aria-hidden
          >
            <span
              className="block h-full rounded-full bg-fg-2"
              style={{
                width: `${Math.max(4, Math.min(100, usedPct * 100))}%`,
              }}
            />
          </span>
        ) : null}
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              className="fixed z-[1000] w-[320px] overflow-y-auto rounded-4 border border-border-1 bg-surface-panel p-4 shadow-4"
              style={{
                ...popoverPosition,
                maxHeight: `calc(100vh - ${popoverPosition.bottom + 16}px)`,
              }}
              data-testid="composer-context-popover"
              onMouseEnter={cancelHoverClose}
              onMouseLeave={() => {
                cancelHoverClose();
                setOpen(false);
              }}
            >
              <div className="flex items-center justify-between gap-4">
                <div className="text-lg font-semibold text-fg-1">Context</div>
                <div className="font-mono text-base text-fg-3">
                  {usageLabel}
                  {hasKnownCapacity ? `/${compactNumber(capacity)}` : null}
                </div>
              </div>
              {pending ? (
                <p className="mt-3 text-sm text-fg-3">
                  Claude reports context usage when the first request starts.
                </p>
              ) : hasKnownCapacity ? (
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-bg-4">
                  <div
                    className="h-full rounded-full bg-fg-1"
                    style={{ width: `${Math.min(100, usedPct * 100)}%` }}
                  />
                </div>
              ) : (
                <div className="mt-3 text-sm text-fg-3">Capacity unknown</div>
              )}
              {stats.status === 'estimated' ? (
                <p className="mt-3 text-sm text-fg-3">
                  Estimated from visible messages and tools until the provider
                  reports usage.
                </p>
              ) : null}
              <div className="mt-4 border-t border-border-1 pt-3">
                {hasKnownCapacity && free !== undefined && !pending ? (
                  <div className="flex items-center justify-between py-1 text-sm">
                    <span className="text-fg-3">Free space</span>
                    <span className="font-mono text-fg-3">
                      {percent(free, capacity)}
                    </span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between py-1 text-sm">
                  <span className="text-fg-3">Input tokens</span>
                  <span className="font-mono text-fg-3">
                    {formatShare(stats.input)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1 text-sm">
                  <span className="text-fg-3">Output tokens</span>
                  <span className="font-mono text-fg-3">
                    {stats.status === 'inputOnly'
                      ? '—'
                      : formatShare(stats.output)}
                  </span>
                </div>
                {stats.firstRequestInput !== undefined ? (
                  <div className="my-2 border-y border-border-1 py-2">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-fg-3">First request input</span>
                      <span className="font-mono text-fg-1">
                        {stats.firstRequestInput.toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-5 text-fg-3">
                      Claude counts your prompt, tools and loaded rules,
                      including cached input. Auto-compaction can happen before
                      the model reaches capacity.
                    </p>
                  </div>
                ) : null}
                <div className="flex items-center justify-between py-1 text-sm">
                  <span className="text-fg-3">Messages</span>
                  <span className="font-mono text-fg-3">
                    {stats.messageCount.toLocaleString()}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1 text-sm">
                  <span className="text-fg-3">Tool events</span>
                  <span className="font-mono text-fg-3">
                    {stats.toolCount.toLocaleString()}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1 text-sm">
                  <span className="text-fg-3">Compactions</span>
                  <span className="font-mono text-fg-3">
                    {stats.compactionCount.toLocaleString()}
                    {stats.latestCompaction
                      ? ` · ${compactNumber(stats.latestCompaction.preTokens)} → ${compactNumber(stats.latestCompaction.postTokens)}`
                      : null}
                  </span>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function CostIndicator({
  turns,
}: {
  turns: RenderedTurn[];
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const [popoverPosition, setPopoverPosition] = useState({
    bottom: 0,
    left: 0,
  });
  const cost = summarizeTurnCosts(turns);

  const cancelHoverClose = (): void => {
    if (hoverCloseTimerRef.current === null) return;
    window.clearTimeout(hoverCloseTimerRef.current);
    hoverCloseTimerRef.current = null;
  };

  const scheduleHoverClose = (): void => {
    cancelHoverClose();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = null;
      setOpen(false);
    }, 100);
  };

  useEffect(
    () => () => {
      cancelHoverClose();
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent): void {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    }
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    function positionPopover(): void {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const margin = 16;
      const width = 320;
      setPopoverPosition({
        bottom: window.innerHeight - rect.top + 10,
        left: Math.max(
          margin,
          Math.min(rect.left, window.innerWidth - width - margin),
        ),
      });
    }
    positionPopover();
    window.addEventListener('resize', positionPopover);
    return () => window.removeEventListener('resize', positionPopover);
  }, [open]);

  return (
    <div className="relative shrink-0" ref={triggerRef}>
      <button
        type="button"
        className={`flex h-9 items-center gap-1 rounded-2 px-2 text-sm font-medium tabular-nums transition-colors duration-fast ease-out ${
          open ? 'bg-bg-3 text-fg-1' : 'text-fg-3 hover:bg-bg-3 hover:text-fg-1'
        }`}
        data-testid="composer-cost"
        aria-label="Estimated API cost"
        aria-expanded={open}
        onMouseEnter={() => {
          cancelHoverClose();
          setOpen(true);
        }}
        onMouseLeave={scheduleHoverClose}
        onClick={() => setOpen((value) => !value)}
      >
        <DollarSign className="h-5 w-5" aria-hidden />
        <span className="hidden sm:inline">
          {formatUsdMicros(cost.totalCostMicros)}
        </span>
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              className="fixed z-[1000] w-[320px] rounded-4 border border-border-1 bg-surface-panel p-4 shadow-4"
              style={popoverPosition}
              data-testid="composer-cost-popover"
              onMouseEnter={cancelHoverClose}
              onMouseLeave={() => {
                cancelHoverClose();
                setOpen(false);
              }}
            >
              <div className="text-lg font-semibold text-fg-1">
                Estimated API cost
              </div>
              <div className="mt-1 font-mono text-2xl text-fg-1">
                {formatUsdMicros(cost.totalCostMicros)}
              </div>
              <div className="mt-4 border-t border-border-1 pt-3 text-sm">
                <div className="flex justify-between py-1">
                  <span className="text-fg-3">Priced turns</span>
                  <span className="text-fg-1">{cost.pricedTurns}</span>
                </div>
                {cost.liveEstimatedTurns > 0 ? (
                  <div className="flex justify-between py-1">
                    <span className="text-fg-3">Live estimates</span>
                    <span className="text-fg-1">{cost.liveEstimatedTurns}</span>
                  </div>
                ) : null}
                <div className="flex justify-between py-1">
                  <span className="text-fg-3">Unpriced turns</span>
                  <span className="text-fg-1">{cost.unpricedTurns}</span>
                </div>
              </div>
              <p className="mt-3 text-xs leading-5 text-fg-3">
                Provider API list-price estimate. Subscription plans may not be
                billed per turn.
              </p>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function liveTurnCostMicros(turn: RenderedTurn): number | undefined {
  if (turn.costMicros !== undefined) return turn.costMicros;
  if (turn.status !== 'streaming' || !turn.harness || !turn.model) {
    return undefined;
  }

  let total = 0;
  let checkpointCount = 0;
  for (const event of turn.events) {
    if (event.kind !== 'context_usage' || event.usage.inputOnly) continue;
    const billing = calculateTurnBilling(turn.harness, turn.model, event.usage);
    if (billing === null) continue;
    total += billing.costMicros;
    checkpointCount += 1;
  }
  return checkpointCount > 0 ? total : undefined;
}

function summarizeTurnCosts(turns: readonly RenderedTurn[]): {
  totalCostMicros: number;
  pricedTurns: number;
  liveEstimatedTurns: number;
  unpricedTurns: number;
} {
  let totalCostMicros = 0;
  let pricedTurns = 0;
  let liveEstimatedTurns = 0;
  for (const turn of turns) {
    const costMicros = liveTurnCostMicros(turn);
    if (costMicros === undefined) continue;
    totalCostMicros += costMicros;
    if (turn.costMicros !== undefined) pricedTurns += 1;
    else liveEstimatedTurns += 1;
  }
  return {
    totalCostMicros,
    pricedTurns,
    liveEstimatedTurns,
    unpricedTurns: turns.length - pricedTurns - liveEstimatedTurns,
  };
}

export function Composer({
  isBusy,
  workspaceId,
  contextId,
  defaultModeRevision = 0,
  turns,
  initialHarness,
  initialModel,
  modelSelectionLocked = false,
  disabled,
  onSend,
  onInterrupt,
  onForceInterrupt,
  onClear,
}: ComposerProps): React.JSX.Element {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<AgentMode>('default');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [slashCommands, setSlashCommands] = useState<SlashCommand[]>([]);
  const [slashLoading, setSlashLoading] = useState(false);
  const [slashActive, setSlashActive] = useState(0);
  const [caret, setCaret] = useState(0);
  const [mentionEntries, setMentionEntries] = useState<
    WorkspaceDirectoryEntry[]
  >([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [mentionError, setMentionError] = useState<string | null>(null);
  const [mentionLoadedKey, setMentionLoadedKey] = useState<string | null>(null);
  const [mentionActive, setMentionActive] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [modelSwitchNotice, setModelSwitchNotice] = useState(false);
  const [modelTrial, setModelTrial] = useState<
    | (ChatModelSelection & {
        key: string;
        notice?: string;
        selectedAtTurn?: string;
      })
    | null
  >(null);
  const [effortOpen, setEffortOpen] = useState(false);
  const [effort, setEffort] = useState<EffortOption>(CLAUDE_EFFORT_OPTIONS[2]);
  const [plusOpen, setPlusOpen] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [stopPhase, setStopPhase] = useState<'idle' | 'stopping' | 'force'>(
    'idle',
  );
  const [plusPanel, setPlusPanel] = useState<'root' | 'issue' | 'workspaces'>(
    'root',
  );

  useEffect(() => {
    if (!isBusy) setStopPhase('idle');
  }, [isBusy]);

  useEffect(() => {
    if (stopPhase !== 'stopping' || !isBusy) return;
    const timer = window.setTimeout(() => setStopPhase('force'), 5_000);
    return () => window.clearTimeout(timer);
  }, [isBusy, stopPhase]);

  const stop = (): void => {
    if (stopPhase === 'force') {
      void (onForceInterrupt?.() ?? onInterrupt());
      return;
    }
    if (stopPhase !== 'idle') return;
    setStopPhase('stopping');
    setQueued(null);
    void onInterrupt();
  };
  const [issueOptions, setIssueOptions] = useState<ComposerIssue[]>([]);
  const [modelSelections, setModelSelections] = useState<
    Record<string, ChatModelSelection & { selectedAtTurn?: string }>
  >({});
  const modelPickerRef = useRef<HTMLDivElement>(null);
  const effortPickerRef = useRef<HTMLDivElement>(null);
  const plusPickerRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const mentionListboxId = useId();
  const slashListboxId = useId();
  const slashOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const dragDepthRef = useRef(0);
  const sentTextHistoryRef = useRef<string[]>([]);
  const sentTextHistoryIndexRef = useRef(-1);
  const preHistoryDraftRef = useRef('');
  const selectedSlashCommandRef = useRef<SlashCommand | null>(null);
  const slashRequestRef = useRef(0);
  const slashWasOpenRef = useRef(false);
  const activeDraftContextRef = useRef<string | null>(null);
  const activeModeContextRef = useRef<string | null>(null);
  const modesByContextRef = useRef<Record<string, AgentMode>>({});
  const draftsByContextRef = useRef<
    Record<
      string,
      {
        text: string;
        attachments: Attachment[];
      }
    >
  >({});

  // The composer always targets the currently selected workspace (its host
  // <ChatPanel> is rendered with `workspaceId={selectedWorkspaceId}`), so read the
  // id straight from the store for the one-time pending-prompt hand-off.
  const storeSelectedWorkspaceId = useWorkspacesStore(
    (s) => s.selectedWorkspaceId,
  );
  const selectedWorkspaceId = workspaceId ?? storeSelectedWorkspaceId;
  const selectedWorkspace = useWorkspacesStore((s) =>
    selectedWorkspaceId === null
      ? undefined
      : s.workspaces.find((w) => w.id === selectedWorkspaceId),
  );
  const workspaces = useWorkspacesStore((s) => s.workspaces);
  const takePendingPrompt = useComposerStore((s) => s.takePendingPrompt);
  const takePendingPromptForContext = useComposerStore(
    (s) => s.takePendingPromptForContext,
  );
  const takePendingModelTrial = useComposerStore(
    (s) => s.takePendingModelTrial,
  );
  const setActiveComposerContext = useComposerStore((s) => s.setActiveContext);
  const pendingPrompt = useComposerStore((state) =>
    selectedWorkspaceId === null
      ? undefined
      : state.pendingPromptByWorkspace[selectedWorkspaceId],
  );
  const pendingModelTrial = useComposerStore((state) =>
    selectedWorkspaceId === null
      ? undefined
      : state.pendingModelTrialByWorkspace[selectedWorkspaceId],
  );
  const loadHarnesses = useHarnessStore((s) => s.load);
  const harnessInfoById = useHarnessStore((s) => s.infoById);

  useEffect(() => {
    if (selectedWorkspaceId === null) return;
    setActiveComposerContext(selectedWorkspaceId, contextId);
    return () => setActiveComposerContext(selectedWorkspaceId, undefined);
  }, [contextId, selectedWorkspaceId, setActiveComposerContext]);

  // Persist edits against the workspace that supplied the currently displayed draft.
  // This effect intentionally runs before the workspace-switch effect below: during a
  // switch render, it captures the outgoing values before that effect loads the incoming
  // workspace's cached draft.
  useEffect(() => {
    const context = activeDraftContextRef.current;
    if (context === null) return;
    draftsByContextRef.current[context] = {
      text,
      attachments,
    };
  }, [text, attachments, contextId, selectedWorkspaceId]);

  // Plan mode is an explicit choice for one chat context, not a workspace-wide
  // default. Capture the outgoing context before loading the destination so an
  // existing context restores its choice without seeding newly created contexts.
  useEffect(() => {
    const context = activeModeContextRef.current;
    if (context === null) return;
    modesByContextRef.current[context] = mode;
  }, [contextId, mode, selectedWorkspaceId]);

  useEffect(() => {
    const context =
      selectedWorkspaceId === null || contextId === undefined
        ? null
        : `${selectedWorkspaceId}\u0000${contextId}`;
    activeModeContextRef.current = context;
    setMode(
      context === null
        ? 'default'
        : (modesByContextRef.current[context] ?? 'default'),
    );
  }, [contextId, selectedWorkspaceId]);

  useEffect(() => {
    // Approval originates in Transcript, outside this component. Reset the cache too so
    // returning to the approved context cannot restore its now-stale plan choice.
    const context = activeModeContextRef.current;
    if (context !== null) modesByContextRef.current[context] = 'default';
    setMode('default');
  }, [defaultModeRevision]);

  // Composer state belongs to one workspace+chat context. The component itself survives
  // tab navigation, so swap in the destination context's cached draft and close transient UI. A
  // one-time seeded prompt (e.g. "From issue") takes precedence over cached text.
  useEffect(() => {
    const draftContext =
      selectedWorkspaceId === null
        ? null
        : `${selectedWorkspaceId}\u0000${contextId ?? ''}`;
    const cached =
      draftContext === null
        ? undefined
        : draftsByContextRef.current[draftContext];
    activeDraftContextRef.current = draftContext;

    setText(cached?.text ?? '');
    setAttachments(cached?.attachments ?? []);
    setSlashActive(0);
    setCaret(0);
    setMentionEntries([]);
    setMentionLoading(false);
    setMentionError(null);
    setMentionLoadedKey(null);
    setMentionActive(0);
    setMentionDismissed(false);
    setModelOpen(false);
    setEffortOpen(false);
    setPlusOpen(false);
    setPlusPanel('root');
    setIssueOptions([]);
    setIsDraggingFiles(false);
    dragDepthRef.current = 0;

    if (selectedWorkspaceId === null) return;
    const pending =
      contextId === undefined
        ? undefined
        : takePendingPromptForContext(contextId);
    const workspacePending =
      pending === undefined
        ? takePendingPrompt(selectedWorkspaceId)
        : undefined;
    const seededPrompt = pending ?? workspacePending;
    if (seededPrompt !== undefined && seededPrompt !== '') {
      setText(seededPrompt);
    }
  }, [
    contextId,
    selectedWorkspaceId,
    takePendingPrompt,
    takePendingPromptForContext,
  ]);

  // Cross-feature prompt hand-offs can also target the workspace already on screen
  // (for example, Skills -> Create with agent). Observe the pending value so the
  // composer updates immediately instead of waiting for a workspace/tab switch.
  useEffect(() => {
    if (selectedWorkspaceId === null || pendingPrompt === undefined) return;
    const next = takePendingPrompt(selectedWorkspaceId);
    if (next === undefined || next === '') return;
    setText(next);
    setCaret(next.length);
    window.requestAnimationFrame(() =>
      composerRef.current?.querySelector('textarea')?.focus(),
    );
  }, [pendingPrompt, selectedWorkspaceId, takePendingPrompt]);

  useEffect(() => {
    void loadHarnesses();
  }, [loadHarnesses]);

  useEffect(() => {
    setModelSwitchNotice(false);
  }, [contextId, selectedWorkspaceId]);

  useEffect(() => {
    sentTextHistoryRef.current = [];
    sentTextHistoryIndexRef.current = -1;
    preHistoryDraftRef.current = '';
  }, [contextId, selectedWorkspaceId]);

  useEffect(() => {
    const persisted = (turns ?? []).flatMap((turn) =>
      turn.events.flatMap((event) =>
        event.kind === 'user_message' ? [event.text] : [],
      ),
    );
    const current = sentTextHistoryRef.current;
    const currentIsPersistedPrefix = current.every(
      (entry, index) => persisted[index] === entry,
    );
    if (
      persisted.length > 0 &&
      (current.length === 0 ||
        (persisted.length > current.length && currentIsPersistedPrefix))
    ) {
      sentTextHistoryRef.current = persisted;
    }
  }, [turns]);

  useEffect(() => {
    if (!modelSwitchNotice) return;
    const timeout = window.setTimeout(() => setModelSwitchNotice(false), 5_000);
    return () => window.clearTimeout(timeout);
  }, [modelSwitchNotice]);

  const modelSelectionKey =
    selectedWorkspaceId !== null
      ? `harness:chat-model:${JSON.stringify([selectedWorkspaceId, contextId ?? null])}`
      : null;
  const savedModelSelection = useMemo(
    () =>
      modelSelectionKey === null
        ? undefined
        : readChatModelSelection(modelSelectionKey),
    [modelSelectionKey],
  );
  const { defaultSelection, defaultEffort } = useMemo(() => {
    const preferences = readModelPreferences();
    const preferred = PROVIDER_MODEL_GROUPS.flatMap(
      (group) => group.options,
    ).find(
      (option) =>
        option.id === preferences.defaultModel ||
        option.model === preferences.defaultModel,
    );
    return {
      defaultSelection: {
        harness: preferred?.harness ?? selectedWorkspace?.harness,
        model:
          preferred?.id ?? defaultModelIdForHarness(selectedWorkspace?.harness),
      },
      defaultEffort: preferences.defaultEffort,
    };
  }, [modelSelectionKey, selectedWorkspace?.harness]);
  const contextSelection =
    initialHarness === undefined
      ? undefined
      : {
          harness: initialHarness,
          model:
            PROVIDER_MODEL_GROUPS.flatMap((group) => group.options).find(
              (option) =>
                option.harness === initialHarness &&
                (option.id === initialModel || option.model === initialModel),
            )?.id ??
            initialModel ??
            defaultModelIdForHarness(initialHarness),
        };
  const latest = turns?.at(-1);
  const activeModelTrial =
    modelTrial?.key === modelSelectionKey &&
    modelTrial?.selectedAtTurn === latest?.turnId
      ? modelTrial
      : null;
  const coachTrialNotice = activeModelTrial?.notice;
  // A saved picker preference can predate an external CLI turn. Only
  // allow a different provider when explicitly selected for this turn.
  const chosen =
    modelSelectionKey === null ? undefined : modelSelections[modelSelectionKey];
  const preference = chosen ?? savedModelSelection;
  const staleProvider =
    latest?.sessionId &&
    latest.harness &&
    preference?.harness !== latest.harness &&
    chosen?.selectedAtTurn !== latest.turnId;
  const { harness: selectedHarness, model: selectedProviderModel } =
    (modelSelectionLocked ? contextSelection : undefined) ??
    activeModelTrial ??
    (staleProvider ? undefined : preference) ??
    contextSelection ??
    defaultSelection;

  function rememberModelSelection(selection: ChatModelSelection): void {
    if (modelSelectionKey === null) return;
    setModelSelections((previous) => ({
      ...previous,
      [modelSelectionKey]: { ...selection, selectedAtTurn: latest?.turnId },
    }));
    writeChatModelSelection(modelSelectionKey, selection);
  }

  useEffect(() => {
    const preferredEffort = (
      selectedHarness === 'codex' ? CODEX_EFFORT_OPTIONS : CLAUDE_EFFORT_OPTIONS
    ).find((option) => option.id === defaultEffort);
    if (preferredEffort) setEffort(preferredEffort);
  }, [modelSelectionKey, defaultEffort, selectedHarness]);

  const selectedModel = selectedHarness ?? selectedWorkspace?.harness;
  const effortOptions =
    selectedModel === 'codex' ? CODEX_EFFORT_OPTIONS : CLAUDE_EFFORT_OPTIONS;

  const refreshSlashCommands = useCallback(async (): Promise<void> => {
    const request = ++slashRequestRef.current;
    setSlashLoading(true);
    try {
      const commands = await invoke('slash:list', {
        workspaceId: selectedWorkspaceId ?? undefined,
        harness: selectedModel,
      });
      if (request === slashRequestRef.current) {
        setSlashCommands(Array.isArray(commands) ? commands : []);
      }
    } catch {
      if (request === slashRequestRef.current) setSlashCommands([]);
    } finally {
      if (request === slashRequestRef.current) setSlashLoading(false);
    }
  }, [selectedWorkspaceId, selectedModel]);

  useEffect(() => {
    if (contextId === undefined) {
      setSlashCommands([]);
      return;
    }
    void refreshSlashCommands();
    return () => {
      slashRequestRef.current += 1;
    };
  }, [contextId, refreshSlashCommands]);

  const slashInputOpen = slashQuery(text) !== null;
  useEffect(() => {
    if (slashInputOpen && !slashWasOpenRef.current) {
      void refreshSlashCommands();
    }
    slashWasOpenRef.current = slashInputOpen;
  }, [refreshSlashCommands, slashInputOpen]);

  const harnessOptions = useMemo(() => {
    const loaded = Object.values(harnessInfoById);
    const runnable = loaded.filter(
      (info) => info.detect.installed && info.detect.authenticated,
    );
    const options = runnable.length > 0 ? runnable : loaded;
    if (
      selectedModel !== undefined &&
      !options.some((info) => info.id === selectedModel)
    ) {
      return [
        {
          id: selectedModel,
          capabilities: {
            supportsResume: false,
            supportsMcp: false,
            supportsPlanMode: false,
            rawTerminalFallback: false,
          },
          detect: { installed: true, authenticated: true },
        },
        ...options,
      ];
    }
    return options;
  }, [harnessInfoById, selectedModel]);
  const selectedHarnessInfo =
    selectedModel === undefined ? undefined : harnessInfoById[selectedModel];
  const availableHarnessIds = new Set(harnessOptions.map((info) => info.id));
  const modeledHarnessIds = new Set(
    PROVIDER_MODEL_GROUPS.flatMap((group) =>
      group.harness === undefined ? [] : [group.harness],
    ),
  );
  const modelGroups = PROVIDER_MODEL_GROUPS.filter(
    (group) =>
      (group.id !== 'opencode' || isOpenCodeConfigured()) &&
      (group.harness === undefined ||
        availableHarnessIds.has(group.harness) ||
        group.harness === selectedModel),
  ).concat(
    harnessOptions
      .filter((info) => !modeledHarnessIds.has(info.id))
      .map((info): ProviderModelGroup => ({
        id: info.id,
        label: MODEL_LABELS[info.id],
        harness: info.id,
        options: [
          {
            id: `${info.id}-default`,
            label: MODEL_LABELS[info.id],
            harness: info.id,
          },
        ],
      })),
  );

  useEffect(() => {
    if (
      pendingModelTrial === undefined ||
      modelSelectionKey === null ||
      selectedWorkspaceId === null ||
      contextId === undefined ||
      pendingModelTrial.contextId !== contextId ||
      isBusy ||
      modelSelectionLocked ||
      text.trim() !== '' ||
      attachments.length > 0
    ) {
      return;
    }
    const option = PROVIDER_MODEL_GROUPS.flatMap((group) => group.options).find(
      (candidate) =>
        candidate.harness === pendingModelTrial.harness &&
        (candidate.id === pendingModelTrial.model ||
          candidate.model === pendingModelTrial.model),
    );
    const harness = harnessInfoById[pendingModelTrial.harness];
    if (
      option === undefined ||
      harness === undefined ||
      !harness.detect.installed ||
      !harness.detect.authenticated
    ) {
      return;
    }
    const trial = takePendingModelTrial(selectedWorkspaceId);
    if (trial === undefined) return;
    setModelTrial({
      key: modelSelectionKey,
      selectedAtTurn: latest?.turnId,
      harness: trial.harness,
      model: option.id,
      notice: `${option.label} is selected for this next unsent turn only. Saved defaults are unchanged.`,
    });
    window.requestAnimationFrame(() =>
      composerRef.current?.querySelector('textarea')?.focus(),
    );
  }, [
    attachments.length,
    contextId,
    harnessInfoById,
    isBusy,
    latest?.turnId,
    modelSelectionLocked,
    modelSelectionKey,
    pendingModelTrial,
    selectedWorkspaceId,
    takePendingModelTrial,
    text,
  ]);
  const selectedProviderModelOption = modelGroups
    .flatMap((group) => group.options)
    .find((option) => option.id === selectedProviderModel);
  const selectedModelLabel =
    selectedProviderModelOption?.label ??
    (selectedModel ? MODEL_LABELS[selectedModel] : 'Default');
  const context = useMemo(
    () => contextStats(turns, selectedProviderModelOption?.id, selectedModel),
    [turns, selectedProviderModelOption?.id, selectedModel],
  );
  const totalCostMicros = useMemo(
    () => summarizeTurnCosts(turns ?? []).totalCostMicros,
    [turns],
  );
  const supportsPlan =
    selectedHarnessInfo?.capabilities.supportsPlanMode ?? true;
  const canSend = !isBusy && !disabled && text.trim().length > 0;
  const activeSlashQuery = slashQuery(text);
  const slashMatches = useMemo(
    () =>
      activeSlashQuery === null
        ? []
        : matchSlashCommands(activeSlashQuery, slashCommands),
    [activeSlashQuery, slashCommands],
  );
  const slashOpen = activeSlashQuery !== null;
  const selectedSlashCommand = selectedSlashCommandRef.current;
  const selectedSlashCommandActive =
    selectedSlashCommand !== null &&
    commandMatchesText(selectedSlashCommand, text);
  const argumentHint = skillArgumentHint(selectedSlashCommand, text);
  const mention = activeFileMention(text, caret);
  const mentionOpen =
    !mentionDismissed &&
    mention !== null &&
    selectedWorkspaceId !== null &&
    activeDraftContextRef.current ===
      `${selectedWorkspaceId}\u0000${contextId ?? ''}`;
  const mentionDirectoryKey =
    mention === null || selectedWorkspaceId === null
      ? null
      : `${selectedWorkspaceId}\u0000${mention.directory}`;
  const mentionResultsReady =
    mentionDirectoryKey !== null && mentionLoadedKey === mentionDirectoryKey;
  const mentionMatches = useMemo(() => {
    if (!mentionOpen || mention === null || !mentionResultsReady) return [];
    const query = mention.filter.toLocaleLowerCase();
    return mentionEntries.filter(
      (entry) =>
        entry.kind !== 'symlink' &&
        entry.name.toLocaleLowerCase().includes(query),
    );
  }, [mention, mentionEntries, mentionOpen, mentionResultsReady]);

  useEffect(() => {
    setSlashActive(0);
  }, [activeSlashQuery]);

  useEffect(() => {
    setMentionActive(0);
  }, [mention?.directory, mention?.filter]);

  useEffect(() => {
    if (!mentionOpen || mention === null || selectedWorkspaceId === null) {
      setMentionLoading(false);
      return;
    }
    let alive = true;
    const loadedKey = `${selectedWorkspaceId}\u0000${mention.directory}`;
    setMentionLoading(true);
    setMentionError(null);
    setMentionLoadedKey(null);
    void invoke('workspace:listDirectory', {
      workspaceId: selectedWorkspaceId,
      path: mention.directory,
    })
      .then((entries) => {
        if (alive) {
          setMentionEntries(entries);
          setMentionLoadedKey(loadedKey);
        }
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setMentionEntries([]);
        setMentionLoadedKey(loadedKey);
        setMentionError(
          error instanceof Error ? error.message : 'Unable to list files',
        );
      })
      .finally(() => {
        if (alive) setMentionLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [mention?.directory, mentionOpen, selectedWorkspaceId]);

  useEffect(() => {
    if (!effortOptions.some((option) => option.id === effort.id)) {
      setEffort(effortOptions[2]);
    }
  }, [effort.id, effortOptions]);

  useEffect(() => {
    if (!supportsPlan && mode === 'plan') {
      setMode('default');
    }
  }, [mode, supportsPlan]);

  useEffect(() => {
    if (!modelOpen) return;

    function handlePointerDown(event: PointerEvent): void {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (modelPickerRef.current?.contains(target)) return;
      setModelOpen(false);
    }

    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [modelOpen]);

  useEffect(() => {
    if (!effortOpen) return;

    function handlePointerDown(event: PointerEvent): void {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (effortPickerRef.current?.contains(target)) return;
      setEffortOpen(false);
    }

    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [effortOpen]);

  useEffect(() => {
    if (!plusOpen) return;

    function handlePointerDown(event: PointerEvent): void {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (plusPickerRef.current?.contains(target)) return;
      setPlusOpen(false);
      setPlusPanel('root');
    }

    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [plusOpen]);

  // Providers own one live turn per manual chat. Wait for its terminal event,
  // not the interrupt acknowledgement, before using the normal send path.
  const [queued, setQueued] = useState<{
    workspace: typeof selectedWorkspaceId;
    context: string;
    turn: string;
    draft: string;
    files: Attachment[];
    interrupt: boolean;
  } | null>(null);
  const [finishingId, setFinishingId] = useState<string | null>(null);
  const [finishError, setFinishError] = useState<string | null>(null);
  const canFinish =
    isBusy &&
    !queued &&
    stopPhase === 'idle' &&
    selectedWorkspaceId &&
    contextId &&
    !contextId.startsWith('task:') &&
    latest?.status === 'streaming' &&
    !latest.turnId.startsWith('pending:') &&
    latest.events.some((e) => e.kind === 'text' && e.delta.trim());
  async function finishTurn(): Promise<void> {
    if (
      !canFinish ||
      !selectedWorkspaceId ||
      !contextId ||
      !latest ||
      finishingId === latest.turnId
    )
      return;
    if (
      !window.confirm(
        'Finish this turn and keep the reply as completed? This stops the agent and may stop servers or other work it started. Only finish if you have the answer you need.',
      )
    )
      return;
    setFinishingId(latest.turnId);
    setFinishError(null);
    try {
      await invoke('turn:finishContext', {
        workspaceId: selectedWorkspaceId,
        contextId,
        turnId: latest.turnId,
      });
    } catch {
      setFinishError(latest.turnId);
      setFinishingId(null);
    }
  }
  const canQueue =
    finishingId !== latest?.turnId &&
    isBusy &&
    !disabled &&
    contextId &&
    !contextId.startsWith('task:') &&
    latest?.status === 'streaming' &&
    !latest.turnId.startsWith('pending:') &&
    text.trim() !== '' &&
    parseSlash(text.trim())?.name !== 'clear';

  function queueReply(interrupt: boolean): void {
    if (
      !canQueue ||
      !contextId ||
      !latest ||
      (queued && (!interrupt || queued.interrupt)) ||
      stopPhase !== 'idle'
    )
      return;
    const request = {
      workspace: selectedWorkspaceId,
      context: contextId,
      turn: latest.turnId,
      draft: text,
      files: attachments,
      interrupt,
    };
    setQueued(request);
    if (interrupt) {
      setStopPhase('stopping');
      void Promise.resolve(onInterrupt()).catch(() => {
        setQueued((current) => (current === request ? null : current));
        setStopPhase('idle');
      });
    }
  }

  useEffect(() => {
    if (!queued) return;
    if (
      queued.workspace !== selectedWorkspaceId ||
      queued.context !== contextId ||
      queued.turn !== latest?.turnId ||
      queued.draft !== text ||
      queued.files !== attachments ||
      disabled
    ) {
      setQueued(null);
      return;
    }
    if (isBusy) return;
    setQueued(null);
    if (latest.status === 'completed' || queued.interrupt) send();
  });

  function send(): void {
    if (isBusy) {
      queueReply(false);
      return;
    }
    if (!canSend) return;
    const parsedSlash = parseSlash(text.trim());
    if (parsedSlash?.name === 'clear') {
      void onClear?.();
      setText('');
      setAttachments([]);
      return;
    }
    const selectedCommand = selectedSlashCommandRef.current;
    const command =
      selectedCommand !== null && commandMatchesText(selectedCommand, text)
        ? selectedCommand
        : parsedSlash === null
          ? undefined
          : slashCommands.find((cmd) => cmd.name === parsedSlash.name);
    const directNativeSkill = command?.source === 'native_skill';
    const prompt = directNativeSkill
      ? parsedSlash === null
        ? text.trim()
        : expandSlashTemplate(command.template, parsedSlash.args)
      : parsedSlash !== null && command !== undefined
        ? expandSlashTemplate(command.template, parsedSlash.args)
        : text;
    // Keep expanded provider instructions out of the transcript. The original slash
    // invocation remains in composer history and is the only user message rendered.
    const displayPrompt = command === undefined ? undefined : text.trim();
    sentTextHistoryRef.current.push(text);
    sentTextHistoryIndexRef.current = -1;
    preHistoryDraftRef.current = '';
    if (modelSelectionLocked && contextSelection)
      rememberModelSelection(contextSelection);
    if (activeModelTrial) setModelTrial(null);
    void onSend(
      prompt,
      attachments,
      mode,
      selectedHarness,
      selectedProviderModelOption
        ? runtimeProviderModel(selectedProviderModelOption)
        : selectedProviderModel,
      effort.id,
      displayPrompt,
    );
    setText('');
    selectedSlashCommandRef.current = null;
    setAttachments([]);
  }

  function togglePlanMode(): void {
    if (!supportsPlan) return;
    setMode((previous) => {
      const next = previous === 'plan' ? 'default' : 'plan';
      const context = activeModeContextRef.current;
      if (context !== null) modesByContextRef.current[context] = next;
      return next;
    });
  }

  function chooseSlash(command: SlashCommand): void {
    selectedSlashCommandRef.current = command;
    const nextText = `${commandPrefix(command)}${command.name} `;
    setText(nextText);
    setCaret(nextText.length);
    focusComposerInput();
  }

  function focusSlashOption(index: number): void {
    const option = slashOptionRefs.current[index];
    if (option === undefined || option === null) return;
    setSlashActive(index);
    option.focus();
  }

  function focusComposerInput(): void {
    const input = composerRef.current?.querySelector('textarea');
    input?.focus();
    window.requestAnimationFrame(() => {
      input?.setSelectionRange(input.value.length, input.value.length);
    });
  }

  function chooseMention(entry: WorkspaceDirectoryEntry): void {
    if (mention === null) return;
    const suffix = entry.kind === 'directory' ? '/' : ' ';
    const inserted = `@${encodeMentionPath(entry.path)}${suffix}`;
    const nextText = `${text.slice(0, mention.start)}${inserted}${text.slice(mention.end)}`;
    const nextCaret = mention.start + inserted.length;
    setText(nextText);
    setCaret(nextCaret);
    setMentionDismissed(entry.kind !== 'directory');
    window.requestAnimationFrame(() => {
      const input = composerRef.current?.querySelector('textarea');
      input?.focus();
      input?.setSelectionRange(nextCaret, nextCaret);
    });
  }

  function appendDraft(fragment: string): void {
    setText((prev) => {
      const separator = prev.trim().length === 0 ? '' : '\n';
      return `${prev}${separator}${fragment}`;
    });
    setPlusOpen(false);
    setPlusPanel('root');
  }

  function attachFile(): void {
    void invoke('workspace:pickFile', undefined)
      .then((path) => {
        if (typeof path === 'string' && path.trim() !== '') {
          addFileAttachments([path]);
        }
      })
      .catch(() => {
        /* picker cancellation/failure leaves attachments unchanged */
      })
      .finally(() => {
        setPlusOpen(false);
        setPlusPanel('root');
      });
  }

  function addFileAttachments(paths: readonly string[]): void {
    setAttachments((prev) => {
      const existingPaths = new Set(
        prev.flatMap((attachment) =>
          attachment.type === 'file' || attachment.type === 'image'
            ? [attachment.path]
            : [],
        ),
      );
      const additions: Attachment[] = [];
      for (const path of paths) {
        if (path.trim() === '' || existingPaths.has(path)) continue;
        existingPaths.add(path);
        additions.push({
          type: /\.(?:png|jpe?g|gif|webp|bmp)$/i.test(path) ? 'image' : 'file',
          path,
        });
      }
      return additions.length === 0 ? prev : [...prev, ...additions];
    });
  }

  function hasDraggedFiles(event: DragEvent<HTMLElement>): boolean {
    return Array.from(event.dataTransfer.types).includes('Files');
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>): void {
    if (disabled || !hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>): void {
    if (disabled || !hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>): void {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDraggingFiles(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    if (disabled || !hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    addFileAttachments(
      Array.from(event.dataTransfer.files).flatMap((file) => {
        try {
          return [window.api.getPathForFile(file)];
        } catch {
          return [];
        }
      }),
    );
  }

  // The composer owns staged attachments, but users naturally drop onto the transcript
  // as well. Capture file drags from the containing chat panel and feed them through the
  // same attachment updater used by the picker and the local drop target.
  useEffect(() => {
    const chatPanel = composerRef.current?.closest(
      '[data-testid="chat-panel"]',
    );
    if (!(chatPanel instanceof HTMLElement)) return;

    const containsFiles = (event: globalThis.DragEvent): boolean =>
      Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const dragOver = (event: globalThis.DragEvent): void => {
      if (disabled || !containsFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      setIsDraggingFiles(true);
    };
    const dragLeave = (event: globalThis.DragEvent): void => {
      if (!containsFiles(event) || event.relatedTarget !== null) return;
      setIsDraggingFiles(false);
    };
    const drop = (event: globalThis.DragEvent): void => {
      if (disabled || !containsFiles(event)) return;
      event.preventDefault();
      setIsDraggingFiles(false);
      addFileAttachments(
        Array.from(event.dataTransfer?.files ?? []).flatMap((file) => {
          try {
            return [window.api.getPathForFile(file)];
          } catch {
            return [];
          }
        }),
      );
    };

    chatPanel.addEventListener('dragover', dragOver);
    chatPanel.addEventListener('dragleave', dragLeave);
    chatPanel.addEventListener('drop', drop);
    return () => {
      chatPanel.removeEventListener('dragover', dragOver);
      chatPanel.removeEventListener('dragleave', dragLeave);
      chatPanel.removeEventListener('drop', drop);
    };
  }, [disabled]);

  function openPlusPanel(panel: 'issue' | 'workspaces'): void {
    setPlusPanel(panel);
    if (panel !== 'issue' || selectedWorkspace?.projectId === undefined) {
      return;
    }
    void invoke('github:listIssues', {
      projectId: selectedWorkspace.projectId,
    })
      .then((issues) => {
        if (!Array.isArray(issues)) {
          setIssueOptions([]);
          return;
        }
        setIssueOptions(
          issues
            .filter(
              (issue) =>
                typeof issue?.number === 'number' &&
                typeof issue?.title === 'string',
            )
            .map((issue) => ({
              id: `github-${issue.number}`,
              label: `GitHub issue #${issue.number} - ${issue.title}`,
            })),
        );
      })
      .catch(() => setIssueOptions([]));
  }

  return (
    <div
      ref={composerRef}
      className="sticky bottom-0 z-40 shrink-0 bg-surface-app px-6 pb-5 pt-4"
      data-testid="composer"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="relative mx-auto w-full max-w-[1120px]">
        {coachTrialNotice ? (
          <div
            className="mb-3 flex items-start gap-3 border-l-2 border-accent bg-accent-muted px-4 py-3 text-sm text-fg-1"
            data-testid="composer-coach-trial-notice"
            role="status"
          >
            <Zap className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
            <p className="min-w-0 flex-1 leading-5">{coachTrialNotice}</p>
            <button
              type="button"
              className="rounded-1 p-1 text-fg-3 hover:bg-bg-3 hover:text-fg-1"
              aria-label="Dismiss model trial notice"
              onClick={() =>
                setModelTrial((trial) =>
                  trial?.key === modelSelectionKey
                    ? { ...trial, notice: undefined }
                    : trial,
                )
              }
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        ) : null}
        {modelSwitchNotice ? (
          <div
            className="mb-3 flex items-start gap-3 rounded-4 border border-border-2 bg-surface-panel px-4 py-3 text-sm text-fg-1 shadow-3"
            data-testid="composer-model-switch-notice"
            role="status"
          >
            <Info className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
            <p className="min-w-0 flex-1 leading-5">
              <span className="font-semibold">FYI:</span> When you switch models
              mid-chat, your next response may be slower and use more tokens.
            </p>
            <button
              type="button"
              className="rounded-1 p-1 text-fg-3 hover:bg-bg-3 hover:text-fg-1"
              aria-label="Dismiss model switch notice"
              data-testid="composer-model-switch-notice-dismiss"
              onClick={() => setModelSwitchNotice(false)}
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        ) : null}
        {mentionOpen ? (
          <div
            className="absolute bottom-[calc(100%+8px)] left-0 right-0 z-20 max-h-[360px] overflow-y-auto rounded-4 border border-border-1 bg-surface-panel shadow-4"
            data-testid="file-mention-menu"
            role="listbox"
            id={mentionListboxId}
            aria-label="Workspace files"
          >
            {mentionLoading || !mentionResultsReady ? (
              <div className="px-4 py-3 text-sm text-fg-3" role="status">
                Loading files...
              </div>
            ) : mentionError !== null ? (
              <div className="px-4 py-3 text-sm text-danger" role="alert">
                {mentionError}
              </div>
            ) : mentionMatches.length === 0 ? (
              <div className="px-4 py-3 text-sm text-fg-3">
                No matching files
              </div>
            ) : (
              mentionMatches.map((entry, index) => (
                <button
                  key={entry.path}
                  type="button"
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left text-sm transition-colors duration-fast ease-out ${
                    index === mentionActive ? 'bg-bg-3' : 'hover:bg-bg-3'
                  }`}
                  data-testid={`file-mention-option-${entry.path}`}
                  role="option"
                  id={`${mentionListboxId}-option-${index}`}
                  aria-selected={index === mentionActive}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setMentionActive(index)}
                  onClick={() => chooseMention(entry)}
                >
                  {entry.kind === 'directory' ? (
                    <Folder
                      className="h-4 w-4 shrink-0 text-fg-3"
                      aria-hidden
                    />
                  ) : (
                    <FileText
                      className="h-4 w-4 shrink-0 text-fg-3"
                      aria-hidden
                    />
                  )}
                  <span className="min-w-0 truncate text-fg-1">
                    {entry.path}
                  </span>
                </button>
              ))
            )}
          </div>
        ) : slashOpen ? (
          <div
            className="absolute bottom-[calc(100%+8px)] left-0 right-0 z-20 max-h-[360px] overflow-y-auto rounded-4 border border-border-1 bg-surface-panel shadow-4"
            data-testid="slash-menu"
            role="listbox"
            id={slashListboxId}
            aria-label="Commands and skills"
          >
            {slashLoading ? (
              <div className="px-4 py-3 text-sm text-fg-3">
                Loading commands...
              </div>
            ) : slashMatches.length === 0 ? (
              <div className="px-4 py-3 text-sm text-fg-3">
                No matching commands
              </div>
            ) : (
              slashMatches.map((command, index) => (
                <Tooltip
                  key={`${command.name}:${command.source ?? 'unknown'}:${command.provider ?? 'none'}:${command.provenance ?? 'unknown'}:${index}`}
                  content={<SlashCommandDetails command={command} />}
                  side="top"
                  asChild
                >
                  <button
                    ref={(element) => {
                      slashOptionRefs.current[index] = element;
                    }}
                    type="button"
                    className={`flex w-full items-baseline px-4 py-3 text-left transition-colors duration-fast ease-out ${
                      index === slashActive ? 'bg-bg-3' : 'hover:bg-bg-3'
                    }`}
                    role="option"
                    id={`${slashListboxId}-option-${index}`}
                    aria-selected={index === slashActive}
                    tabIndex={index === slashActive ? 0 : -1}
                    data-testid={`slash-command-${command.name}`}
                    data-command-source={command.source}
                    data-command-provider={command.provider}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => chooseSlash(command)}
                    onMouseEnter={() => setSlashActive(index)}
                    onFocus={() => setSlashActive(index)}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowDown') {
                        event.preventDefault();
                        focusSlashOption((index + 1) % slashMatches.length);
                        return;
                      }
                      if (event.key === 'ArrowUp') {
                        event.preventDefault();
                        focusSlashOption(
                          (index - 1 + slashMatches.length) %
                            slashMatches.length,
                        );
                        return;
                      }
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        chooseSlash(command);
                        return;
                      }
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        focusComposerInput();
                      }
                    }}
                  >
                    <span className="min-w-[120px] text-xs font-semibold text-fg-1">
                      <span className="font-mono font-normal text-fg-3">
                        {commandPrefix(command)}
                      </span>
                      {command.name}
                    </span>
                    <span className="ml-4 truncate text-[11px] text-fg-3">
                      {commandDescription(command)}
                      {commandOrigin(command)
                        ? ` · ${commandOrigin(command)}`
                        : ''}
                    </span>
                  </button>
                </Tooltip>
              ))
            )}
          </div>
        ) : null}
        <div
          className={`composer-responsive relative rounded-4 border bg-surface-panel shadow-3 transition-colors duration-fast ${
            isDraggingFiles
              ? 'border-accent ring-2 ring-accent-border'
              : 'border-border-1'
          }`}
        >
          {isDraggingFiles ? (
            <div
              className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-4 bg-surface-panel/90 text-base font-medium text-fg-1"
              data-testid="composer-drop-target"
            >
              Drop files to attach
            </div>
          ) : null}
          {canFinish ? (
            <div className="flex items-center justify-end gap-2 text-xs">
              {finishError === latest.turnId && (
                <span role="alert">
                  Could not finish this turn. Try again or use Stop.
                </span>
              )}
              <button
                type="button"
                className="rounded-2 border border-border-1 px-3 py-1 font-medium text-fg-1 hover:text-accent"
                disabled={finishingId === latest.turnId}
                onClick={() => void finishTurn()}
              >
                {finishingId === latest.turnId ? 'Finishing…' : 'Finish turn'}
              </button>
            </div>
          ) : null}
          {isBusy && (canQueue || queued) ? (
            <div
              className="flex flex-wrap items-center gap-2 border-b border-border-1 px-4 py-2 text-sm"
              data-testid="busy-reply"
            >
              <span className="mr-auto text-fg-2" role="status">
                {queued
                  ? queued.interrupt
                    ? 'Sending when this turn stops…'
                    : 'Queued for this tab. Editing or switching tabs cancels it.'
                  : 'Enter queues a reply for this chat.'}
              </span>
              {queued ? (
                <button
                  type="button"
                  className="font-medium text-accent"
                  onClick={() => setQueued(null)}
                >
                  Cancel reply
                </button>
              ) : (
                <button
                  type="button"
                  className="rounded-2 border border-border-1 px-3 py-1 text-fg-1"
                  disabled={stopPhase !== 'idle'}
                  onClick={() => queueReply(false)}
                >
                  Queue
                </button>
              )}
              {!queued?.interrupt && (
                <button
                  type="button"
                  className="rounded-2 bg-accent px-3 py-1 font-medium text-accent-fg"
                  disabled={stopPhase !== 'idle'}
                  onClick={() => queueReply(true)}
                >
                  Stop &amp; send
                </button>
              )}
            </div>
          ) : null}
          <AttachmentBar
            attachments={attachments}
            onRemove={(i) =>
              setAttachments((prev) => prev.filter((_, idx) => idx !== i))
            }
          />
          <div className="relative">
            {argumentHint !== null ? (
              <div
                className="pointer-events-none absolute inset-x-0 top-0 min-h-[118px] whitespace-pre-wrap break-words px-5 py-4 font-ui"
                style={{ fontSize: '16px', lineHeight: '24px' }}
                data-testid="composer-skill-argument-hint"
                aria-hidden="true"
              >
                <span className="text-fg-1">{text}</span>
                <span className="text-fg-3">{argumentHint}</span>
              </div>
            ) : null}
            <Textarea
              className={`relative min-h-[118px] w-full resize-none border-0 bg-transparent px-5 py-4 shadow-none focus:border-transparent focus:shadow-none ${
                argumentHint === null ? '' : '!text-transparent caret-fg-1'
              }`}
              style={{ resize: 'none', fontSize: '16px', lineHeight: '24px' }}
              rows={4}
              placeholder="Ask to make changes, @mention files, run /commands"
              value={text}
              spellCheck={!selectedSlashCommandActive}
              disabled={disabled}
              data-testid="composer-input"
              role="combobox"
              aria-autocomplete="list"
              aria-controls={
                mentionOpen
                  ? mentionListboxId
                  : slashOpen
                    ? slashListboxId
                    : undefined
              }
              aria-expanded={mentionOpen || slashOpen}
              aria-activedescendant={
                mentionOpen && mentionMatches[mentionActive] !== undefined
                  ? `${mentionListboxId}-option-${mentionActive}`
                  : slashOpen && slashMatches[slashActive] !== undefined
                    ? `${slashListboxId}-option-${slashActive}`
                    : undefined
              }
              onChange={(e) => {
                if (
                  selectedSlashCommandRef.current !== null &&
                  !commandMatchesText(
                    selectedSlashCommandRef.current,
                    e.target.value,
                  )
                ) {
                  selectedSlashCommandRef.current = null;
                }
                setText(e.target.value);
                setCaret(e.target.selectionStart ?? e.target.value.length);
                setMentionDismissed(false);
              }}
              onSelect={(e) => {
                setCaret(e.currentTarget.selectionStart ?? text.length);
                setMentionDismissed(false);
              }}
              onFocus={(e) => {
                // Synthetic focus events should agree with the native active element so
                // Shift+Tab can keep the browser's normal backwards-navigation behavior.
                if (document.activeElement !== e.currentTarget) {
                  e.currentTarget.focus();
                }
              }}
              onKeyDown={(e) => {
                if (mentionOpen) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setMentionActive((previous) =>
                      mentionMatches.length === 0
                        ? 0
                        : (previous + 1) % mentionMatches.length,
                    );
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setMentionActive((previous) =>
                      mentionMatches.length === 0
                        ? 0
                        : (previous - 1 + mentionMatches.length) %
                          mentionMatches.length,
                    );
                    return;
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    if (mentionMatches[mentionActive] !== undefined) {
                      e.preventDefault();
                      chooseMention(mentionMatches[mentionActive]);
                      return;
                    }
                    if (mentionLoading || !mentionResultsReady) {
                      e.preventDefault();
                      return;
                    }
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setMentionDismissed(true);
                    return;
                  }
                }
                if (slashOpen) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSlashActive((prev) =>
                      slashMatches.length === 0
                        ? 0
                        : (prev + 1) % slashMatches.length,
                    );
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSlashActive((prev) =>
                      slashMatches.length === 0
                        ? 0
                        : (prev - 1 + slashMatches.length) %
                          slashMatches.length,
                    );
                    return;
                  }
                  if (e.key === 'Tab' && !e.shiftKey) {
                    if (slashMatches[slashActive] !== undefined) {
                      e.preventDefault();
                      focusSlashOption(slashActive);
                    }
                    return;
                  }
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (
                      parseSlash(e.currentTarget.value.trim())?.name === 'clear'
                    ) {
                      send();
                    } else if (slashMatches[slashActive] !== undefined) {
                      chooseSlash(slashMatches[slashActive]);
                    }
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setText('');
                    return;
                  }
                }
                if (
                  e.key === 'ArrowUp' &&
                  (e.currentTarget.value.length === 0 ||
                    sentTextHistoryIndexRef.current >= 0) &&
                  sentTextHistoryRef.current.length > 0
                ) {
                  e.preventDefault();
                  if (sentTextHistoryIndexRef.current === -1) {
                    preHistoryDraftRef.current = e.currentTarget.value;
                  }
                  sentTextHistoryIndexRef.current = Math.min(
                    sentTextHistoryIndexRef.current + 1,
                    sentTextHistoryRef.current.length - 1,
                  );
                  setText(
                    sentTextHistoryRef.current[
                      sentTextHistoryRef.current.length -
                        1 -
                        sentTextHistoryIndexRef.current
                    ],
                  );
                  return;
                }
                if (
                  e.key === 'ArrowDown' &&
                  sentTextHistoryIndexRef.current >= 0
                ) {
                  e.preventDefault();
                  sentTextHistoryIndexRef.current -= 1;
                  setText(
                    sentTextHistoryIndexRef.current === -1
                      ? preHistoryDraftRef.current
                      : sentTextHistoryRef.current[
                          sentTextHistoryRef.current.length -
                            1 -
                            sentTextHistoryIndexRef.current
                        ],
                  );
                  return;
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
            />
          </div>
          <div
            className="flex min-w-0 items-center gap-3 px-4 pb-4"
            data-testid="composer-controls"
          >
            <div
              className="flex min-w-0 flex-1 items-center gap-3"
              data-testid="composer-primary-controls"
            >
              <div
                className="relative min-w-0 max-w-[22rem]"
                ref={modelPickerRef}
              >
                <Tooltip content="Select model">
                  <button
                    type="button"
                    className="flex h-9 max-w-full min-w-0 items-center gap-2 rounded-2 px-2 text-sm font-medium text-fg-2 transition-colors duration-fast ease-out hover:bg-bg-3 hover:text-fg-1"
                    data-testid="composer-model"
                    aria-label="Select model"
                    aria-expanded={modelOpen}
                    title="Select model"
                    disabled={
                      disabled ||
                      modelSelectionLocked ||
                      modelSelectionKey === null
                    }
                    onClick={() => setModelOpen((open) => !open)}
                  >
                    <Zap className="h-5 w-5 text-fg-3" aria-hidden />
                    <span className="composer-responsive-label min-w-0 truncate whitespace-nowrap">
                      {selectedModelLabel}
                    </span>
                  </button>
                </Tooltip>
                {modelOpen ? (
                  <div
                    className="absolute bottom-[calc(100%+10px)] left-0 z-30 max-h-[70vh] w-[360px] overflow-y-auto rounded-4 border border-border-1 bg-surface-panel shadow-4"
                    data-testid="composer-model-menu"
                  >
                    {modelGroups.length === 0 ? (
                      <div className="px-4 py-3 text-sm text-fg-3">
                        No runnable models found
                      </div>
                    ) : (
                      modelGroups.map((group, groupIndex) => (
                        <div
                          key={group.id}
                          className={
                            groupIndex === 0 ? '' : 'border-t border-border-1'
                          }
                        >
                          <div
                            className="flex items-center gap-2 px-4 pb-2 pt-3 text-sm font-medium text-fg-3"
                            data-testid={`composer-model-${group.id}`}
                          >
                            <Zap className="h-4 w-4 text-fg-3" aria-hidden />
                            <span>{group.label}</span>
                          </div>
                          {group.options.map((option, index) => {
                            const enabled =
                              option.harness !== undefined &&
                              availableHarnessIds.has(option.harness);
                            const active = option.id === selectedProviderModel;
                            return (
                              <button
                                key={option.id}
                                type="button"
                                className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-fast ease-out ${
                                  active
                                    ? 'bg-bg-3'
                                    : enabled
                                      ? 'hover:bg-bg-3'
                                      : 'cursor-not-allowed opacity-50'
                                }`}
                                data-testid={`composer-model-option-${option.id}`}
                                disabled={!enabled}
                                onClick={() => {
                                  if (option.harness === undefined) return;
                                  if (
                                    option.id !== selectedProviderModel &&
                                    (turns?.length ?? 0) > 0
                                  ) {
                                    setModelSwitchNotice(true);
                                  }
                                  if (activeModelTrial) setModelTrial(null);
                                  rememberModelSelection({
                                    harness: option.harness,
                                    model: option.id,
                                  });
                                  setModelOpen(false);
                                }}
                              >
                                <Zap
                                  className="h-4 w-4 text-fg-3"
                                  aria-hidden
                                />
                                <span className="min-w-0 flex-1 truncate text-base font-medium text-fg-1">
                                  {option.label}
                                  {option.isNew ? (
                                    <span className="ml-2 rounded border border-accent-border bg-accent-muted px-1.5 py-0.5 text-xs uppercase text-fg-2">
                                      New
                                    </span>
                                  ) : null}
                                </span>
                                {active ? (
                                  <Check
                                    className="h-4 w-4 text-fg-2"
                                    aria-hidden
                                  />
                                ) : option.favorite ? (
                                  <Star
                                    className="h-4 w-4 text-fg-3"
                                    aria-hidden
                                  />
                                ) : (
                                  <span className="text-sm text-fg-3">
                                    {index + 1}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      ))
                    )}
                  </div>
                ) : null}
              </div>
              <div className="relative shrink-0" ref={effortPickerRef}>
                <Tooltip content="Select effort">
                  <button
                    type="button"
                    className="flex h-9 items-center gap-2 rounded-2 px-2 text-sm font-medium text-fg-3 transition-colors duration-fast ease-out hover:bg-bg-3 hover:text-fg-1"
                    data-testid="composer-effort"
                    aria-label="Select effort"
                    aria-expanded={effortOpen}
                    title="Select effort"
                    onClick={() => setEffortOpen((open) => !open)}
                  >
                    <Gauge className="h-5 w-5 text-fg-3" aria-hidden />
                    <span className="composer-responsive-label">
                      {effort.label}
                    </span>
                  </button>
                </Tooltip>
                {effortOpen ? (
                  <div
                    className="absolute bottom-[calc(100%+10px)] left-0 z-30 w-44 rounded-4 border border-border-1 bg-surface-panel p-2 shadow-4"
                    data-testid="composer-effort-menu"
                  >
                    {effortOptions.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        className="flex w-full items-center justify-between rounded-2 px-3 py-2 text-left text-sm text-fg-2 hover:bg-bg-3 hover:text-fg-1"
                        data-testid={`composer-effort-${option.id}`}
                        onClick={() => {
                          setEffort(option);
                          setEffortOpen(false);
                        }}
                      >
                        <span>{option.label}</span>
                        {option.id === effort.id ? (
                          <Check className="h-4 w-4 text-fg-3" aria-hidden />
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <Tooltip content="Plan mode">
                <button
                  type="button"
                  className={`shrink-0 rounded-1 p-1.5 transition-colors duration-fast ease-out ${
                    mode === 'plan'
                      ? 'bg-bg-3 text-fg-1'
                      : 'text-fg-3 hover:bg-bg-3 hover:text-fg-1'
                  } disabled:cursor-not-allowed disabled:opacity-40`}
                  data-testid="composer-plan"
                  aria-label="Plan mode"
                  aria-pressed={mode === 'plan'}
                  title="Plan mode"
                  disabled={!supportsPlan}
                  onClick={togglePlanMode}
                >
                  <Map className="h-5 w-5" aria-hidden />
                </button>
              </Tooltip>
            </div>
            <div
              className="ml-auto flex shrink-0 items-center gap-3"
              data-testid="composer-secondary-controls"
            >
              <div
                className="composer-wide-only"
                data-testid="composer-cost-inline"
              >
                <CostIndicator turns={turns ?? []} />
              </div>
              <div
                className="composer-wide-only"
                data-testid="composer-context-inline"
              >
                <ContextIndicator stats={context} />
              </div>
              <div className="relative shrink-0" ref={plusPickerRef}>
                <Tooltip content="More composer actions">
                  <button
                    type="button"
                    className="rounded-1 p-1.5 text-fg-3 transition-colors duration-fast ease-out hover:bg-bg-3 hover:text-fg-1"
                    data-testid="composer-plus"
                    aria-label="More options"
                    aria-expanded={plusOpen}
                    title="More options"
                    onClick={() => {
                      setPlusOpen((open) => !open);
                      setPlusPanel('root');
                    }}
                  >
                    <MoreHorizontal
                      className="composer-narrow-only h-5 w-5"
                      data-testid="composer-more-icon"
                      aria-hidden
                    />
                    <Plus
                      className="composer-wide-only h-5 w-5"
                      data-testid="composer-plus-icon"
                      aria-hidden
                    />
                  </button>
                </Tooltip>
                {plusOpen ? (
                  <div
                    className="absolute bottom-[calc(100%+10px)] right-0 z-50 w-[300px] rounded-4 border border-border-1 bg-surface-panel p-2 shadow-4"
                    data-testid="composer-plus-menu"
                  >
                    {plusPanel === 'root' ? (
                      <div className="grid gap-1">
                        <div className="composer-narrow-grid gap-1 border-b border-border-1 pb-2">
                          <div
                            className="flex items-center gap-3 rounded-2 px-3 py-2 text-sm text-fg-2"
                            data-testid="composer-overflow-cost"
                          >
                            <DollarSign
                              className="h-4 w-4 shrink-0 text-fg-3"
                              aria-hidden
                            />
                            <span className="min-w-0 flex-1">
                              Estimated API cost
                            </span>
                            <span className="shrink-0 font-mono text-fg-3">
                              {formatUsdMicros(totalCostMicros)}
                            </span>
                          </div>
                          <div
                            className="flex items-center gap-3 rounded-2 px-3 py-2 text-sm text-fg-2"
                            data-testid="composer-overflow-context"
                          >
                            <BookOpenText
                              className="h-4 w-4 shrink-0 text-fg-3"
                              aria-hidden
                            />
                            <span className="min-w-0 flex-1">Context</span>
                            <span className="shrink-0 font-mono text-fg-3">
                              {compactNumber(context.used)}
                              {context.capacity !== undefined
                                ? `/${compactNumber(context.capacity)}`
                                : ''}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="rounded-2 px-3 py-2 text-left text-sm text-fg-2 hover:bg-bg-3 hover:text-fg-1"
                          data-testid="composer-plus-attachment"
                          onClick={attachFile}
                        >
                          Attach file
                        </button>
                        <button
                          type="button"
                          className="rounded-2 px-3 py-2 text-left text-sm text-fg-2 hover:bg-bg-3 hover:text-fg-1"
                          data-testid="composer-plus-issue"
                          onClick={() => openPlusPanel('issue')}
                        >
                          Link issue
                        </button>
                        <button
                          type="button"
                          className="rounded-2 px-3 py-2 text-left text-sm text-fg-2 hover:bg-bg-3 hover:text-fg-1"
                          data-testid="composer-plus-workspaces"
                          onClick={() => openPlusPanel('workspaces')}
                        >
                          Link workspace
                        </button>
                      </div>
                    ) : null}
                    {plusPanel === 'issue' ? (
                      <div className="grid max-h-64 gap-1 overflow-y-auto">
                        {issueOptions.map((issue) => (
                          <button
                            key={issue.id}
                            type="button"
                            className="rounded-2 px-3 py-2 text-left text-sm text-fg-2 hover:bg-bg-3 hover:text-fg-1"
                            data-testid={`composer-issue-${issue.id}`}
                            onClick={() => appendDraft(issue.label)}
                          >
                            {issue.label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {plusPanel === 'workspaces' ? (
                      <div className="grid max-h-64 gap-1 overflow-y-auto">
                        {workspaces.map((workspace) => (
                          <button
                            key={workspace.id}
                            type="button"
                            className="rounded-2 px-3 py-2 text-left text-sm text-fg-2 hover:bg-bg-3 hover:text-fg-1"
                            data-testid={`composer-workspace-${workspace.id}`}
                            onClick={() =>
                              appendDraft(
                                `Context: workspace ${workspace.name}`,
                              )
                            }
                          >
                            {workspace.name}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <Tooltip
                content={
                  isBusy
                    ? stopPhase === 'force'
                      ? 'Force stop process tree'
                      : 'Stop response'
                    : 'Send message'
                }
              >
                {isBusy ? (
                  <button
                    type="button"
                    className="flex h-10 min-w-10 shrink-0 items-center justify-center gap-2 rounded-2 bg-danger px-3 text-sm font-medium text-white transition-colors duration-fast ease-out hover:bg-danger-hover disabled:cursor-wait disabled:opacity-75"
                    data-testid={
                      stopPhase === 'force'
                        ? 'composer-force-interrupt'
                        : 'composer-interrupt'
                    }
                    onClick={stop}
                    disabled={stopPhase === 'stopping'}
                    aria-label={
                      stopPhase === 'force'
                        ? 'Force stop'
                        : stopPhase === 'stopping'
                          ? 'Stopping'
                          : 'Stop'
                    }
                    title={stopPhase === 'force' ? 'Force stop' : 'Stop'}
                  >
                    {stopPhase === 'idle' ? (
                      <span className="h-3 w-3 rounded-[2px] bg-white" />
                    ) : stopPhase === 'stopping' ? (
                      <>
                        <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                        Stopping…
                      </>
                    ) : (
                      'Force stop'
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2 bg-accent text-accent-fg transition-colors duration-fast ease-out hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
                    data-testid="composer-send"
                    disabled={!canSend}
                    onClick={send}
                    aria-label="Send"
                    title="Send"
                  >
                    <ArrowUp className="h-5 w-5" aria-hidden />
                  </button>
                )}
              </Tooltip>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
