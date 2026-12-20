// ChatPanel — the center-pane chat for the selected workspace. Wires `useChat`
// (history + streaming) to the Transcript + Composer. Renders an empty state when no
// workspace is selected.

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  CirclePause,
  Copy,
  FileText,
  GitPullRequest,
  History,
  Pencil,
  Plus,
  Square,
  TextSelect,
  Ticket,
  Volume2,
  X,
} from 'lucide-react';
import { Button, Dialog, Tooltip } from '@renderer/components/ui';
import { invoke, onEvent } from '@renderer/ipc';
import type { ChatHistory } from '@shared/ipc';
import {
  ordinaryClearFor,
  type OrdinaryClear,
} from '@renderer/ipc/ordinaryChatClear';
import {
  ordinaryExampleFor,
  ordinaryForkFor,
  validOrdinaryAppend,
  type OrdinaryAppend,
} from '@renderer/ipc/ordinaryChatFork';
import {
  ordinaryEditFor,
  type OrdinaryTabEdit,
} from '@renderer/ipc/ordinaryChatTabs';
import { getRendererTransport } from '@renderer/ipc/transport';
import { AppError } from '@shared/errors';
import type { PrSummary } from '@shared/github';
import type { ChatContextRecord } from '@shared/models';
import { selectFixtureResume } from '@shared/sessionRecovery';
import type { DiffQuery, FileDiff } from '@shared/review';
import type { ScheduledTask } from '@shared/tasks';
import { Transcript, transcriptScrollKey } from './Transcript';
import { Composer } from './Composer';
import { FixtureChatComposer } from './FixtureChatComposer';
import { forkSource, pendingForkTab } from './fixtureChatForkStream';
import {
  useFixtureChatStream,
  validOrdinaryHistory,
} from './useFixtureChatStream';
import { useChat } from './useChat';
import { historyToTurns, manualContextTurns } from './chatHistoryProjection';
import {
  chatTabLabel,
  closedChatTab,
  createdChatTab,
  restoreChatTab,
} from './chatTabSelection';
import { FilePathMenu } from './FilePathMenu';
import { Markdown } from './markdown';
import { WorkspaceCreationTerminal } from './WorkspaceCreationTerminal';
import { WorkspaceArchiveTerminal } from './WorkspaceArchiveTerminal';
import { RESUME_PROMPT, prepareSessionRecoveryPrompt } from './sessionRecovery';
import { useChatStore, type RenderedTurn } from '@renderer/stores/chat';
import { useComposerStore } from '@renderer/stores/composer';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import {
  pullRequestPresentation,
  pullRequestStatus,
  pullRequestWorkSignal,
} from '@renderer/features/github/prPresentation';
import { jiraStatusPresentation } from '@renderer/features/jira/statusPresentation';
import { useProjectJiraSettings } from '@renderer/features/jira/useProjectJiraSettings';

export interface ChatPanelProps {
  workspaceId: string | null;
  workspacePr?: PrSummary | null;
  ordinaryChat?: boolean;
  offlineGithub?: boolean;
  workspacePrError?: Error | null;
  workspacePrRefreshing?: boolean;
  onRetryWorkspacePr?: () => void;
  onOpenWorkspacePr?: () => void;
  onOpenWorkspaceJira?: () => void;
  inspectFileRequest?: {
    id: number;
    workspaceId: string;
    path: string;
    mode?: 'edit' | 'diff';
    diffQuery?: Omit<DiffQuery, 'workspaceId'>;
  } | null;
}

interface FileTab {
  id: string;
  path: string;
  source: 'workspace' | 'plan';
  content: string | null;
  error: string | null;
  loading: boolean;
  mode: 'edit' | 'diff';
  fileDiff: FileDiff | null;
  diffError: string | null;
  loadingDiff: boolean;
  diffStatus: 'unknown' | 'loading' | 'available' | 'none' | 'error';
  diffQuery: Omit<DiffQuery, 'workspaceId'> | null;
  diffRequestKey: string | null;
}

interface ChatContext {
  id: string;
  label: string;
  /**
   * Turn membership for `task:` tabs only — those are reconstructed from `task:list` /
   * `task:turnStarted`. Manual tabs are persisted (`chat_contexts`) and derive their
   * membership from `turn.contextId`, so their `turnIds` stays empty.
   */
  turnIds: string[];
  /** `null` means this window must begin a fresh agent session. */
  initialSessionId?: string | null;
  forkSession?: boolean;
  initialHarness?: ChatContextRecord['initialHarness'];
  initialModel?: string | null;
}

/** A tab id: a persisted chat-context id, a `task:<id>` tab, or a `file:<path>` tab. */
type ActiveTab = string;

const MAX_FIXTURE_TABS = 8;
const MAX_FIXTURE_LABEL_BYTES = 256;

type ClearScope = 'context' | 'workspace';
interface ClearReadback {
  original: ChatHistory;
  membership: string;
  survivors: string;
}
interface AppendReadback {
  original: ChatHistory;
  membership: string;
  prefix: string;
  createdId: string;
  example: boolean;
}

// Neither a successful acknowledgement nor an empty tab proves the write.
// Require the precise append in both reads before changing the selection.
function confirmOrdinaryAppend(
  expected: AppendReadback,
  records: ChatContextRecord[],
  history: ChatHistory,
) {
  const last = history.turns.at(-1);
  if (
    !ordinaryEditFor(history, expected.original) ||
    JSON.stringify(records) !== expected.membership ||
    JSON.stringify(
      expected.example ? history.turns.slice(0, -1) : history.turns,
    ) !== expected.prefix ||
    (expected.example &&
      (!last?.sessionId || last.contextId !== expected.createdId))
  )
    throw new Error('Could not confirm the saved conversation');
}
interface FixtureAction {
  scope: ClearScope | 'fork';
  workspaceId: string;
  contextId: string;
  readback?: ClearReadback;
}

// A clear leaves every tab in place. Wait for the matching history as well
// as the tab list before announcing completion or showing the new selection.
function actionNotice(
  action: FixtureAction,
  tabs: ChatContext[],
  turns: RenderedTurn[],
): string {
  const tab = tabs.find(({ id }) => id === action.contextId);
  if (
    !tab ||
    turns.some(
      (turn) => action.scope === 'workspace' || turn.contextId === tab.id,
    )
  )
    throw new Error('Unexpected conversation history');
  if (action.scope === 'fork') {
    if (!tab.forkSession) throw new Error('Missing fork');
    return 'Forked chat opened.';
  }
  return action.scope === 'workspace'
    ? 'Workspace history cleared.'
    : 'Conversation history cleared.';
}

/** Map a persisted `ChatContextRecord` onto the panel's tab shape. */
function toChatContext(record: ChatContextRecord): ChatContext {
  return {
    id: record.id,
    label: record.label,
    turnIds: [],
    initialSessionId: record.initialSessionId,
    forkSession: record.forkSession,
    initialHarness: record.initialHarness,
    initialModel: record.initialModel,
  };
}

function labelForPath(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

function labelForTask(prompt: string): string {
  const singleLine = prompt.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= 36) return `Task: ${singleLine || 'Untitled'}`;
  return `Task: ${singleLine.slice(0, 33)}…`;
}

function labelForFirstMessage(prompt: string, offline = false): string | null {
  const singleLine = prompt.replace(/\s+/g, ' ').trim();
  if (singleLine === '') return null;
  if (singleLine.length <= 40) return singleLine;
  const slice = singleLine.slice(0, 39);
  // The offline title owner also avoids splitting a UTF-16 surrogate pair.
  const prefix = (offline ? slice.replace(/\p{Cs}$/u, '') : slice).trimEnd();
  const wordBoundary = prefix.lastIndexOf(' ');
  const readablePrefix =
    wordBoundary >= 24 ? prefix.slice(0, wordBoundary) : prefix;
  return `${readablePrefix}…`;
}

function diffQueryKey(
  path: string,
  query?: Omit<DiffQuery, 'workspaceId'>,
): string {
  if (!query) return `${path}\0legacy`;
  const scope =
    query.scope.kind === 'commit'
      ? `commit:${query.scope.sha}`
      : query.scope.kind;
  return `${path}\0${query.targetRef}\0${scope}`;
}

function highlightedLine(line: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRe =
    /\b(import|from|export|const|let|var|function|return|type|interface|class|extends|async|await)\b|('[^']*'|"[^"]*"|`[^`]*`)|(\b\d+\b)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIndex) nodes.push(line.slice(lastIndex, match.index));
    const token = match[0];
    const className = match[1]
      ? 'text-[#ff79c6]'
      : match[2]
        ? 'text-[#e5f36a]'
        : 'text-[#bd93f9]';
    nodes.push(
      <span key={key} className={className}>
        {token}
      </span>,
    );
    key += 1;
    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < line.length) nodes.push(line.slice(lastIndex));
  return nodes.length > 0 ? nodes : ['\u00a0'];
}

function DiffRows({
  fileDiff,
  contentId,
}: {
  fileDiff: FileDiff;
  contentId: string;
}): React.JSX.Element {
  if (fileDiff.hunks.length === 0) {
    return (
      <div
        id={contentId}
        className="flex h-full items-center justify-center p-6 text-sm text-fg-3"
      >
        No changes for this file.
      </div>
    );
  }

  let oldLine = 0;
  let newLine = 0;

  return (
    <div
      id={contentId}
      className="min-h-0 flex-1 overflow-auto bg-[#100d0d] py-3 font-mono text-[15px] leading-7 text-[#f3f0eb]"
    >
      {fileDiff.hunks.flatMap((hunk, hunkIndex) => {
        oldLine = hunk.oldStart;
        newLine = hunk.newStart;
        const rows: React.JSX.Element[] = [
          <div
            key={`h-${hunkIndex}`}
            className="grid min-w-max grid-cols-[4.5rem_4.5rem_1fr] bg-[#1b1720] px-0 text-[#a7a0b2]"
          >
            <div className="select-none border-r border-white/10 pr-4 text-right">
              ...
            </div>
            <div className="select-none border-r border-white/10 pr-4 text-right">
              ...
            </div>
            <pre className="m-0 px-4">
              <code>
                @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},
                {hunk.newLines} @@
              </code>
            </pre>
          </div>,
        ];

        hunk.lines.forEach((raw, index) => {
          const marker = raw[0] ?? ' ';
          const text = raw.slice(1);
          const isAdded = marker === '+';
          const isRemoved = marker === '-';
          const rowOld = isAdded ? '' : oldLine;
          const rowNew = isRemoved ? '' : newLine;
          if (!isAdded) oldLine += 1;
          if (!isRemoved) newLine += 1;

          rows.push(
            <div
              key={`${hunkIndex}-${index}`}
              className={`grid min-w-max grid-cols-[4.5rem_4.5rem_1fr] px-0 ${
                isAdded
                  ? 'bg-[#12351f]'
                  : isRemoved
                    ? 'bg-[#3a171b]'
                    : 'hover:bg-white/[0.03]'
              }`}
            >
              <div className="select-none border-r border-white/10 pr-4 text-right text-[#8f8984]">
                {rowOld}
              </div>
              <div className="select-none border-r border-white/10 pr-4 text-right text-[#8f8984]">
                {rowNew}
              </div>
              <pre className="m-0 px-4">
                <code>
                  <span
                    className={
                      isAdded
                        ? 'text-[#50fa7b]'
                        : isRemoved
                          ? 'text-[#ff6b7a]'
                          : 'text-[#8f8984]'
                    }
                  >
                    {marker}
                  </span>
                  {highlightedLine(text)}
                </code>
              </pre>
            </div>,
          );
        });

        return rows;
      })}
    </div>
  );
}

function FileViewer({
  file,
  onModeChange,
  onRevealFile,
  onCopyPath,
}: {
  file: FileTab;
  onModeChange: (mode: FileTab['mode']) => void;
  onRevealFile: () => Promise<void>;
  onCopyPath: (format: 'absolute' | 'relative') => Promise<void>;
}): React.JSX.Element {
  const contentId = useId();
  const [reading, setReading] = useState(false);
  const [speechPending, setSpeechPending] = useState(false);
  const readingRef = useRef(false);
  const speechPendingRef = useRef(false);
  const isMarkdown = /\.(?:md|markdown)$/i.test(file.path);
  const lines = (file.content ?? '').split('\n');
  if (lines.at(-1) === '') lines.pop();
  const reportedPlatform = navigator.platform || navigator.userAgent;
  const isMacOS = /mac|darwin/i.test(reportedPlatform);
  const textActionsDisabled =
    file.content === null ||
    file.loading ||
    file.error !== null ||
    (file.mode === 'diff' &&
      (file.loadingDiff || file.diffError !== null || file.fileDiff === null));

  useEffect(
    () => () => {
      if (readingRef.current) {
        void invoke('speech:control', { action: 'stop' });
      }
    },
    [],
  );

  const copyFile = (): void => {
    if (file.content === null) return;
    void navigator.clipboard?.writeText(file.content);
  };

  const selectFileText = (): boolean => {
    const target = document.getElementById(contentId);
    const selection = window.getSelection();
    if (!target || !selection) return false;
    const range = document.createRange();
    range.selectNodeContents(target);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  };

  const toggleNativeSpeech = async (): Promise<void> => {
    if (speechPendingRef.current) return;
    const action = readingRef.current ? 'stop' : 'start';
    if (action === 'start' && !selectFileText()) return;
    speechPendingRef.current = true;
    setSpeechPending(true);
    try {
      await invoke('speech:control', { action });
      const nextReading = action === 'start';
      readingRef.current = nextReading;
      setReading(nextReading);
    } catch {
      readingRef.current = false;
      setReading(false);
    } finally {
      speechPendingRef.current = false;
      setSpeechPending(false);
    }
  };

  const actionButtonClass =
    'rounded-2 p-1.5 text-fg-3 transition-colors hover:bg-bg-3 hover:text-fg-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40';

  return (
    <div
      className="min-h-0 min-w-0 flex-1 overflow-hidden"
      data-testid="chat-file-viewer"
    >
      <div className="flex h-full min-h-0 flex-col bg-surface-app">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border-1 px-5 py-3">
          <div className="min-w-0">
            <FilePathMenu
              path={file.path}
              onOpenInFinder={onRevealFile}
              onCopyPath={onCopyPath}
            />
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <div className="flex items-center gap-1">
              <Tooltip content="Copy file" side="bottom" asChild>
                <button
                  type="button"
                  className={actionButtonClass}
                  aria-label={`Copy ${file.path}`}
                  disabled={file.content === null}
                  onClick={copyFile}
                >
                  <Copy className="h-4 w-4" aria-hidden />
                </button>
              </Tooltip>
              {isMacOS ? (
                <Tooltip
                  content={reading ? 'Stop read aloud' : 'Read file aloud'}
                  side="bottom"
                  asChild
                >
                  <button
                    type="button"
                    className={actionButtonClass}
                    aria-label={
                      reading ? 'Stop reading file' : 'Read file aloud'
                    }
                    aria-busy={speechPending}
                    disabled={textActionsDisabled || speechPending}
                    onClick={() => void toggleNativeSpeech()}
                  >
                    {reading ? (
                      <Square
                        className="h-3.5 w-3.5 fill-current"
                        aria-hidden
                      />
                    ) : (
                      <Volume2 className="h-4 w-4" aria-hidden />
                    )}
                  </button>
                </Tooltip>
              ) : null}
              <Tooltip content="Select file text" side="bottom" asChild>
                <button
                  type="button"
                  className={actionButtonClass}
                  aria-label="Select file text"
                  disabled={textActionsDisabled}
                  onClick={selectFileText}
                >
                  <TextSelect className="h-4 w-4" aria-hidden />
                </button>
              </Tooltip>
            </div>
            <div className="flex rounded-3 bg-bg-3 p-0.5 text-sm font-semibold">
              <button
                type="button"
                className={`rounded-2 px-3 py-1 ${
                  file.mode === 'diff'
                    ? 'bg-bg-4 text-fg-1 shadow-sm'
                    : file.diffStatus === 'none' || file.diffStatus === 'error'
                      ? 'cursor-not-allowed text-fg-3 opacity-50'
                      : 'text-fg-3 hover:text-fg-1'
                }`}
                disabled={
                  file.diffStatus === 'none' || file.diffStatus === 'error'
                }
                title={
                  file.diffStatus === 'none'
                    ? 'No changes for this file'
                    : file.diffStatus === 'error'
                      ? (file.diffError ?? 'Diff unavailable')
                      : 'View diff'
                }
                onClick={() => onModeChange('diff')}
              >
                Diff
              </button>
              <button
                type="button"
                className={`rounded-2 px-3 py-1 ${
                  file.mode === 'edit'
                    ? 'bg-bg-4 text-fg-1 shadow-sm'
                    : 'text-fg-3 hover:text-fg-1'
                }`}
                onClick={() => onModeChange('edit')}
              >
                Edit
              </button>
            </div>
          </div>
        </div>
        {file.mode === 'diff' ? (
          file.loadingDiff ? (
            <div className="p-5 text-sm text-fg-3">Loading diff...</div>
          ) : file.diffError ? (
            <div className="m-5 rounded-2 border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
              {file.diffError}
            </div>
          ) : file.fileDiff ? (
            <DiffRows fileDiff={file.fileDiff} contentId={contentId} />
          ) : (
            <div className="p-5 text-sm text-fg-3">
              No diff loaded for this file.
            </div>
          )
        ) : file.loading ? (
          <div className="p-5 text-sm text-fg-3">Loading file...</div>
        ) : file.error ? (
          <div className="m-5 rounded-2 border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
            {file.error}
          </div>
        ) : isMarkdown ? (
          <article
            id={contentId}
            className="min-h-0 min-w-0 flex-1 overflow-auto bg-surface-app px-6 py-6 sm:px-10"
            data-testid="chat-markdown-viewer"
          >
            <div className="w-full min-w-0" data-testid="chat-markdown-content">
              <Markdown text={file.content ?? ''} />
            </div>
          </article>
        ) : (
          <div
            id={contentId}
            className="min-h-0 flex-1 overflow-auto bg-[#100d0d] py-3 font-mono text-[15px] leading-7 text-[#f3f0eb]"
            style={{ counterReset: 'file-line' }}
          >
            {lines.map((line, index) => (
              <div
                key={index}
                className="grid min-w-max grid-cols-[4.5rem_1fr] px-0 before:select-none before:border-r before:border-white/10 before:pr-4 before:text-right before:text-[#8f8984] before:content-[counter(file-line)] hover:bg-white/[0.03]"
                style={{ counterIncrement: 'file-line' }}
              >
                <pre className="m-0 px-4">
                  <code>{highlightedLine(line)}</code>
                </pre>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ChatPanel({
  workspaceId,
  workspacePr = null,
  ordinaryChat = false,
  offlineGithub = false,
  workspacePrError = null,
  workspacePrRefreshing = false,
  onRetryWorkspacePr,
  onOpenWorkspacePr = () => {},
  onOpenWorkspaceJira = () => {},
  inspectFileRequest,
}: ChatPanelProps): React.JSX.Element {
  const transport = getRendererTransport();
  const disconnected =
    offlineGithub &&
    workspacePrError instanceof AppError &&
    workspacePrError.code === 'integration' &&
    workspacePrError.message === 'no GitHub account connected';
  // Ordinary tab management uses the read-bound Development transport.
  // Keep the seeded editing, saved-session and fork fixtures separate.
  const standalone = transport.disposableFixtureChat === true;
  const [review] = useState(
    () =>
      'disposableWorkspaceReview' in transport &&
      transport.disposableWorkspaceReview === true,
  );
  const ordinary =
    review && ordinaryChat && workspaceId === 'dev-workspace' && !standalone;
  const offlineChat = review || standalone;
  const fixtureChatEdit =
    !review && standalone && transport.disposableFixtureChatEdit === true;
  const fixtureChatActions =
    fixtureChatEdit && transport.disposableFixtureChatActions === true;
  const fixtureChatStream =
    !review &&
    standalone &&
    !fixtureChatEdit &&
    transport.disposableFixtureChatActions !== true &&
    transport.disposableFixtureChatStream === true;
  const fixtureForkStream =
    fixtureChatStream &&
    transport.disposableFixtureChatForkStream === true &&
    transport.disposableFixtureChatResume !== true;
  const offlineStream = ordinary || fixtureChatStream;
  // The viewer loads its tab list and transcript as one snapshot. Keep the
  // live chat hook dormant so it cannot hydrate from a previous generation.
  const {
    turns: liveTurns,
    sendTurn,
    interrupt,
    forceInterrupt,
    clear,
  } = useChat(offlineChat ? null : workspaceId);
  // Remember only an in-flight choice, never a seed, token or prompt.
  // After uncertain delivery a fresh list can show a spent, empty tab.
  const firstAttempt = useRef<string | null>(null);
  const [snapshot, setSnapshot] = useState<{
    workspaceId: string;
    turns: RenderedTurn[] | null;
    ordinaryHistory?: ChatHistory;
    ordinaryRecords?: ChatContextRecord[];
    edit?: OrdinaryTabEdit;
    editFailed?: true;
    clearFailed?: true;
    notice?: string;
    spentChild?: string;
  }>();
  const [retry, setRetry] = useState(0);
  const saved = snapshot?.workspaceId === workspaceId ? snapshot : undefined;
  const stream = useFixtureChatStream(
    offlineStream ? workspaceId : null,
    retry,
    (confirmed, tab, history, verifiedTabs) => {
      // Ordinary confirmations verify every tab against the native ledger.
      // Keep a sibling's first title paired with its history for the next
      // Send or Resume. Standalone fixtures may still carry a stale seed.
      if (fixtureForkStream || ordinary)
        setChatContexts((current) =>
          current.map((t) => {
            const record =
              t.id === tab.id
                ? tab
                : verifiedTabs?.find((row) => row.id === t.id);
            return record ? toChatContext(record) : t;
          }),
        );
      if (firstAttempt.current === tab.id) firstAttempt.current = null;
      const edit = ordinary ? ordinaryEditFor(history) : undefined;
      setSnapshot((current) => {
        if (
          !current?.turns ||
          current.workspaceId !== workspaceId ||
          current.turns.some((row) => row.turnId === confirmed.turnId)
        )
          return current;
        return {
          ...current,
          // Commit order is independent of terminal order. Preserve sparse
          // indices by projecting confirmed IDs through the ordered snapshot.
          turns: ordinary
            ? history.turns.flatMap((row) => {
                const saved =
                  row.id === confirmed.turnId
                    ? confirmed
                    : current.turns?.find((t) => t.turnId === row.id);
                return saved ? [saved] : [];
              })
            : [...current.turns, confirmed],
          notice: undefined,
          ordinaryRecords: verifiedTabs,
          ordinaryHistory: ordinary ? history : undefined,
          edit,
        };
      });
    },
    ordinary,
  );
  const turns = offlineStream
    ? [...(saved?.turns ?? []), ...stream.turns]
    : offlineChat
      ? (saved?.turns ?? [])
      : liveTurns;
  const workspace = useWorkspacesStore((state) =>
    state.workspaces.find((candidate) => candidate.id === workspaceId),
  );
  const project = useWorkspacesStore((state) =>
    state.projects.find((candidate) => candidate.id === workspace?.projectId),
  );
  const jiraSettings = useProjectJiraSettings(
    workspace?.jiraIssue ? workspace.projectId : null,
  );
  const prPresentation = workspacePr
    ? pullRequestPresentation(workspacePr)
    : null;
  const jiraPresentation = workspace?.jiraIssue
    ? jiraStatusPresentation(
        workspace.jiraIssue.status,
        jiraSettings.statusColors,
      )
    : null;
  const [fileTabs, setFileTabs] = useState<FileTab[]>([]);
  const [chatContexts, setChatContexts] = useState<ChatContext[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTab | null>(null);
  const [defaultModeRevision, setDefaultModeRevision] = useState(0);
  const [editingContextId, setEditingContextId] = useState<string | null>(null);
  const [contextNameDraft, setContextNameDraft] = useState('');
  const [invalidLabel, setInvalidLabel] = useState(false);
  const [pendingClose, setPendingClose] = useState<{
    id: string;
    selected: ActiveTab | null;
    job: ReturnType<typeof stream.captureClose>;
    edit?: OrdinaryTabEdit;
    original?: ChatHistory;
  } | null>(null);

  const focusAfterEdit = useRef(false);
  const ordinaryEditor = ordinary && (!!saved?.edit || stream.turns.length > 0);
  const allowTabActions = !offlineChat || fixtureChatEdit || ordinaryEditor;
  const tabBusy =
    ordinary && (stream.hasUnconfirmed || stream.turns.length > 0);
  const [clearRequest, setClearRequest] = useState<
    (FixtureAction & { scope: ClearScope; commit?: OrdinaryClear }) | null
  >(null);
  const expectedAppend = useRef<AppendReadback | null>(null);
  // An earlier render of the same selected ID must not dispatch after a
  // round trip through a different tab or a confirmation dialog.
  const view = Symbol();
  const currentView = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    currentView.current = view;
    return () => {
      currentView.current = null;
    };
  });
  const expectedAction = useRef<FixtureAction | null>(null);
  const selectedTabButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    setClearRequest(null);
  }, [
    activeTab,
    workspaceId,
    retry,
    ordinary,
    saved?.ordinaryHistory,
    tabBusy,
  ]);
  useLayoutEffect(() => {
    // A successful write remounts the tab strip, including the dialog opener.
    if (saved?.notice || (focusAfterEdit.current && saved?.turns)) {
      focusAfterEdit.current = false;
      selectedTabButton.current?.focus();
    }
  }, [saved]);
  useLayoutEffect(
    () => () => {
      firstAttempt.current = null;
      expectedAction.current = null;
      expectedAppend.current = null;
      focusAfterEdit.current = false;
    },
    [workspaceId, ordinary],
  );
  const [editingTabs, setEditingTabs] = useState(false);
  const editRequest = useRef<symbol | null>(null);
  // A → B → A must not let the first workspace mount apply an old reply.
  useLayoutEffect(() => {
    if (!fixtureChatEdit && !fixtureForkStream && !ordinary) return;
    setEditingTabs(false);
    setInvalidLabel(false);
    setPendingClose(null);
    return () => {
      editRequest.current = null;
    };
  }, [fixtureChatEdit, fixtureForkStream, workspaceId, retry, ordinary]);
  const setActivityContext = useChatStore((state) => state.setActivityContext);
  const streamingTurnIds = new Set<string>();
  const busyManualContextIds = new Set<string>();
  const latestManualTurns = new Map<string, RenderedTurn>();
  for (const turn of turns) {
    if (turn.contextId) latestManualTurns.set(turn.contextId, turn);
    if (turn.status !== 'streaming') continue;
    streamingTurnIds.add(turn.turnId);
    if (turn.contextId) busyManualContextIds.add(turn.contextId);
  }
  const canResume = (contextId: string): boolean => {
    const latest = latestManualTurns.get(contextId);
    return (
      !contextId.startsWith('task:') &&
      !busyManualContextIds.has(contextId) &&
      latest?.status === 'interrupted' &&
      latest.events.some(
        (event) => event.kind === 'user_message' && event.text.trim() !== '',
      )
    );
  };
  const isContextBusy = (context: ChatContext): boolean =>
    context.id.startsWith('task:')
      ? context.turnIds.some((turnId) => streamingTurnIds.has(turnId))
      : busyManualContextIds.has(context.id);
  // File tabs are transient, but the chat context beneath them is workspace-local.
  // Remember it independently so closing a preview or returning to a workspace restores
  // the context the user was actually working in instead of jumping to the first tab.
  const lastActiveChatTabByWorkspace = useRef(new Map<string, string>());
  const selectChatTab = useCallback(
    (id: string): void => {
      if (fixtureChatActions || ordinary)
        setSnapshot((current) =>
          current?.notice ? { ...current, notice: undefined } : current,
        );
      if (workspaceId)
        lastActiveChatTabByWorkspace.current.set(workspaceId, id);
      setActiveTab(id);
    },
    [workspaceId, fixtureChatActions, ordinary],
  );
  // Mirrors `chatContexts` for reads across an `await` (e.g. in `closeChatContext`):
  // a plain closure captured before an `await` can miss a task tab that lands (via
  // `task:turnStarted`) while an IPC round trip is in flight, silently wiping it back
  // out on the other side. The ref is committed one render behind at worst, which is
  // still far fresher than the pre-`await` snapshot.
  const chatContextsRef = useRef<ChatContext[]>(chatContexts);
  useEffect(() => {
    chatContextsRef.current = chatContexts;
  }, [chatContexts]);
  const handledInspectRequests = useRef(new Set<number>());
  const registerTaskTurn = useChatStore((state) => state.registerTaskTurn);
  const setPendingPromptForContext = useComposerStore(
    (state) => state.setPendingPromptForContext,
  );

  // Bootstrap the workspace's tab bar from the persisted `chat_contexts` rows. Main's
  // `listOrBootstrap` is the single source of truth for "at least one tab exists", so a
  // remount (or navigating away and back) rehydrates the same tabs instead of collapsing
  // them into a fresh local default.
  useEffect(() => {
    setFileTabs([]);
    setChatContexts([]);
    setActiveTab(null);
    setEditingContextId(null);
    if (offlineChat) setSnapshot(undefined);
    if (!workspaceId || (review && !ordinary)) return;
    let active = true;
    const load = async (): Promise<void> => {
      try {
        const listing = invoke('chat:contexts:list', { workspaceId });
        // Mutation grants pin the live tab IDs before validating history.
        if (fixtureChatEdit || offlineStream) {
          await listing;
          if (!active) return;
        }
        const [records, history] = await Promise.all([
          listing,
          offlineChat ? invoke('chat:history', { workspaceId }) : undefined,
        ]);
        if (!active) return;
        const manual = records.map(toChatContext);
        if (offlineChat) {
          if (
            !history ||
            manual.length === 0 ||
            (ordinary && !validOrdinaryHistory(records, history)) ||
            records.some((tab) => tab.workspaceId !== workspaceId) ||
            history.turns.some((turn) => turn.workspaceId !== workspaceId)
          ) {
            throw new Error('Invalid conversation snapshot');
          }
          const append = expectedAppend.current;
          expectedAppend.current = null;
          if (append) {
            if (!ordinary) throw new Error('Conversation changed');
            confirmOrdinaryAppend(append, records, history);
            lastActiveChatTabByWorkspace.current.set(
              workspaceId,
              append.createdId,
            );
          }
          const restoredTurns = historyToTurns(history);
          const expected = expectedAction.current;
          expectedAction.current = null;
          if (expected?.readback) {
            // An empty selection alone cannot prove the right scope. Reject
            // changes to siblings, tab metadata or the owning generation.
            const { original, membership, survivors } = expected.readback;
            if (
              !ordinary ||
              !ordinaryEditFor(history, original) ||
              JSON.stringify(records) !== membership ||
              JSON.stringify(history.turns) !== survivors ||
              (expected.scope === 'workspace' &&
                ordinaryClearFor(history, { scope: 'workspace' }))
            )
              throw new Error('Could not confirm cleared history');
          }
          if (
            fixtureForkStream &&
            expected?.scope === 'fork' &&
            (manual.length !== 3 ||
              manual[2].id !== expected.contextId ||
              !pendingForkTab(manual[2]))
          )
            throw new Error('Could not confirm the fork');
          const notice =
            expected?.workspaceId === workspaceId
              ? actionNotice(expected, manual, restoredTurns)
              : undefined;
          const attempted = firstAttempt.current;
          const spentChild =
            ordinary &&
            attempted &&
            records.some((tab) => tab.id === attempted && !tab.forkSession) &&
            !history.turns.some((turn) => turn.contextId === attempted)
              ? attempted
              : undefined;
          firstAttempt.current = null;
          setSnapshot({
            workspaceId,
            spentChild,
            turns: restoredTurns,
            notice,
            ordinaryHistory: ordinary ? history : undefined,
            ordinaryRecords: ordinary ? records : undefined,
            edit: ordinary ? ordinaryEditFor(history) : undefined,
          });
        }
        const remembered =
          lastActiveChatTabByWorkspace.current.get(workspaceId);
        const restored = restoreChatTab(
          manual.map((context) => context.id),
          remembered ?? null,
        );
        // The task-list hydration effect races this one; keep whatever it already added.
        setChatContexts((current) => [
          ...manual,
          ...current.filter((context) => context.id.startsWith('task:')),
        ]);
        // Likewise, don't clobber a task tab `task:turnStarted` may have just selected.
        setActiveTab((current) => {
          if (current !== null) return current;
          if (restored) {
            lastActiveChatTabByWorkspace.current.set(workspaceId, restored);
          }
          return restored;
        });
      } catch {
        if (active && offlineChat) {
          expectedAction.current = null;
          expectedAppend.current = null;
          focusAfterEdit.current = false;
          setSnapshot({ workspaceId, turns: null });
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [
    offlineChat,
    fixtureChatEdit,
    offlineStream,
    ordinary,
    review,
    fixtureForkStream,
    workspaceId,
    retry,
  ]);

  const upsertTaskContext = useCallback(
    (task: Pick<ScheduledTask, 'id' | 'prompt' | 'turnId'>): void => {
      if (!task.turnId) return;
      const turnId = task.turnId;
      const contextId = `task:${task.id}`;
      setChatContexts((contexts) => {
        const withoutTurn = contexts.map((context) => ({
          ...context,
          turnIds: context.turnIds.filter(
            (contextTurnId) => contextTurnId !== turnId,
          ),
        }));
        const existing = withoutTurn.find(
          (context) => context.id === contextId,
        );
        if (existing) {
          return withoutTurn.map((context) =>
            context.id === contextId
              ? {
                  ...context,
                  label: labelForTask(task.prompt),
                  turnIds: [turnId],
                }
              : context,
          );
        }
        return [
          ...withoutTurn,
          {
            id: contextId,
            label: labelForTask(task.prompt),
            turnIds: [turnId],
          },
        ];
      });
    },
    [],
  );

  useEffect(() => {
    if (!workspaceId || offlineChat) return;
    let active = true;
    void invoke('task:list', { workspaceId })
      .then((tasks) => {
        if (!active) return;
        for (const task of tasks) {
          if (task.turnId) {
            registerTaskTurn(workspaceId, task.id, task.turnId, task.prompt);
          }
          upsertTaskContext(task);
        }
      })
      .catch(() => {
        /* Task tabs can still be opened from the live start event. */
      });
    const unsubscribe = onEvent('task:turnStarted', (task) => {
      if (task.workspaceId !== workspaceId) return;
      upsertTaskContext({
        id: task.taskId,
        prompt: task.prompt,
        turnId: task.turnId,
      });
      selectChatTab(`task:${task.taskId}`);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [
    offlineChat,
    registerTaskTurn,
    selectChatTab,
    upsertTaskContext,
    workspaceId,
  ]);

  // NOTE: there is deliberately no effect assigning "unowned" turns to the active tab.
  // That was the bug: on remount every turn got dumped into whichever tab was active,
  // flattening previously-separate sessions. Manual-tab membership is now a pure derived
  // filter on the persisted `turn.contextId` (see `contextTurns` below).

  const fetchFileDiff = useCallback(
    (
      id: string,
      path: string,
      diffQuery?: Omit<DiffQuery, 'workspaceId'>,
    ): void => {
      if (!workspaceId) return;
      const requestKey = diffQueryKey(path, diffQuery);
      setFileTabs((tabs) =>
        tabs.map((tab) =>
          tab.id === id
            ? {
                ...tab,
                diffRequestKey: requestKey,
                diffStatus: 'loading',
                loadingDiff: tab.mode === 'diff',
              }
            : tab,
        ),
      );
      const request = diffQuery
        ? invoke('diff:fileQuery', {
            workspaceId,
            targetRef: diffQuery.targetRef,
            scope: diffQuery.scope,
            path,
          })
        : invoke('diff:file', { workspaceId, path });
      void request
        .then((fileDiff) => {
          const hasHunks = fileDiff.hunks.length > 0;
          setFileTabs((tabs) =>
            tabs.map((tab) =>
              tab.id === id && tab.diffRequestKey === requestKey
                ? {
                    ...tab,
                    fileDiff,
                    diffError: null,
                    loadingDiff: false,
                    diffStatus: hasHunks ? 'available' : 'none',
                    mode: hasHunks ? tab.mode : 'edit',
                  }
                : tab,
            ),
          );
        })
        .catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : String(error);
          setFileTabs((tabs) =>
            tabs.map((tab) =>
              tab.id === id && tab.diffRequestKey === requestKey
                ? {
                    ...tab,
                    fileDiff: null,
                    diffError: message,
                    loadingDiff: false,
                    diffStatus: 'error',
                    mode: 'edit',
                  }
                : tab,
            ),
          );
        });
    },
    [workspaceId],
  );

  const openFile = useCallback(
    (
      path: string,
      mode: FileTab['mode'] = 'edit',
      diffQuery?: Omit<DiffQuery, 'workspaceId'>,
    ): void => {
      if (!workspaceId) return;
      const isClaudePlan = /\/\.claude\/plans\/[^/]+\.md$/.test(path);
      const id = `file:${path}`;
      setActiveTab(id);
      setFileTabs((tabs) => {
        const existing = tabs.find((tab) => tab.id === id);
        if (existing) {
          return tabs.map((tab) =>
            tab.id === id
              ? {
                  ...tab,
                  diffQuery: diffQuery ?? null,
                  fileDiff: null,
                  diffError: null,
                  diffStatus: 'unknown',
                  diffRequestKey: null,
                  mode,
                }
              : tab,
          );
        }
        return [
          ...tabs,
          {
            id,
            path,
            source: isClaudePlan ? 'plan' : 'workspace',
            content: null,
            error: null,
            loading: true,
            mode,
            fileDiff: null,
            diffError: null,
            loadingDiff: mode === 'diff',
            diffStatus: 'unknown',
            diffQuery: diffQuery ?? null,
            diffRequestKey: null,
          },
        ];
      });

      const read = isClaudePlan
        ? invoke('plan:read', { path })
        : invoke('workspace:readFile', { workspaceId, path });
      void read
        .then((file) => {
          setFileTabs((tabs) =>
            tabs.map((tab) =>
              tab.id === id
                ? {
                    ...tab,
                    path: file.path,
                    content: file.content,
                    error: null,
                    loading: false,
                  }
                : tab,
            ),
          );
        })
        .catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : String(error);
          setFileTabs((tabs) =>
            tabs.map((tab) =>
              tab.id === id
                ? { ...tab, content: null, error: message, loading: false }
                : tab,
            ),
          );
        });
      if (!isClaudePlan) {
        fetchFileDiff(id, path, diffQuery);
      }
    },
    [fetchFileDiff, workspaceId],
  );

  useEffect(() => {
    if (
      offlineChat ||
      !inspectFileRequest ||
      inspectFileRequest.workspaceId !== workspaceId ||
      handledInspectRequests.current.has(inspectFileRequest.id)
    ) {
      return;
    }
    handledInspectRequests.current.add(inspectFileRequest.id);
    openFile(
      inspectFileRequest.path,
      inspectFileRequest.mode ?? 'edit',
      inspectFileRequest.diffQuery,
    );
  }, [offlineChat, inspectFileRequest, openFile, workspaceId]);

  const closeFileTab = (id: string): void => {
    setFileTabs((tabs) => tabs.filter((tab) => tab.id !== id));
    const remembered = workspaceId
      ? lastActiveChatTabByWorkspace.current.get(workspaceId)
      : undefined;
    const fallback =
      chatContexts.find((context) => context.id === remembered)?.id ??
      chatContexts[0]?.id ??
      null;
    if (workspaceId && fallback) {
      lastActiveChatTabByWorkspace.current.set(workspaceId, fallback);
    }
    setActiveTab((current) => (current === id ? fallback : current));
  };

  const setFileMode = (file: FileTab, mode: FileTab['mode']): void => {
    if (mode === 'diff' && file.diffStatus === 'none') return;
    if (mode === 'diff' && file.diffStatus === 'error') return;
    setFileTabs((tabs) =>
      tabs.map((tab) =>
        tab.id === file.id
          ? {
              ...tab,
              mode,
              loadingDiff:
                mode === 'diff' && tab.diffStatus === 'loading'
                  ? true
                  : tab.loadingDiff,
            }
          : tab,
      ),
    );
    if (mode === 'diff' && file.diffStatus === 'unknown') {
      fetchFileDiff(file.id, file.path, file.diffQuery ?? undefined);
    }
  };

  /**
   * Create a persisted tab, adopt the server-assigned record, and select it. Returns
   * `null` if main refused the write, in which case the tab bar is left as it was rather
   * than showing a tab that does not exist on disk.
   */
  const createChatContext = async (
    workspace: string,
    label: string,
    pendingPrompt?: string,
  ): Promise<ChatContext | null> => {
    let created: ChatContext;
    try {
      created = toChatContext(
        await invoke('chat:contexts:create', {
          workspaceId: workspace,
          label,
          initialSessionId: null,
        }),
      );
    } catch {
      return null;
    }
    if (pendingPrompt !== undefined) {
      setPendingPromptForContext(created.id, pendingPrompt);
    }
    setChatContexts((contexts) => [...contexts, created]);
    lastActiveChatTabByWorkspace.current.set(workspace, created.id);
    setActiveTab(created.id);
    return created;
  };

  // Mutations return only a selection preference. Re-read the authoritative
  // rows and transcript together, including the sidecar's final-tab replacement.
  const editFixtureTabs = async (
    write: (current: () => boolean) => Promise<string | null>,
    scope?: FixtureAction['scope'],
    readback?: ClearReadback,
  ): Promise<void> => {
    if (
      !workspaceId ||
      editRequest.current ||
      (!fixtureChatEdit &&
        !ordinaryEditor &&
        !(
          fixtureForkStream &&
          scope === 'fork' &&
          !streamingTurnIds.size &&
          !stream.hasUnconfirmed
        ))
    )
      return;
    const ticket = Symbol();
    editRequest.current = ticket;
    setEditingTabs(true);
    try {
      const selected = await write(() => editRequest.current === ticket);
      if (editRequest.current !== ticket) return;
      focusAfterEdit.current = ordinary;
      if (scope && selected)
        expectedAction.current = {
          scope,
          workspaceId,
          contextId: selected,
          readback,
        };
      if (selected)
        lastActiveChatTabByWorkspace.current.set(workspaceId, selected);
      else if (!expectedAppend.current)
        lastActiveChatTabByWorkspace.current.delete(workspaceId);
      setSnapshot(undefined);
      setRetry((n) => n + 1);
    } catch {
      if (editRequest.current !== ticket) return;
      // A lost acknowledgement can follow a commit. Retry only reads.
      if (ordinary && pendingClose?.job && stream.turns.length > 1) {
        stream.markUncertain(pendingClose.id);
        editRequest.current = null;
        setEditingTabs(false);
        return;
      }

      setSnapshot({
        workspaceId,
        turns: null,
        editFailed: true,
        clearFailed: readback ? true : undefined,
      });
    }
  };

  const startNewChat = async (): Promise<void> => {
    if (!workspaceId) return;
    if (offlineChat) {
      if (chatContexts.length >= MAX_FIXTURE_TABS || tabBusy || clearRequest)
        return;
      await editFixtureTabs(async () => {
        const edit = ordinary ? saved?.edit : invoke;
        if (!edit) throw new Error('Missing tab binding');
        const created = await edit('chat:contexts:create', {
          workspaceId,
          label: 'Untitled',
          initialSessionId: null,
        });
        if (created.workspaceId !== workspaceId) throw new Error('Invalid tab');
        return createdChatTab(
          chatContexts.map(({ id }) => id),
          created.id,
        ).activeId;
      });
      return;
    }
    await createChatContext(workspaceId, 'Untitled');
  };

  const handoffPlan = async (plan: string): Promise<void> => {
    if (!workspaceId) return;
    await createChatContext(
      workspaceId,
      'Plan implementation',
      `Implement the following approved plan in this workspace.\n\n${plan}`,
    );
  };

  const forkTurn = async (turnId: string): Promise<void> => {
    if (!workspaceId) throw new Error('workspace unavailable');
    const created = toChatContext(
      await invoke('chat:contexts:fork', { workspaceId, turnId }),
    );
    setChatContexts((contexts) => [...contexts, created]);
    lastActiveChatTabByWorkspace.current.set(workspaceId, created.id);
    setActiveTab(created.id);
  };

  const closeChatContext = async (id: string): Promise<void> => {
    const closingContext = chatContexts.find((context) => context.id === id);
    if (!closingContext) return;
    if (offlineChat) {
      if (
        (fixtureChatEdit || ordinaryEditor) &&
        !clearRequest &&
        !editRequest.current &&
        !stream.hasUnconfirmed &&
        (!tabBusy || isContextBusy(closingContext))
      )
        setPendingClose({
          id,
          selected: activeTab,
          job: stream.captureClose(id, saved?.ordinaryRecords),
          edit: saved?.edit,
          original: saved?.ordinaryHistory,
        });
      return;
    }
    const confirmed = window.confirm(
      `Close "${closingContext.label}"? All work in this session will be lost.${
        isContextBusy(closingContext)
          ? ' The running agent and any model interaction will be stopped.'
          : ''
      }`,
    );
    if (!confirmed) return;
    // Task tabs have no `chat_contexts` row — they are reconstructed from `task:list` —
    // so closing one is local after its workspace-owned model turn is stopped. Durable
    // chat contexts are stopped authoritatively by the main-side close handler, avoiding
    // a renderer race between separate stop and close commands.
    if (id.startsWith('task:')) {
      if (isContextBusy(closingContext)) {
        try {
          await forceInterrupt(id);
        } catch {
          // Closing the UI must not be gated on process teardown. The stop is best-effort;
          // a transport failure is surfaced by the turn stream rather than trapping the tab.
        }
      }
    } else {
      try {
        await invoke('chat:contexts:close', { contextId: id });
      } catch {
        // The row is still there; keep showing the tab rather than losing it from the UI.
        return;
      }
    }
    // Filter and pick the fallback active tab from `chatContextsRef`, not the pre-`await`
    // `chatContexts` closure above — a task tab can land (via `task:turnStarted` or the
    // `task:list` hydration effect) while `chat:contexts:close` is in flight, and filtering
    // the stale closure would silently wipe it back out once we set state below.
    const liveContexts = chatContextsRef.current;
    const remaining = liveContexts.filter((context) => context.id !== id);
    const fallbackId = closedChatTab(
      liveContexts.map((context) => context.id),
      id,
      id,
    ).activeId;
    setChatContexts(remaining);
    if (
      workspaceId &&
      lastActiveChatTabByWorkspace.current.get(workspaceId) === id
    ) {
      if (fallbackId) {
        lastActiveChatTabByWorkspace.current.set(workspaceId, fallbackId);
      } else {
        lastActiveChatTabByWorkspace.current.delete(workspaceId);
      }
    }
    if (remaining.length === 0) {
      // Closing the last tab: let main mint the replacement so the fresh tab is a real
      // persisted context rather than a local synthetic one.
      setActiveTab(null);
      if (workspaceId) await createChatContext(workspaceId, 'Untitled');
      return;
    }
    setActiveTab((current) => (current === id ? fallbackId : current));
  };

  const closingTab =
    fixtureChatEdit || ordinaryEditor
      ? chatContexts.find(({ id }) => id === pendingClose?.id)
      : undefined;
  const confirmFixtureClose = (): void => {
    setPendingClose(null);
    if (
      !closingTab ||
      !workspaceId ||
      !pendingClose ||
      pendingClose.selected !== activeTab
    )
      return;
    void editFixtureTabs(async (current) => {
      const { job } = pendingClose;
      if (job) {
        if (!pendingClose.original) throw new Error('Missing tab snapshot');
        const detached = await job(pendingClose.original, current);
        if (!current()) return null;
        if (detached === false) {
          // Completion won the race with confirmation. Keep this tab and
          // its sibling mounted. A new close needs its own confirmation.
          editRequest.current = null;
          setEditingTabs(false);
          return null;
        }
        if (detached) {
          const { records, history: next, previous } = detached;
          const selected = closedChatTab(
            chatContexts.map((t) => t.id),
            activeTab,
            closingTab.id,
          ).activeId;
          setChatContexts(records.map(toChatContext));
          if (selected) selectChatTab(selected);
          stream.discardDraft(closingTab.id);
          const edit = ordinaryEditFor(next, previous);
          setSnapshot((snapshot) =>
            snapshot?.turns && snapshot.workspaceId === workspaceId
              ? {
                  ...snapshot,
                  turns: snapshot.turns.filter(
                    (t) => t.contextId !== closingTab.id,
                  ),
                  ordinaryRecords: records,
                  ordinaryHistory: next,
                  edit,
                }
              : snapshot,
          );
          editRequest.current = null;
          setEditingTabs(false);
          return null;
        }
      } else {
        const edit: OrdinaryTabEdit | undefined = ordinary
          ? pendingClose.edit
          : invoke;
        if (!edit) throw new Error('Missing tab binding');
        await edit('chat:contexts:close', { contextId: closingTab.id });
      }
      if (ordinary && current()) stream.discardDraft(closingTab.id);
      return closedChatTab(
        chatContexts.map(({ id }) => id),
        activeTab,
        closingTab.id,
      ).activeId;
    });
  };

  const beginRenameContext = (context: ChatContext): void => {
    if (!allowTabActions || tabBusy || editRequest.current || clearRequest)
      return;
    setInvalidLabel(false);
    setEditingContextId(context.id);
    setContextNameDraft(context.label);
  };

  const finishRenameContext = async (): Promise<void> => {
    if (editingContextId === null) return;
    const contextId = editingContextId;
    const label = chatTabLabel(contextNameDraft);
    if (offlineChat) {
      if (
        /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(contextNameDraft) ||
        new TextEncoder().encode(contextNameDraft).length >
          MAX_FIXTURE_LABEL_BYTES
      ) {
        setInvalidLabel(true);
        return;
      }
      setEditingContextId(null);
      await editFixtureTabs(async () => {
        const edit = ordinary ? saved?.edit : invoke;
        if (!edit || tabBusy) throw new Error('Missing tab binding');
        await edit('chat:contexts:rename', { contextId, label });
        return activeTab;
      });
      return;
    }
    // Close the editor immediately so a blur can't re-enter this on the round trip.
    setEditingContextId(null);
    // Task tabs derive their label from the task prompt and have no persisted row.
    if (!contextId.startsWith('task:')) {
      try {
        // Only adopt the new label once main has persisted it.
        await invoke('chat:contexts:rename', { contextId, label });
      } catch {
        // Rename refused — leave the tab showing the label it already had.
        return;
      }
    }
    setChatContexts((contexts) =>
      contexts.map((context) =>
        context.id === contextId ? { ...context, label } : context,
      ),
    );
  };

  const activeFile = fileTabs.find((tab) => tab.id === activeTab) ?? null;
  const activeContext =
    chatContexts.find((context) => context.id === activeTab) ?? chatContexts[0];
  const activeTurnIds = new Set(activeContext?.turnIds ?? []);
  // Task tabs own their turns by id (`scheduled_tasks.turn_id`); manual tabs are the
  // persisted `chat_contexts` rows, so their turns are the ones pointing back at them.
  const contextTurns: RenderedTurn[] =
    activeContext === undefined
      ? []
      : activeContext.id.startsWith('task:')
        ? turns.filter((turn) => activeTurnIds.has(turn.turnId))
        : manualContextTurns(turns, activeContext.id);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const chatPinnedToBottom = useRef(true);
  const chatScrollContext = useRef<string | null>(null);
  const chatScrollKey = transcriptScrollKey(contextTurns);

  // The chat body owns the full-height scrollbar and the composer sticks to its bottom.
  // Auto-scroll follows streaming output
  // only while the reader remains near the bottom, and resets for a context switch.
  const handleChatScroll = (): void => {
    const element = chatScrollRef.current;
    if (!element) return;
    const distanceFromBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight;
    chatPinnedToBottom.current = distanceFromBottom < 40;
  };

  useLayoutEffect(() => {
    const contextKey = activeContext?.id ?? null;
    if (chatScrollContext.current !== contextKey) {
      chatScrollContext.current = contextKey;
      chatPinnedToBottom.current = true;
    }
    if (!chatPinnedToBottom.current) return;
    const element = chatScrollRef.current;
    if (!element) return;

    const scrollToBottom = (): void => {
      element.scrollTop = element.scrollHeight;
    };

    scrollToBottom();
    const frame = window.requestAnimationFrame(scrollToBottom);
    return () => window.cancelAnimationFrame(frame);
  }, [activeContext?.id, chatScrollKey]);
  const taskActivityTurnIds = activeContext?.id.startsWith('task:')
    ? activeContext.turnIds
    : undefined;
  const taskActivityTurnKey = taskActivityTurnIds?.join('\u0000');
  useEffect(() => {
    if (!workspaceId || offlineChat) return;
    if (activeFile || !activeContext) {
      setActivityContext(workspaceId, undefined);
      return;
    }
    setActivityContext(workspaceId, {
      contextId: activeContext.id,
      label: activeContext.label,
      ...(taskActivityTurnIds === undefined
        ? {}
        : { taskTurnIds: taskActivityTurnIds }),
      ...(activeContext.initialHarness === null ||
      activeContext.initialHarness === undefined
        ? {}
        : { initialHarness: activeContext.initialHarness }),
    });
  }, [
    activeContext?.id,
    activeContext?.initialHarness,
    activeContext?.label,
    activeFile,
    offlineChat,
    setActivityContext,
    taskActivityTurnKey,
    workspaceId,
  ]);
  // `initialSessionId` seeds a newly forked tab only. Once that tab has turns, the
  // latest turn is authoritative; falling back to the seed after a missing id would
  // resume stale provider state and skip the transcript-recovery path below.
  const contextSessionId =
    contextTurns.length === 0
      ? activeContext?.initialSessionId
      : contextTurns.at(-1)?.sessionId;
  const isPendingFork =
    contextTurns.length === 0 && activeContext?.forkSession === true;
  const promptForActiveContext = (prompt: string) =>
    prepareSessionRecoveryPrompt(prompt, contextTurns, contextSessionId);
  // The `contextId` a new turn should be filed under. A `task:` tab is synthetic — it has
  // no `chat_contexts` row (scheduler-fired turns are always `context_id = NULL`) — so
  // never send its id to `turn:start`, which validates the id and would reject the turn.
  const activeContextId =
    activeContext !== undefined && !activeContext.id.startsWith('task:')
      ? activeContext.id
      : undefined;
  const isActiveContextBusy =
    activeContext !== undefined && isContextBusy(activeContext);
  const latestTurn = contextTurns.at(-1);
  const fork =
    fixtureForkStream && activeContext && workspaceId === 'dev-workspace'
      ? forkSource(
          activeContext,
          chatContexts.indexOf(activeContext),
          saved?.turns?.filter((t) => t.contextId === activeContextId).at(-1),
        )
      : null;
  const example = ordinary
    ? saved?.ordinaryHistory?.turns.find((t) => t.sessionId !== null)
    : undefined;
  const exampleSelected = !!example && example.contextId === activeContextId;
  const fixtureComposer =
    offlineStream &&
    activeContextId &&
    (transport.disposableFixtureChatForkStream !== true ||
      (fork && !editingTabs))
      ? stream.composer(
          activeContextId,
          isActiveContextBusy,
          (ordinary || transport.disposableFixtureChatResume) && saved?.turns
            ? selectFixtureResume(activeContextId, saved.turns, isPendingFork)
            : null,
          fork ?? undefined,
          saved?.ordinaryHistory,
          editingTabs ||
            !!pendingClose ||
            !!clearRequest ||
            editingContextId !== null,
          ordinary && saved?.ordinaryRecords
            ? {
                records: saved.ordinaryRecords,
                exampleSelected,
                pending: isPendingFork,
                hasSource: !!example,
                current: () =>
                  currentView.current === view && !editRequest.current,
                onFirst: () => {
                  firstAttempt.current = activeContextId;
                },
                title: (prompt) => labelForFirstMessage(prompt, true),
              }
            : undefined,
        )
      : undefined;
  const sendFollowUp = (message: string): Promise<void> => {
    const prepared = promptForActiveContext(message);
    return sendTurn(
      prepared.prompt,
      [],
      latestTurn?.mode ?? 'default',
      latestTurn?.harness,
      // Omitting a missing session would let main resume another chat in this workspace.
      contextSessionId ?? null,
      latestTurn?.model,
      undefined,
      activeContextId,
      prepared.recovered ? message : undefined,
    );
  };
  const nameContextFromFirstMessage = (message: string): void => {
    if (
      activeContext === undefined ||
      activeContext.id.startsWith('task:') ||
      activeContext.label !== 'Untitled' ||
      contextTurns.length !== 0
    ) {
      return;
    }
    const label = labelForFirstMessage(message);
    if (label === null) return;
    const contextId = activeContext.id;
    void invoke('chat:contexts:rename', { contextId, label })
      .then(() => {
        setChatContexts((contexts) =>
          contexts.map((context) =>
            context.id === contextId && context.label === 'Untitled'
              ? { ...context, label }
              : context,
          ),
        );
      })
      .catch(() => {
        // Keep the durable label as the source of truth when persistence fails.
      });
  };
  if (!workspaceId) {
    return (
      <div
        className="flex h-full flex-col items-stretch justify-center p-6 text-base text-fg-3"
        data-testid="chat-empty"
      >
        <span className="text-center">Select a workspace to begin.</span>
      </div>
    );
  }

  if (review && !ordinary) {
    return (
      <p className="p-6 text-sm text-fg-2" role="status">
        Offline simulated chat is available only in Development.
      </p>
    );
  }

  const offlineBanner = disconnected ? (
    <div
      className="shrink-0 border-b border-border-1 bg-surface-panel px-4 py-2 text-sm text-fg-2"
      data-testid="github-pr-error"
      data-offline-disconnected="true"
      role="status"
    >
      {workspacePrError.message}
    </div>
  ) : null;
  if (offlineChat && !saved?.turns) {
    return (
      <div data-testid="chat-panel" className="flex h-full flex-col">
        {offlineBanner}
        <div className="flex flex-1 items-center justify-center gap-3 p-6 text-sm text-fg-2">
          {saved ? (
            <>
              <p role="alert" data-testid="chat-fixture-error">
                {saved.clearFailed
                  ? 'Couldn’t confirm the history change. Refresh to see saved conversations.'
                  : saved.editFailed
                    ? 'Couldn’t confirm the tab change. Retry to reload saved conversations.'
                    : 'Couldn’t load saved conversations.'}
              </p>
              <Button
                variant="ghost"
                data-testid={offlineStream ? 'chat-fixture-refresh' : undefined}
                onClick={() => setRetry((n) => n + 1)}
              >
                {offlineStream ? 'Refresh' : 'Retry'}
              </Button>
            </>
          ) : (
            <p role="status" data-testid="chat-fixture-loading">
              Loading conversations…
            </p>
          )}
        </div>
      </div>
    );
  }

  const actionsBusy =
    editingTabs || editingContextId !== null || !!pendingClose;
  const clearActions = fixtureChatActions || ordinary;
  const original =
    ordinaryEditor &&
    !tabBusy &&
    activeContextId &&
    activeContextId === activeTab
      ? saved?.ordinaryHistory
      : undefined;
  const clearContext =
    original && activeContextId && contextTurns.length
      ? ordinaryClearFor(original, {
          scope: 'context',
          contextId: activeContextId,
        })
      : undefined;
  const clearWorkspace = original
    ? ordinaryClearFor(original, { scope: 'workspace' })
    : undefined;
  const pendingClear =
    clearRequest?.workspaceId === workspaceId &&
    clearRequest.contextId === activeContextId &&
    clearRequest.readback?.original === original
      ? clearRequest.scope
      : null;
  const askClear = (scope: ClearScope, opener: HTMLButtonElement): void => {
    if (!activeContextId || editRequest.current || pendingClear || actionsBusy)
      return;
    const commit = scope === 'context' ? clearContext : clearWorkspace;
    if (ordinary && (!original || !commit || !saved?.ordinaryRecords)) return;
    // WebKit doesn't focus clicked buttons. Dialog restores this exact opener.
    opener.focus();
    setClearRequest({
      scope,
      workspaceId,
      contextId: activeContextId,
      commit,
      readback: original
        ? {
            original,
            membership: JSON.stringify(saved?.ordinaryRecords),
            survivors: JSON.stringify(
              original.turns.filter(
                (t) => scope === 'context' && t.contextId !== activeContextId,
              ),
            ),
          }
        : undefined,
    });
  };
  const freeTabs = MAX_FIXTURE_TABS - chatContexts.length;
  const canAppend = original && !actionsBusy && !clearRequest && freeTabs > 0;
  const addExample =
    canAppend &&
    freeTabs >= 2 &&
    !example &&
    !chatContexts.some((t) => t.forkSession)
      ? ordinaryExampleFor(original)
      : undefined;
  const forkExample =
    canAppend &&
    exampleSelected &&
    activeContextId &&
    latestTurn?.turnId === example.id
      ? ordinaryForkFor(original, activeContextId, example.id)
      : undefined;

  const appendOrdinary = async (commit: OrdinaryAppend, turnId?: string) => {
    const records = saved?.ordinaryRecords;
    if (
      !canAppend ||
      !records ||
      currentView.current !== view ||
      editRequest.current ||
      (turnId === undefined
        ? commit !== addExample
        : commit !== forkExample ||
          !example ||
          turnId !== example.id ||
          example.contextId !== activeContextId ||
          latestTurn?.turnId !== turnId)
    )
      return;
    await editFixtureTabs(async (current) => {
      const prefix = JSON.stringify(original.turns);
      const created = await commit();
      if (!current()) return null;
      if (!validOrdinaryAppend(created, records, turnId ? example : undefined))
        throw new Error('Unexpected conversation');
      expectedAppend.current = {
        original,
        prefix,
        membership: JSON.stringify([...records, created]),
        createdId: created.id,
        example: turnId === undefined,
      };
      return null;
    });
  };
  const canForkFixture =
    fixtureChatActions ||
    (fork?.parent &&
      chatContexts.length === 2 &&
      contextTurns.length === 1 &&
      latestTurn?.status === 'completed' &&
      latestTurn.mode !== 'plan' &&
      !streamingTurnIds.size &&
      !stream.hasUnconfirmed);
  const forkFixtureTurn = async (turnId: string): Promise<void> => {
    if (
      !canForkFixture ||
      actionsBusy ||
      pendingClear ||
      chatContexts.length >= MAX_FIXTURE_TABS ||
      !activeContextId ||
      isActiveContextBusy ||
      latestTurn?.turnId !== turnId
    )
      return;
    await editFixtureTabs(async () => {
      const created = await invoke('chat:contexts:fork', {
        workspaceId,
        turnId,
      });
      const ids = chatContexts.map(({ id }) => id);
      if (
        created.workspaceId !== workspaceId ||
        !created.forkSession ||
        (fixtureForkStream && !pendingForkTab(created)) ||
        ids.includes(created.id)
      )
        throw new Error('Invalid fork');
      return createdChatTab(ids, created.id).activeId;
    }, 'fork');
  };
  const canClearContext = ordinary
    ? !!clearContext
    : !!activeContextId && contextTurns.length > 0 && !isActiveContextBusy;
  const canClearWorkspace = ordinary
    ? !!clearWorkspace
    : !!activeContextId && turns.length > 0 && streamingTurnIds.size === 0;
  const confirmClear = (): void => {
    setClearRequest(null);
    if (
      !clearActions ||
      !pendingClear ||
      !clearRequest ||
      actionsBusy ||
      !activeContextId
    )
      return;
    if (pendingClear === 'context' ? !canClearContext : !canClearWorkspace) {
      // A superseding read can retire the grant while the dialog is open.
      // Do not let a fresh callback replace the one this user confirmed.
      if (ordinary)
        setSnapshot({ workspaceId, turns: null, clearFailed: true });
      return;
    }
    if (ordinary) {
      const { commit, readback } = clearRequest;
      if (!commit || !readback) return;
      void editFixtureTabs(
        async () => {
          await commit();
          return activeContextId;
        },
        pendingClear,
        readback,
      );
      return;
    }
    void editFixtureTabs(async () => {
      // A missing context must never promote a tab clear to a workspace clear.
      if (pendingClear === 'workspace')
        await invoke('chat:clear', { workspaceId });
      else
        await invoke('chat:clearContext', {
          workspaceId,
          contextId: activeContextId,
        });
      return activeContextId;
    }, pendingClear);
  };
  return (
    <div
      className="flex h-full min-h-0 flex-col bg-surface-app"
      data-testid="chat-panel"
    >
      {offlineBanner ??
        (workspacePrError ? (
          <div
            className="flex shrink-0 items-start justify-between gap-3 border-b border-danger bg-danger-muted px-4 py-2 text-sm text-danger"
            data-testid="github-pr-error"
            role="alert"
          >
            <span className="min-w-0 whitespace-pre-wrap">
              Could not refresh the GitHub pull request:{' '}
              {workspacePrError.message}
            </span>
            {onRetryWorkspacePr ? (
              <button
                type="button"
                className="shrink-0 rounded-2 border border-danger px-2 py-1 font-medium hover:bg-surface-panel disabled:cursor-wait disabled:opacity-60"
                disabled={workspacePrRefreshing}
                onClick={onRetryWorkspacePr}
              >
                {workspacePrRefreshing ? 'Retrying…' : 'Retry'}
              </button>
            ) : null}
          </div>
        ) : null)}
      {workspacePr ? (
        <button
          type="button"
          onClick={onOpenWorkspacePr}
          className="flex shrink-0 items-center gap-2 border-b border-border-1 bg-surface-panel px-4 py-1.5 text-left text-xs text-fg-2 hover:bg-bg-3 hover:text-fg-1"
          data-testid="chat-pr-banner"
          title={`Open pull request #${workspacePr.number} in workspace tools: ${workspacePr.title}${workspacePr.updatedAt ? ` · updated ${workspacePr.updatedAt}` : ''}`}
        >
          <GitPullRequest
            className={`h-3.5 w-3.5 ${prPresentation?.iconClass ?? 'text-fg-3'}`}
            aria-hidden
          />
          <span className="font-semibold text-fg-1">#{workspacePr.number}</span>
          <span className="min-w-0 flex-1 truncate">{workspacePr.title}</span>
          {workspacePr.author ? (
            <span className="hidden shrink-0 text-fg-3 sm:inline">
              @{workspacePr.author}
            </span>
          ) : null}
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-2xs ${prPresentation?.badgeClass ?? 'bg-bg-4 text-fg-2'}`}
          >
            {pullRequestStatus(workspacePr)}
          </span>
          {pullRequestWorkSignal(workspacePr) ? (
            <span
              className={`hidden shrink-0 rounded-full px-2 py-0.5 text-2xs lg:inline ${prPresentation?.badgeClass ?? 'bg-bg-4 text-fg-2'}`}
            >
              {pullRequestWorkSignal(workspacePr)}
            </span>
          ) : null}
        </button>
      ) : null}
      {workspace?.jiraIssue ? (
        <button
          type="button"
          onClick={onOpenWorkspaceJira}
          className="flex shrink-0 items-center gap-2 border-b border-border-1 bg-surface-panel px-4 py-1.5 text-left text-xs text-fg-2 hover:bg-bg-3 hover:text-fg-1"
          data-testid="chat-jira-banner"
          title={`Open ${workspace.jiraIssue.key} in workspace tools: ${workspace.jiraIssue.title}`}
        >
          <Ticket
            className={`h-3.5 w-3.5 ${jiraPresentation?.iconClass ?? 'text-fg-3'}`}
            aria-hidden
          />
          <span className="font-semibold text-fg-1">
            {workspace.jiraIssue.key}
          </span>
          <span className="min-w-0 flex-1 truncate">
            {workspace.jiraIssue.title}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-2xs ${jiraPresentation?.badgeClass ?? 'bg-bg-4 text-fg-2'}`}
          >
            {workspace.jiraIssue.status}
          </span>
        </button>
      ) : null}
      <div
        className="flex h-10 shrink-0 items-center gap-1 border-b border-border-1 bg-surface-panel p-1.5"
        data-testid="center-tabs"
      >
        <div
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto rounded-full bg-bg-3 p-0.5"
          role="tablist"
          aria-label="Workspace chat tabs"
        >
          {chatContexts.map((context, index) => {
            const selected = activeTab === context.id;
            const busy = isContextBusy(context);
            const interrupted = canResume(context.id);
            const tabProps = {
              'data-testid': index === 0 ? 'chat-tab' : 'chat-context-tab',
              role: 'tab',
              'aria-selected': selected,
              'aria-busy': offlineStream ? busy : undefined,
              'aria-label': interrupted
                ? `${context.label} — interrupted`
                : undefined,
            };
            const title = (
              <>
                {editingContextId === context.id ? (
                  <input
                    autoFocus
                    value={contextNameDraft}
                    aria-label="Chat context name"
                    data-testid="chat-context-name-input"
                    className="h-6 min-w-0 flex-1 rounded-1 border border-border-2 bg-surface-well px-1.5 text-center text-xs text-fg-1 outline-none focus:border-accent"
                    aria-invalid={invalidLabel}
                    onChange={(event) => {
                      setInvalidLabel(false);
                      setContextNameDraft(event.target.value);
                    }}
                    onBlur={() => void finishRenameContext()}
                    onKeyDown={(event) => {
                      if (
                        event.key === 'Enter' &&
                        !event.nativeEvent.isComposing
                      )
                        void finishRenameContext();
                      if (event.key === 'Escape') {
                        setInvalidLabel(false);
                        setEditingContextId(null);
                      }
                    }}
                  />
                ) : (
                  <button
                    ref={
                      selected && (fixtureChatActions || ordinary)
                        ? selectedTabButton
                        : undefined
                    }
                    type="button"
                    className="h-full min-w-0 flex-1 truncate text-center"
                    title={
                      !allowTabActions
                        ? context.label
                        : `${context.label}${interrupted ? ' — Work interrupted' : ''} — double-click to rename`
                    }
                    onClick={() => selectChatTab(context.id)}
                    disabled={editingTabs}
                    onDoubleClick={
                      !allowTabActions
                        ? undefined
                        : () => beginRenameContext(context)
                    }
                  >
                    {context.label}
                  </button>
                )}
                {!selected || busy || interrupted ? (
                  <span
                    className={`absolute right-3 h-2 w-2 rounded-full transition-opacity group-hover:opacity-0 ${
                      busy
                        ? 'animate-pulse bg-accent'
                        : interrupted
                          ? 'bg-warn'
                          : 'bg-fg-3'
                    }`}
                    data-testid="chat-tab-status"
                    aria-hidden="true"
                  />
                ) : null}
              </>
            );
            return (
              <div
                key={context.id}
                className={`group relative flex h-7 min-w-40 flex-1 basis-0 items-center rounded-full border px-8 text-center text-xs font-medium transition-colors ${
                  selected
                    ? 'border-border-2 bg-surface-card text-fg-1 shadow-1'
                    : 'border-transparent text-fg-3 hover:bg-surface-card hover:text-fg-1'
                }`}
                {...(ordinary ? {} : tabProps)}
              >
                {ordinary ? (
                  <div
                    {...tabProps}
                    className="flex h-full min-w-0 flex-1 items-center"
                  >
                    {title}
                  </div>
                ) : (
                  title
                )}
                {allowTabActions && (
                  <span className="absolute right-1 flex items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                    <button
                      type="button"
                      className="rounded-full p-1 text-fg-3 hover:bg-bg-3 hover:text-fg-1"
                      aria-label={`Rename ${context.label}`}
                      disabled={editingTabs || tabBusy || !!pendingClear}
                      onClick={() => beginRenameContext(context)}
                    >
                      <Pencil className="h-3 w-3" aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="rounded-full p-1 text-fg-3 hover:bg-bg-3 hover:text-fg-1"
                      aria-label={`Close ${context.label}`}
                      disabled={
                        editingTabs ||
                        stream.hasUnconfirmed ||
                        !!pendingClear ||
                        (tabBusy && !isContextBusy(context))
                      }
                      data-testid={`chat-context-close-${index}`}
                      onClick={() => void closeChatContext(context.id)}
                    >
                      <X className="h-3 w-3" aria-hidden />
                    </button>
                  </span>
                )}
              </div>
            );
          })}
          {fileTabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <div
                key={tab.id}
                className={`group relative flex h-7 min-w-40 flex-1 basis-0 items-center rounded-full border px-8 text-xs transition-colors ${
                  selected
                    ? 'border-border-2 bg-surface-card text-fg-1 shadow-1'
                    : 'border-transparent text-fg-3 hover:bg-surface-card hover:text-fg-1'
                }`}
                data-testid="chat-file-tab"
                role="tab"
                aria-selected={selected}
              >
                <button
                  type="button"
                  className="flex h-full min-w-0 flex-1 items-center justify-center gap-1"
                  title={tab.path}
                  onClick={() => setActiveTab(tab.id)}
                >
                  <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{labelForPath(tab.path)}</span>
                </button>
                {!selected ? (
                  <span
                    className="absolute right-3 h-2 w-2 rounded-full bg-fg-3 transition-opacity group-hover:opacity-0"
                    aria-hidden="true"
                  />
                ) : null}
                <button
                  type="button"
                  className="absolute right-1 rounded-full p-1 text-fg-3 opacity-0 transition-opacity hover:bg-bg-3 hover:text-fg-1 focus:opacity-100 group-hover:opacity-100"
                  aria-label={`Close ${tab.path}`}
                  onClick={() => closeFileTab(tab.id)}
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
        {allowTabActions && (
          <button
            type="button"
            className="rounded-full p-1.5 text-fg-3 transition-colors duration-fast ease-out hover:bg-bg-3 hover:text-fg-1 disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="New chat"
            data-testid="chat-new"
            disabled={
              editingTabs ||
              !!pendingClear ||
              tabBusy ||
              (offlineChat && chatContexts.length >= MAX_FIXTURE_TABS)
            }
            onClick={() => void startNewChat()}
          >
            <Plus className="h-4 w-4" aria-hidden />
          </button>
        )}
        {addExample && (
          <button
            type="button"
            data-testid="chat-fork-example"
            title={`One simulated example per temporary launch. Needs two free tabs (${freeTabs} available).`}
            className="shrink-0 rounded-full px-2 py-1 text-xs text-fg-2 hover:bg-bg-3 hover:text-fg-1"
            onClick={() => void appendOrdinary(addExample)}
          >
            Add offline fork example
          </button>
        )}
        {!offlineChat && (
          <button
            type="button"
            className="rounded-full p-1.5 text-fg-3 transition-colors duration-fast ease-out hover:bg-bg-3 hover:text-fg-1"
            aria-label="Chat history"
          >
            <History className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>
      {offlineChat ? (
        <>
          {clearActions && pendingClear && (
            <Dialog
              title={
                pendingClear === 'workspace'
                  ? 'Clear workspace history?'
                  : 'Clear this conversation?'
              }
              onClose={() => setClearRequest(null)}
              footer={
                <>
                  <Button
                    data-testid="chat-clear-cancel"
                    onClick={() => setClearRequest(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    data-testid="chat-clear-confirm"
                    variant="danger"
                    onClick={confirmClear}
                  >
                    {pendingClear === 'workspace'
                      ? 'Clear workspace history'
                      : 'Clear this conversation'}
                  </Button>
                </>
              }
            >
              {pendingClear === 'workspace' ? (
                'Hide messages from every conversation in this workspace, including closed tabs.'
              ) : (
                <>
                  Hide messages only in “{activeContext?.label}”. Other
                  conversations will stay unchanged.
                </>
              )}{' '}
              Open tabs will stay in place. You can’t undo this in the temporary
              profile.
              {ordinary &&
                ' Hidden messages still count toward storage limits.'}
            </Dialog>
          )}
          {closingTab && (
            <Dialog
              title="Close this conversation?"
              onClose={() => setPendingClose(null)}
              footer={
                <>
                  <Button
                    data-testid="chat-close-cancel"
                    onClick={() => setPendingClose(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    data-testid="chat-close-confirm"
                    variant="danger"
                    onClick={confirmFixtureClose}
                  >
                    Close tab
                  </Button>
                </>
              }
            >
              Closing “{closingTab.label}” removes this tab from the workspace.
              You won’t be able to reopen it here.
              {ordinary &&
                ' Any unsent draft in this conversation will be lost.'}
              {pendingClose?.job && ' The running reply will be stopped.'}
            </Dialog>
          )}
          {ordinary && editingTabs && (
            <div
              role="status"
              className="flex items-center justify-center gap-2 p-2 text-xs text-fg-2"
            >
              Saving conversation changes…
            </div>
          )}
          {invalidLabel && (
            <p role="alert" className="px-3 py-1 text-xs text-danger">
              Use a single line of text up to {MAX_FIXTURE_LABEL_BYTES} UTF-8
              bytes.
            </p>
          )}
          <div
            ref={chatScrollRef}
            onScroll={handleChatScroll}
            className="scrollbar-bare min-h-0 flex-1 overflow-y-auto"
            data-testid="chat-fixture-transcript"
          >
            {contextTurns.length === 0 ? (
              <p
                className="flex h-full items-center justify-center p-6 text-sm text-fg-3"
                data-testid="chat-fixture-empty"
              >
                {ordinary && isPendingFork ? (
                  <span data-testid="chat-fixture-pending" role="status">
                    {example &&
                    stream.turns.length > 0 &&
                    fixtureComposer?.blocked
                      ? 'Pending offline fork. Wait for the current reply to finish before sending your first message.'
                      : fixtureComposer?.firstMessage &&
                          !fixtureComposer.uncertain
                        ? 'Pending offline fork. Sending the first message uses the branch point once. The original messages stay in the source conversation.'
                        : 'Pending offline fork — execution unavailable.'}
                    {!example && ' The source is unavailable.'}
                  </span>
                ) : fork?.pending && !fixtureComposer?.uncertain ? (
                  <span data-testid="chat-fixture-pending">
                    Fork ready. The first message uses the original
                    conversation’s model once.
                  </span>
                ) : fixtureChatActions && isPendingFork ? (
                  <span data-testid="chat-fixture-pending">
                    Fork ready. The original messages stay in the source
                    conversation. Sending is unavailable offline.
                  </span>
                ) : ordinary &&
                  activeContextId &&
                  saved?.spentChild === activeContextId ? (
                  'The branch point was used before your first message was saved. Send starts a fresh chat.'
                ) : ordinary && example ? (
                  'No messages in this conversation. Send starts fresh. A previously used fork cannot be restarted.'
                ) : (
                  'No messages in this conversation.'
                )}
              </p>
            ) : (
              <Transcript
                turns={contextTurns}
                readOnly
                literalPrompts={offlineStream}
                onForkTurn={
                  forkExample
                    ? (turnId) => appendOrdinary(forkExample, turnId)
                    : canForkFixture && activeContextId
                      ? forkFixtureTurn
                      : undefined
                }
                isBusy={
                  actionsBusy ||
                  !!pendingClear ||
                  isActiveContextBusy ||
                  chatContexts.length >= MAX_FIXTURE_TABS
                }
              />
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-center gap-3 border-t border-border-1 bg-surface-panel px-4 py-3 text-xs text-fg-2">
            {latestTurn?.status === 'interrupted' && (
              <span
                className="flex items-center gap-1.5 font-medium text-warn"
                data-testid="chat-fixture-interrupted"
              >
                <CirclePause className="h-4 w-4" aria-hidden /> Work interrupted
              </span>
            )}
            {fixtureComposer?.resume && (
              <Button
                type="button"
                size="sm"
                variant="primary"
                data-testid="chat-fixture-resume"
                onClick={fixtureComposer.resume}
              >
                Resume
              </Button>
            )}
            <span data-testid="chat-fixture-notice" role="status">
              {fixtureForkStream && !fork
                ? 'Read-only conversation'
                : offlineStream
                  ? 'Offline simulated chat'
                  : fixtureChatActions
                    ? (saved?.notice ??
                      'Temporary profile. Sending is unavailable.')
                    : fixtureChatEdit
                      ? 'Manage tabs in this temporary profile. Sending is unavailable.'
                      : 'Viewing saved conversations. Sending and editing are unavailable.'}
            </span>
            {exampleSelected && (
              <span data-testid="chat-example-notice">
                Simulated example.{' '}
                {freeTabs
                  ? `${freeTabs} of 8 tabs free.`
                  : 'Close a tab to fork.'}{' '}
                Start a fresh launch for another example.
              </span>
            )}
            {ordinary && saved?.notice && !tabBusy && (
              <span data-testid="chat-clear-notice" role="status">
                {saved.notice}
              </span>
            )}
            {ordinary && tabBusy && (
              <span>Clear history when all replies are saved.</span>
            )}
            {clearActions && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="chat-clear-context"
                  disabled={actionsBusy || !canClearContext}
                  onClick={(event) => askClear('context', event.currentTarget)}
                >
                  Clear this conversation
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="chat-clear-workspace"
                  disabled={actionsBusy || !canClearWorkspace}
                  onClick={(event) =>
                    askClear('workspace', event.currentTarget)
                  }
                >
                  Clear workspace history
                </Button>
              </>
            )}
          </div>
          {fixtureComposer && (
            <FixtureChatComposer
              key={activeContextId}
              {...fixtureComposer}
              refresh={() => setRetry((n) => n + 1)}
            />
          )}
        </>
      ) : activeFile ? (
        <FileViewer
          key={activeFile.id}
          file={activeFile}
          onModeChange={(mode) => setFileMode(activeFile, mode)}
          onRevealFile={() =>
            activeFile.source === 'plan'
              ? invoke('file:revealInFinder', {
                  source: 'plan',
                  path: activeFile.path,
                })
              : invoke('file:revealInFinder', {
                  source: 'workspace',
                  workspaceId: workspaceId!,
                  path: activeFile.path,
                })
          }
          onCopyPath={(format) =>
            activeFile.source === 'plan'
              ? invoke('file:copyPath', {
                  source: 'plan',
                  path: activeFile.path,
                  format,
                })
              : invoke('file:copyPath', {
                  source: 'workspace',
                  workspaceId: workspaceId!,
                  path: activeFile.path,
                  format,
                })
          }
        />
      ) : (
        <div
          ref={chatScrollRef}
          onScroll={handleChatScroll}
          className="scrollbar-bare min-h-0 flex-1 overflow-y-auto"
          data-testid="chat-scroll"
        >
          <div className="flex min-h-full flex-col">
            <Transcript
              turns={contextTurns}
              workspaceId={workspaceId}
              workspace={workspace}
              project={project}
              workspacePr={workspacePr}
              jiraStatusColors={jiraSettings.statusColors}
              onOpenFile={openFile}
              isBusy={isActiveContextBusy}
              onAnswerQuestion={sendFollowUp}
              onApprovePlan={() => {
                setDefaultModeRevision((revision) => revision + 1);
                const approval =
                  'The plan is approved. Start implementing it now.';
                const prepared = promptForActiveContext(approval);
                return sendTurn(
                  prepared.prompt,
                  [],
                  'default',
                  undefined,
                  contextSessionId,
                  undefined,
                  undefined,
                  activeContextId,
                  prepared.recovered ? approval : undefined,
                );
              }}
              onHandoffPlan={(plan) => void handoffPlan(plan)}
              onForkTurn={(turnId) => forkTurn(turnId)}
            />
            <WorkspaceCreationTerminal workspaceId={workspaceId} />
            <WorkspaceArchiveTerminal workspaceId={workspaceId} />
            {activeContextId && canResume(activeContextId) ? (
              <div className="px-6">
                <div className="mx-auto flex w-full max-w-[1120px] items-center gap-3 rounded-3 border border-border-1 bg-surface-panel px-4 py-3">
                  <CirclePause
                    className="h-5 w-5 shrink-0 text-warn"
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-fg-1">
                      Work interrupted
                    </p>
                    <p className="text-xs text-fg-2">
                      Resume asks the agent to check saved progress before
                      continuing.
                      {latestTurn?.mode === 'plan'
                        ? ' Plan mode stays on.'
                        : null}
                      {latestTurn?.mode === 'auto_accept'
                        ? ' Auto-accept stays on.'
                        : null}
                    </p>
                  </div>
                  <Button
                    variant="primary"
                    onClick={() => void sendFollowUp(RESUME_PROMPT)}
                  >
                    Resume
                  </Button>
                </div>
              </div>
            ) : null}
            <Composer
              isBusy={isActiveContextBusy}
              disabled={activeContext === undefined}
              workspaceId={workspaceId}
              contextId={activeContext?.id}
              defaultModeRevision={defaultModeRevision}
              turns={contextTurns}
              initialHarness={
                isPendingFork
                  ? (activeContext?.initialHarness ?? undefined)
                  : undefined
              }
              initialModel={
                isPendingFork
                  ? (activeContext?.initialModel ?? undefined)
                  : undefined
              }
              modelSelectionLocked={isPendingFork}
              onSend={(
                prompt,
                attachments,
                mode,
                harness,
                model,
                effort,
                displayPrompt,
              ) => {
                nameContextFromFirstMessage(displayPrompt ?? prompt);
                const prepared = promptForActiveContext(prompt);
                if (isPendingFork && activeContextId !== undefined) {
                  // Main consumes the durable seed atomically when this request is
                  // accepted. Mirror that one-shot transition immediately so local
                  // clear/retry flows cannot offer the source branch again while the
                  // refreshed context list is still in flight.
                  setChatContexts((contexts) =>
                    contexts.map((context) =>
                      context.id === activeContextId
                        ? {
                            ...context,
                            initialSessionId: null,
                            forkSession: false,
                            initialHarness: null,
                            initialModel: null,
                          }
                        : context,
                    ),
                  );
                }
                return sendTurn(
                  prepared.prompt,
                  attachments,
                  mode,
                  isPendingFork
                    ? (activeContext?.initialHarness ?? undefined)
                    : harness,
                  contextSessionId,
                  isPendingFork
                    ? (activeContext?.initialModel ?? undefined)
                    : model,
                  effort,
                  activeContextId,
                  prepared.recovered
                    ? (displayPrompt ?? prompt)
                    : displayPrompt,
                  isPendingFork,
                );
              }}
              onInterrupt={() => interrupt(activeContext?.id)}
              onForceInterrupt={() => forceInterrupt(activeContext?.id)}
              onClear={() => clear(activeContext?.id)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
