// Transcript content: renders each turn's AgentEvents and a status/usage divider.
// ChatPanel owns the full-height scroll surface so the composer participates in the
// same page flow instead of creating a nested transcript-only scrollbar.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FolderGit2,
  GitBranch,
  GitFork,
  GitPullRequest,
  MapPin,
  Ticket,
} from 'lucide-react';
import type { PrSummary } from '@shared/github';
import type {
  AgentEvent,
  AgentQuestion,
  HarnessId,
  Usage,
} from '@shared/harness';
import type { Project, Workspace } from '@shared/models';
import type { JiraStatusColorRule } from '@shared/settings';
import type { SlashCommand } from '@shared/slash';
import type { RenderedTurn } from '@renderer/stores/chat';
import { Button } from '@renderer/components/ui';
import { TextMessage } from './TextMessage';
import { ToolCard } from './ToolCard';
import { FileEditChip } from './FileEditChip';
import { TodoList } from './TodoList';
import { ErrorCard } from './ErrorCard';
import { TurnDivider } from './TurnDivider';
import { LimitResumeOffer } from './LimitResumeOffer';
import { UserMessage } from './UserMessage';
import { UserAttachments } from './UserAttachments';
import { QuestionCard } from './QuestionCard';
import { PermissionCard } from './PermissionCard';
import { permissionFromToolResult } from './toolResults';
import { ModelActivity } from './ModelActivity';
import { StreamingElapsed } from './StreamingElapsed';
import { ActivityChip } from './ActivityChip';
import { PlanApproval } from './PlanApproval';
import { Markdown } from './markdown';
import { invoke } from '@renderer/ipc';
import { KnowledgeProposalCard } from './KnowledgeProposalCard';
import { KnowledgeContextCard } from './KnowledgeContextCard';
import { KnowledgeStatusCard } from './KnowledgeStatusCard';
import { WorkerDelegationCard } from './WorkerDelegationCard';
import { TurnActions } from './TurnActions';
import {
  pullRequestPresentation,
  pullRequestStatus,
  pullRequestWorkSignal,
} from '@renderer/features/github/prPresentation';
import { jiraStatusPresentation } from '@renderer/features/jira/statusPresentation';

function visibleUserText(text: string): string {
  const marker = text.indexOf('\n\n<project_knowledge>');
  return marker >= 0 ? text.slice(0, marker).trimEnd() : text;
}

function visibleModelText(text: string): string {
  return text
    .replace(
      /<harness_knowledge_proposal>[\s\S]*?<\/harness_knowledge_proposal>/g,
      '',
    )
    .replace(/<harness_knowledge_proposal>[\s\S]*$/g, '')
    .trimEnd();
}

function contextUsage(events: AgentEvent[]): Usage | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.kind === 'context_usage') return event.usage;
  }
  return undefined;
}

function latestTodoSnapshot(events: AgentEvent[]):
  | (AgentEvent & {
      kind: 'todo_update';
    })
  | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.kind === 'todo_update') return event;
  }
  return null;
}

function fileName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

function toolFilePath(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return undefined;
  }
  const record = input as Record<string, unknown>;
  for (const key of ['file_path', 'path', 'notebook_path']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return undefined;
}

function knowledgeSearchQuery(event: AgentEvent): string | undefined {
  if (
    event.kind !== 'tool_use' ||
    !event.name.endsWith('search_project_knowledge') ||
    typeof event.input !== 'object' ||
    event.input === null ||
    Array.isArray(event.input)
  ) {
    return undefined;
  }
  const query = (event.input as Record<string, unknown>)['query'];
  if (typeof query !== 'string') return undefined;
  const normalized = query.replace(/\s+/g, ' ').trim().slice(0, 240);
  return normalized === '' ? undefined : normalized;
}

/**
 * Final summaries often shorten paths that were already emitted by Read/Edit tools.
 * Resolve only a unique basename match; ambiguous names stay untouched rather than
 * silently opening the wrong file.
 */
function resolveTurnFilePath(path: string, events: AgentEvent[]): string {
  if (path.includes('/') || path.includes('\\')) return path;
  const candidates = new Set<string>();
  for (const event of events) {
    const candidate =
      event.kind === 'file_edit'
        ? event.path
        : event.kind === 'tool_use'
          ? toolFilePath(event.input)
          : undefined;
    if (candidate && fileName(candidate) === path) candidates.add(candidate);
  }
  return candidates.size === 1 ? [...candidates][0] : path;
}

export interface TranscriptProps {
  readOnly?: boolean;
  /** Render offline test input without activating Markdown or command parsing. */
  literalPrompts?: boolean;
  turns: RenderedTurn[];
  /** The workspace this transcript belongs to; threads into the limit-resume offer. */
  workspaceId?: string | null;
  onOpenFile?: (path: string) => void;
  onApprovePlan?: () => void;
  onHandoffPlan?: (plan: string) => void;
  onForkTurn?: (turnId: string) => void | Promise<void>;
  onAnswerQuestion?: (answer: string) => void;
  isBusy?: boolean;
  workspace?: Workspace;
  project?: Project;
  workspacePr?: PrSummary | null;
  jiraStatusColors?: readonly JiraStatusColorRule[];
}

function NewChatWorkspaceContext({
  workspace,
  project,
  workspacePr,
  jiraStatusColors,
}: {
  workspace: Workspace;
  project?: Project;
  workspacePr?: PrSummary | null;
  jiraStatusColors?: readonly JiraStatusColorRule[];
}): React.JSX.Element {
  const [baseBranch, setBaseBranch] = useState(workspace.baseBranch);

  useEffect(() => {
    let active = true;
    setBaseBranch(workspace.baseBranch);
    void invoke('git:getUpstream', { workspaceId: workspace.id })
      .then(({ upstream }) => {
        if (active && upstream) setBaseBranch(upstream);
      })
      .catch(() => {
        /* Creation-time base remains a safe fallback when live Git is unavailable. */
      });
    return () => {
      active = false;
    };
  }, [workspace.id, workspace.baseBranch]);

  const source = workspacePr
    ? null
    : workspace.prNumber !== null
      ? `PR #${workspace.prNumber}`
      : workspace.sourceKind === 'github_issue' && workspace.sourceRef
        ? `Issue #${workspace.sourceRef}`
        : workspace.sourceKind === 'linear_issue' && workspace.sourceRef
          ? workspace.sourceRef
          : null;
  const checkoutLabel =
    workspace.location === 'project' ? 'Project checkout' : 'Worktree';
  const checkoutName =
    workspace.worktreePath?.split(/[\\/]/).filter(Boolean).at(-1) ??
    'Checkout unavailable';
  const jiraPresentation = workspace.jiraIssue
    ? jiraStatusPresentation(workspace.jiraIssue.status, jiraStatusColors)
    : null;
  const prPresentation = workspacePr
    ? pullRequestPresentation(workspacePr)
    : null;

  return (
    <section
      className="mx-auto mt-8 w-full max-w-2xl rounded-4 border border-border-1 bg-surface-panel p-5 shadow-2"
      data-testid="new-chat-workspace-context"
    >
      <p className="text-xs font-medium uppercase tracking-wide text-fg-3">
        New chat in
      </p>
      <h2 className="mt-1 truncate text-lg font-semibold text-fg-1">
        {workspace.name}
      </h2>
      <p className="mt-1 text-sm text-fg-3">
        This chat starts with a fresh model context for the current workspace.
      </p>

      <dl className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 items-start gap-2">
          <GitBranch
            className="mt-0.5 h-4 w-4 shrink-0 text-accent"
            aria-hidden
          />
          <div className="min-w-0">
            <dt className="text-xs text-fg-3">Branch</dt>
            <dd
              className="truncate font-mono text-sm text-fg-1"
              title={workspace.branch}
            >
              {workspace.branch}
            </dd>
          </div>
        </div>
        <div className="flex min-w-0 items-start gap-2">
          <GitFork className="mt-0.5 h-4 w-4 shrink-0 text-fg-3" aria-hidden />
          <div className="min-w-0">
            <dt className="text-xs text-fg-3">Base branch</dt>
            <dd
              className="truncate font-mono text-sm text-fg-2"
              title={baseBranch}
            >
              {baseBranch}
            </dd>
          </div>
        </div>
        <div className="flex min-w-0 items-start gap-2">
          <FolderGit2
            className="mt-0.5 h-4 w-4 shrink-0 text-fg-3"
            aria-hidden
          />
          <div className="min-w-0">
            <dt className="text-xs text-fg-3">Project</dt>
            <dd className="truncate text-sm text-fg-2">
              {project?.name ?? 'Current project'}
            </dd>
          </div>
        </div>
        <div className="flex min-w-0 items-start gap-2">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-fg-3" aria-hidden />
          <div className="min-w-0">
            <dt className="text-xs text-fg-3">{checkoutLabel}</dt>
            <dd
              className="truncate font-mono text-sm text-fg-2"
              title={workspace.worktreePath ?? undefined}
            >
              {checkoutName}
            </dd>
          </div>
        </div>
        {source ? (
          <div className="flex min-w-0 items-start gap-2">
            <GitPullRequest
              className="mt-0.5 h-4 w-4 shrink-0 text-success"
              aria-hidden
            />
            <div className="min-w-0">
              <dt className="text-xs text-fg-3">Linked source</dt>
              <dd className="truncate text-sm text-fg-2">{source}</dd>
            </div>
          </div>
        ) : null}
        {workspacePr ? (
          <div
            className="flex min-w-0 items-start gap-2"
            data-testid="new-chat-pr-context"
          >
            <GitPullRequest
              className={`mt-0.5 h-4 w-4 shrink-0 ${prPresentation?.iconClass ?? 'text-fg-3'}`}
              aria-hidden
            />
            <div className="min-w-0">
              <dt className="text-xs text-fg-3">Pull request</dt>
              <dd className="mt-0.5 flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-sm font-semibold text-fg-1">
                  #{workspacePr.number}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-2xs ${prPresentation?.badgeClass ?? 'bg-bg-4 text-fg-2'}`}
                >
                  {pullRequestStatus(workspacePr)}
                </span>
              </dd>
              <p
                className="truncate text-xs text-fg-2"
                title={workspacePr.title}
              >
                {workspacePr.title}
                {workspacePr.author ? ` · @${workspacePr.author}` : ''}
              </p>
              {pullRequestWorkSignal(workspacePr) ? (
                <p
                  className={`text-2xs ${prPresentation?.iconClass ?? 'text-fg-3'}`}
                >
                  {pullRequestWorkSignal(workspacePr)}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
        {workspace.jiraIssue ? (
          <div
            className="flex min-w-0 items-start gap-2"
            data-testid="new-chat-jira-context"
          >
            <Ticket
              className={`mt-0.5 h-4 w-4 shrink-0 ${jiraPresentation?.iconClass ?? 'text-fg-3'}`}
              aria-hidden
            />
            <div className="min-w-0">
              <dt className="text-xs text-fg-3">Jira issue</dt>
              <dd className="mt-0.5 flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-sm font-semibold text-fg-1">
                  {workspace.jiraIssue.key}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-2xs ${jiraPresentation?.badgeClass ?? 'bg-bg-4 text-fg-2'}`}
                >
                  {workspace.jiraIssue.status}
                </span>
              </dd>
              <p
                className="truncate text-xs text-fg-2"
                title={workspace.jiraIssue.title}
              >
                {workspace.jiraIssue.title}
              </p>
            </div>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

export function transcriptScrollKey(turns: RenderedTurn[]): string {
  return turns
    .map((turn) => {
      const eventKey = turn.events
        .map((event) => {
          switch (event.kind) {
            case 'text':
              return `text:${event.delta.length}`;
            case 'user_message':
              return `user:${event.text.length}`;
            case 'user_attachments':
              return `attachments:${event.attachments.length}`;
            case 'activity':
              return `activity:${event.title}:${event.detail ?? ''}`;
            case 'context_compaction':
              return `compact:${event.trigger}:${event.preTokens}:${event.postTokens}`;
            case 'worker_delegation':
              return `worker:${event.evidence.invocationId}:${event.evidence.status}`;
            case 'tool_use':
              return `tool:${event.name}`;
            case 'file_edit':
              return `edit:${event.path}:${event.op}`;
            case 'todo_update':
              return `todo:${event.todos
                .map(
                  (todo) =>
                    `${todo.id}:${todo.status ?? (todo.done ? 'completed' : 'pending')}:${todo.body.length}`,
                )
                .join(';')}`;
            case 'error':
              return `error:${event.message.length}`;
            default:
              return event.kind;
          }
        })
        .join(',');
      return `${turn.turnId}:${turn.status}:${eventKey}`;
    })
    .join('|');
}

function compactContextTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

function compactionTitle(trigger: string): string {
  if (trigger === 'auto') return 'Context compacted automatically';
  if (trigger === 'manual') return 'Context compacted manually';
  return trigger ? `Context compacted (${trigger})` : 'Context compacted';
}

/** Render one AgentEvent to its card/component. */
function renderEvent(
  event: AgentEvent,
  key: string,
  workspaceId?: string | null,
  turnId?: string,
  toolResult?: unknown,
  onOpenFile?: (path: string) => void,
  onAnswerQuestion?: (answer: string) => void,
  questionDisabled?: boolean,
  knowledgeSearchPosition?: { index: number; total: number },
  historicalKnowledgeSearchQuery?: string,
  slashCommands?: readonly SlashCommand[],
  harness?: HarnessId,
  responseTargetId?: string,
): React.JSX.Element | null {
  switch (event.kind) {
    case 'user_message':
      return (
        <UserMessage
          key={key}
          text={visibleUserText(event.text)}
          slashCommands={slashCommands}
          harness={harness}
        />
      );
    case 'user_attachments':
      return (
        <UserAttachments
          key={key}
          workspaceId={workspaceId}
          turnId={turnId ?? ''}
          attachments={event.attachments}
        />
      );
    case 'question_request':
      return (
        <QuestionCard
          key={key}
          questions={event.questions}
          disabled={questionDisabled}
          onSubmit={onAnswerQuestion}
        />
      );
    case 'permission_request':
      return (
        <PermissionCard
          key={key}
          title={event.title}
          description={event.description}
          toolName={event.toolName}
          input={event.input}
        />
      );
    case 'text':
      {
        const visibleText = visibleModelText(event.delta);
        if (visibleText.trim() === '') return null;
        const directQuestion = directQuestionFallback(visibleText);
        if (directQuestion) {
          const recoveredQuestions = proseQuestionFallback(directQuestion);
          const question = (
            <QuestionCard
              questions={
                recoveredQuestions ?? [
                  { question: cleanQuestionText(directQuestion) },
                ]
              }
              disabled={questionDisabled}
              onSubmit={onAnswerQuestion}
            />
          );
          return responseTargetId ? (
            <div key={key} id={responseTargetId}>
              {question}
            </div>
          ) : (
            <div key={key}>{question}</div>
          );
        }
        const proseQuestions = proseQuestionFallback(visibleText);
        if (proseQuestions) {
          const leadIn = textBeforeTrailingChoicePrompt(visibleText);
          return (
            <div key={key} id={responseTargetId} className="space-y-3">
              {leadIn ? (
                <TextMessage delta={leadIn} onOpenFile={onOpenFile} />
              ) : null}
              <QuestionCard
                questions={proseQuestions}
                disabled={questionDisabled}
                onSubmit={onAnswerQuestion}
              />
            </div>
          );
        }
      }
      return (
        <div key={key} id={responseTargetId}>
          <TextMessage
            delta={visibleModelText(event.delta)}
            onOpenFile={onOpenFile}
          />
        </div>
      );
    case 'activity':
      return (
        <ActivityChip key={key} title={event.title} detail={event.detail} />
      );
    case 'context_compaction':
      return (
        <div key={key} data-testid="context-compaction-event">
          <ActivityChip
            title={`${compactionTitle(event.trigger)} · ${compactContextTokens(event.preTokens)} → ${compactContextTokens(event.postTokens)}`}
          />
        </div>
      );
    case 'worker_delegation':
      return <WorkerDelegationCard key={key} evidence={event.evidence} />;
    case 'tool_use':
      return (
        <ToolCard
          key={key}
          name={event.name}
          payload={event.input}
          result={toolResult}
          onOpenFile={onOpenFile}
        />
      );
    case 'tool_result': {
      // Results are internal agent↔tool protocol traffic. Hide successful results;
      // translate approval failures into the UI the user can actually react to.
      const permission = permissionFromToolResult(event.output);
      return permission ? <PermissionCard key={key} {...permission} /> : null;
    }
    case 'file_edit':
      return (
        <FileEditChip
          key={key}
          path={event.path}
          op={event.op}
          onOpenFile={onOpenFile}
        />
      );
    case 'todo_update':
      return <TodoList key={key} todos={event.todos} />;
    case 'knowledge_proposal':
      return workspaceId ? (
        <KnowledgeProposalCard
          key={key}
          workspaceId={workspaceId}
          projectId={event.projectId}
          count={event.proposalIds.length}
        />
      ) : null;
    case 'knowledge_context':
      return (
        <KnowledgeContextCard
          key={key}
          sources={event.sources}
          retrieval={event.retrieval}
        />
      );
    case 'knowledge_retrieval':
      return (
        <div
          key={key}
          className="mx-2 rounded-2 border border-border-1 bg-surface-card px-3 py-2 text-xs text-fg-2"
          data-testid="knowledge-retrieval-event"
        >
          {event.operation === 'search' ? (
            <>
              <span className="font-medium text-fg-1">
                Project knowledge search
                {knowledgeSearchPosition
                  ? ` ${knowledgeSearchPosition.index} of ${knowledgeSearchPosition.total}`
                  : ''}
              </span>
              {' · local search is free · '}
              {event.resultCount ?? 0} results returned
              {event.contextTokens > 0
                ? ` · ~${event.contextTokens.toLocaleString()} context tokens in ranked snippets`
                : ''}
              {(event.query ?? historicalKnowledgeSearchQuery) ? (
                <div
                  className="mt-1 truncate text-fg-3"
                  title={event.query ?? historicalKnowledgeSearchQuery}
                  data-testid="knowledge-search-query"
                >
                  Looking for:{' '}
                  <span className="text-fg-2">
                    {event.query ?? historicalKnowledgeSearchQuery}
                  </span>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <span className="font-medium text-fg-1">
                Project knowledge read
              </span>
              {event.path ? ` · ${event.path}` : ''}
              {` · ~${event.contextTokens.toLocaleString()} context tokens returned`}
              {event.truncated ? ' · truncated to the turn budget' : ''}
            </>
          )}
        </div>
      );
    case 'knowledge_extraction':
      return (
        <div
          key={key}
          className="mx-2 rounded-2 border border-border-1 bg-surface-card px-3 py-2 text-xs text-fg-2"
          data-testid="knowledge-extraction-event"
        >
          <span className="font-medium text-fg-1">
            Knowledge consolidation:{' '}
          </span>
          {event.status === 'proposed'
            ? `${event.proposalCount} proposal(s) awaiting review. Approve in Project knowledge to commit.`
            : event.status === 'failed'
              ? 'Failed to extract knowledge. No automatic commit was made.'
              : event.status === 'disabled'
                ? 'Disabled for this project.'
                : event.status === 'no_proposals'
                  ? 'The agent returned no knowledge proposal.'
                  : event.reason === 'plan'
                    ? 'Skipped for a planning turn.'
                    : 'Skipped: no eligible repository changes.'}
          {event.rejectedCount > 0
            ? ` ${event.rejectedCount} proposal(s) rejected during validation.`
            : ''}
          {event.reason === 'snapshot'
            ? ' Could not compare the turn’s repository snapshots.'
            : ''}
        </div>
      );
    case 'knowledge_status':
      return (
        <KnowledgeStatusCard
          key={key}
          status={event.status}
          provider={event.provider}
        />
      );
    case 'meta_skill_access':
      return (
        <div
          key={key}
          className="mx-2 rounded-2 border border-border-1 bg-surface-card px-3 py-2 text-xs text-fg-2"
          data-testid="meta-skill-access-event"
        >
          <div className="font-medium text-fg-1">
            Meta skills available to this turn
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 font-mono text-2xs">
            {event.skills.map((skill) => (
              <span key={`${skill.slug}:${skill.digest}`}>
                {skill.slug}@{skill.digest.slice(0, 12)}
              </span>
            ))}
          </div>
        </div>
      );
    case 'error':
      return (
        <div key={key}>
          <ErrorCard message={event.message} />
          {workspaceId ? (
            <LimitResumeOffer
              workspaceId={workspaceId}
              message={event.message}
            />
          ) : null}
        </div>
      );
    case 'turn_end':
      return null; // represented by the TurnDivider
    case 'session_activity':
      return null; // private map protocol; never transcript/search/copy content
    default:
      return null;
  }
}

/**
 * Headless agent CLIs sometimes replace an unavailable interaction tool with this
 * explanatory prefix. Keep the implementation detail out of chat and turn the actual
 * question into the same resumable UI used by native structured question events.
 */
function directQuestionFallback(text: string): string | null {
  const match =
    /(?:(?:AskUserQuestion|request_user_input)\s+(?:isn't|is not)\s+available here,\s*(?:so\s+)?I(?:'ll| will)\s+just ask directly|(?:the\s+)?structured-question tool is disabled this session,\s*so I(?:'ll| will) ask in text)\s*(?:[.:—–-]\s*)?([\s\S]+)/i.exec(
      text,
    );
  return match?.[1]?.trim() || null;
}

function cleanQuestionText(text: string): string {
  return text
    .replace(/^\s*\d+\.\s*/, '')
    .replace(/\*+/g, '')
    .replace(/^\s*[-–—]\s*/, '')
    .replace(/\s*[-–—]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function optionFromProse(
  raw: string,
): { label: string; description?: string } | null {
  const trimmed = raw.trim().replace(/^[-–—]\s*/, '');
  if (trimmed === '') return null;

  const boldEnd = trimmed.indexOf('**');
  let rawLabel = '';
  let rawDescription = '';
  if (boldEnd > 0) {
    rawLabel = trimmed.slice(0, boldEnd);
    rawDescription = trimmed.slice(boldEnd + 2);
  } else {
    const divider = /\s+[—–]\s+/.exec(trimmed);
    if (divider?.index !== undefined) {
      rawLabel = trimmed.slice(0, divider.index);
      rawDescription = trimmed.slice(divider.index + divider[0].length);
    } else {
      rawLabel = trimmed;
    }
  }

  const label = cleanQuestionText(rawLabel);
  const description = cleanQuestionText(rawDescription);
  if (label === '') return null;
  return {
    label,
    ...(description ? { description } : {}),
  };
}

function trailingChoicePromptIndex(lines: string[]): number {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (/^would you prefer\s*:\s*$/i.test(cleanQuestionText(lines[index]))) {
      return index;
    }
  }
  return -1;
}

/** Prefer an explicit final A/B choice over numbered analysis earlier in the message. */
function trailingLetteredChoice(text: string): AgentQuestion[] | null {
  const lines = text.split('\n');
  const questionIndex = trailingChoicePromptIndex(lines);
  if (questionIndex < 0) return null;

  const options = lines.slice(questionIndex + 1).flatMap((line) => {
    const match = /^\s*(?:[-*]\s*)?\*{0,2}\(([a-z])\)\*{0,2}\s*(.+)$/i.exec(
      line,
    );
    if (!match) return [];
    const option = optionFromProse(match[2]);
    return option ? [option] : [];
  });
  if (options.length < 2) return null;

  return [
    {
      header: 'Decision',
      question: 'Which option do you prefer?',
      multiSelect: false,
      options,
    },
  ];
}

function textBeforeTrailingChoicePrompt(text: string): string {
  const lines = text.split('\n');
  const questionIndex = trailingChoicePromptIndex(lines);
  return questionIndex < 0
    ? text
    : lines.slice(0, questionIndex).join('\n').trim();
}

/**
 * Models occasionally serialize a whole questionnaire onto one Markdown line. Split
 * numbered decisions first, then recover their lettered options. Requiring at least
 * one decision with two options avoids turning ordinary numbered prose into a form.
 */
function inlineNumberedQuestions(text: string): AgentQuestion[] | null {
  const marker = /(?:^|\s)\*{0,2}(\d{1,2})\.\s+/g;
  const matches = [...text.matchAll(marker)].slice(0, 12);
  if (matches.length === 0) return null;

  const questions = matches.map((match, index): AgentQuestion => {
    const start = (match.index ?? 0) + match[0].length;
    const end = matches[index + 1]?.index ?? text.length;
    const body = text.slice(start, end).trim();
    const optionMarker = /(?:^|\s)-?\s*\*{0,2}\(([a-z])\)\s*/gi;
    const optionMatches = [...body.matchAll(optionMarker)].slice(0, 8);
    const preludeEnd = optionMatches[0]?.index ?? body.length;
    const question = cleanQuestionText(body.slice(0, preludeEnd));
    const options = optionMatches
      .map((optionMatch, optionIndex) => {
        const optionStart = (optionMatch.index ?? 0) + optionMatch[0].length;
        const optionEnd = optionMatches[optionIndex + 1]?.index ?? body.length;
        return optionFromProse(body.slice(optionStart, optionEnd));
      })
      .filter(
        (option): option is { label: string; description?: string } =>
          option !== null,
      );

    return {
      id: `prose-question-${match[1]}`,
      header: `Decision ${match[1]}`,
      question,
      ...(options.length >= 2 ? { options } : {}),
    };
  });

  if (
    !questions.some((question) => (question.options?.length ?? 0) >= 2) ||
    questions.some((question) => question.question === '')
  ) {
    return null;
  }
  return questions;
}

/**
 * Recover clickable questions when a model writes a multiple-choice prompt as prose
 * instead of emitting the structured question event. This intentionally requires
 * lettered `(a)` options plus an explicit question, keeping ordinary numbered plans
 * out of the interaction UI.
 */
function proseQuestionFallback(text: string): AgentQuestion[] | null {
  const trailingChoice = trailingLetteredChoice(text);
  if (trailingChoice) return trailingChoice;

  const inlineQuestions = inlineNumberedQuestions(text);
  if (inlineQuestions) return inlineQuestions;

  const lines = text.split('\n');
  const questionIndex = lines.findIndex(
    (line) =>
      /\?\s*$/.test(cleanQuestionText(line)) &&
      /what|which|choose|select|outcome/i.test(line),
  );
  if (questionIndex < 0) return null;

  const options: Array<{ label: string; description?: string }> = [];
  let current: { label: string; description: string } | null = null;
  let scopeQuestion = '';

  const flushOption = (): void => {
    if (!current) return;
    options.push({
      label: current.label,
      ...(cleanQuestionText(current.description)
        ? { description: cleanQuestionText(current.description) }
        : {}),
    });
    current = null;
  };

  for (const line of lines.slice(questionIndex + 1)) {
    const cleanedLine = cleanQuestionText(line);
    const option = /^\s*(?:\d+\.\s*)?\(([a-z])\)\s*(.*)$/i.exec(line);
    if (option) {
      flushOption();
      current = {
        label: option[1].toLowerCase(),
        description: option[2],
      };
      continue;
    }
    if (/^scope check\s*:/i.test(cleanedLine)) {
      flushOption();
      scopeQuestion = cleanedLine.replace(/^scope check\s*:\s*/i, '');
      continue;
    }
    if (scopeQuestion) {
      if (!/\btell me\b/i.test(line)) scopeQuestion += ` ${line}`;
      continue;
    }
    if (current && line.trim() !== '' && !/\btell me\b/i.test(line)) {
      current.description += ` ${line}`;
    }
  }
  flushOption();

  if (options.length < 2) return null;
  const questions: AgentQuestion[] = [
    {
      header: 'Outcome',
      question: cleanQuestionText(lines[questionIndex]),
      options,
    },
  ];
  const cleanedScope = cleanQuestionText(scopeQuestion);
  if (cleanedScope.includes('?')) {
    questions.push({
      header: 'Scope',
      question: cleanedScope.slice(0, cleanedScope.indexOf('?') + 1),
    });
  }
  return questions;
}

function isQuestionEvent(event: AgentEvent): boolean {
  return (
    event.kind === 'question_request' ||
    (event.kind === 'text' &&
      (directQuestionFallback(event.delta) !== null ||
        proseQuestionFallback(event.delta) !== null))
  );
}

/**
 * Some harnesses emit clarification requests as ordinary text instead of a structured
 * question event. Inspect only the tail of the final model message so questions quoted
 * inside an otherwise complete plan do not suppress approval.
 */
function endsWithUserResponseRequest(events: AgentEvent[]): boolean {
  const finalText = events
    .slice()
    .reverse()
    .find((event) => event.kind === 'text');
  if (finalText?.kind !== 'text') return false;
  const tail = finalText.delta.trim().slice(-600);
  return (
    /\b(?:tell me|let me know|reply with|respond with)\b/i.test(tail) ||
    /\bplease\s+(?:answer|choose|confirm|clarify|provide|select)\b/i.test(
      tail,
    ) ||
    /\bI need to know\b/i.test(tail)
  );
}

function savedPlanPath(events: AgentEvent[]): string | null {
  for (const event of events.slice().reverse()) {
    if (
      event.kind === 'file_edit' &&
      event.op !== 'delete' &&
      /\/\.claude\/plans\/[^/]+\.md$/.test(event.path)
    ) {
      return event.path;
    }
    if (event.kind !== 'text') continue;
    const match =
      /(?:`|^|\s)(\/[^\s`]*\/\.claude\/plans\/[^\s`]+\.md)(?:`|$|\s)/m.exec(
        event.delta,
      );
    if (match?.[1]) return match[1];
  }
  return null;
}

function inlinePlanContent(events: AgentEvent[]): string {
  return events
    .filter(
      (event): event is Extract<AgentEvent, { kind: 'text' }> =>
        event.kind === 'text',
    )
    .map((event) => visibleModelText(event.delta))
    .filter((text) => text.trim() !== '')
    .join('\n\n')
    .trim();
}

function finalPlanText(events: AgentEvent[]): string {
  for (const event of events.slice().reverse()) {
    if (event.kind !== 'text') continue;
    const text = visibleModelText(event.delta).trim();
    if (text !== '') return text;
  }
  return '';
}

/**
 * A completed provider turn is only a transport fact. Claude may report a successful
 * result while background agents are still running, so approval needs positive evidence
 * that the final response is the plan (or that a saved plan artifact exists).
 */
function hasPlanEvidence(events: AgentEvent[]): boolean {
  const finalText = finalPlanText(events);
  const tail = finalText.slice(-600);
  const reportsPendingWork =
    /\b(?:agents?|tasks?|analysis|research|work)\b[^.!?\n]{0,80}\b(?:still|currently)\s+(?:running|pending|in progress)\b/i.test(
      tail,
    ) ||
    /\bwaiting\s+(?:on|for)\s+(?:the\s+)?(?:other|remaining|final|last|one|two|three|\d+)\s+(?:agents?|tasks?|results?|responses?)\b/i.test(
      tail,
    ) ||
    /\b(?:one|two|three|\d+)\s+more\s+(?:agents?|tasks?|steps?|results?)\b/i.test(
      tail,
    );
  if (reportsPendingWork) return false;
  if (savedPlanPath(events) !== null) return true;
  if (finalText === '') return false;

  const namesPlan = /\bplan\b/i.test(finalText);
  const hasPlanStructure =
    /^#{1,6}\s+\S/m.test(finalText) ||
    /^\s*(?:[-*]|\d+[.)])\s+\S/m.test(finalText);
  return namesPlan && hasPlanStructure;
}

function PlanReady({
  events,
  onApprove,
  onHandoff,
  onOpenFile,
  showApproval,
  responseElementId,
  isReading,
  onBeforeRead,
  onReadingChange,
}: {
  events: AgentEvent[];
  onApprove?: () => void;
  onHandoff?: (plan: string) => void;
  onOpenFile?: (path: string) => void;
  showApproval: boolean;
  responseElementId: string;
  isReading: boolean;
  onBeforeRead: () => void | Promise<void>;
  onReadingChange: (reading: boolean) => void;
}): React.JSX.Element {
  const path = savedPlanPath(events);
  const [content, setContent] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!path) return;
    void invoke('plan:read', { path })
      .then((plan) => {
        if (active) setContent(plan.content);
      })
      .catch(() => {
        if (active) setContent(null);
      });
    return () => {
      active = false;
    };
  }, [path]);

  const plan = content ?? (path ? '' : inlinePlanContent(events));

  return (
    <div className="space-y-3">
      {path && content ? (
        <section
          id={responseElementId}
          className="rounded-3 border border-border-1 bg-surface-panel p-5"
          data-testid="plan-preview"
        >
          <Markdown text={content} onOpenFile={onOpenFile} />
        </section>
      ) : null}
      {showApproval && onApprove && onHandoff ? (
        <PlanApproval
          onApprove={onApprove}
          onHandoff={() => onHandoff(plan)}
          canHandoff={plan !== ''}
          responseActions={
            plan !== '' ? (
              <TurnActions
                responseMarkdown={plan}
                responseElementId={responseElementId}
                canFork={false}
                isReading={isReading}
                onBeforeRead={onBeforeRead}
                onReadingChange={onReadingChange}
              />
            ) : null
          }
        />
      ) : null}
    </div>
  );
}

function isActivityEvent(event: AgentEvent): boolean {
  if (event.kind === 'tool_result') {
    return permissionFromToolResult(event.output) === null;
  }
  return (
    event.kind === 'text' ||
    event.kind === 'activity' ||
    event.kind === 'tool_use' ||
    event.kind === 'file_edit'
  );
}

function isToolActivity(event: AgentEvent): boolean {
  return event.kind === 'tool_use' || event.kind === 'file_edit';
}

/**
 * Provider metadata is persisted in event order but has no transcript UI of its own.
 * It must not split a continuous model-activity segment when providers emit a fresh
 * context snapshot or model identity between tool calls.
 */
function isActivityMetadata(event: AgentEvent): boolean {
  return (
    event.kind === 'context_usage' ||
    event.kind === 'model_info' ||
    event.kind === 'session_activity'
  );
}

/**
 * The provider-neutral event contract does not carry tool-call ids, but both CLI
 * streams preserve call/result order. Pair successful results FIFO within one model
 * activity leg, consuming file/todo results without attaching them to a generic tool.
 */
function pairToolResults(events: AgentEvent[]): Map<number, unknown> {
  const results = new Map<number, unknown>();
  const pending: Array<number | null> = [];

  events.forEach((event, index) => {
    if (event.kind === 'tool_use') {
      pending.push(index);
      return;
    }
    if (event.kind === 'file_edit' || event.kind === 'todo_update') {
      pending.push(null);
      return;
    }
    if (event.kind === 'tool_result') {
      const toolIndex = pending.shift();
      if (
        toolIndex !== undefined &&
        toolIndex !== null &&
        permissionFromToolResult(event.output) === null
      ) {
        results.set(toolIndex, event.output);
      }
      return;
    }
    if (isActivityMetadata(event)) return;
    if (event.kind === 'text' || !isActivityEvent(event)) {
      pending.length = 0;
    }
  });

  return results;
}

/**
 * Keep the latest visible model message outside the disclosure while collapsing
 * tool-heavy activity and earlier model messages. Actionable questions,
 * permissions, errors, and user messages split activity into separate segments so
 * they can never be hidden.
 */
function renderEvents(
  events: AgentEvent[],
  keyPrefix: string,
  workspaceId?: string | null,
  onOpenFile?: (path: string) => void,
  onAnswerQuestion?: (answer: string) => void,
  questionDisabled?: boolean,
  slashCommands?: readonly SlashCommand[],
  harness?: HarnessId,
  responseTargetId?: string,
  literalPrompts = false,
): React.JSX.Element[] {
  const rendered: React.JSX.Element[] = [];
  const toolResults = pairToolResults(events);
  const knowledgeSearchIndexes = events.flatMap((event, index) =>
    event.kind === 'knowledge_retrieval' && event.operation === 'search'
      ? [index]
      : [],
  );
  const knowledgeSearchPositions = new Map(
    knowledgeSearchIndexes.length > 1
      ? knowledgeSearchIndexes.map((eventIndex, index) => [
          eventIndex,
          { index: index + 1, total: knowledgeSearchIndexes.length },
        ])
      : [],
  );
  const historicalKnowledgeSearchQueries = events.flatMap((event) => {
    const query = knowledgeSearchQuery(event);
    return query ? [query] : [];
  });
  const historicalKnowledgeSearchQueryByIndex = new Map(
    knowledgeSearchIndexes.flatMap((eventIndex, index) => {
      const query = historicalKnowledgeSearchQueries[index];
      return query ? [[eventIndex, query] as const] : [];
    }),
  );
  let segmentStart = 0;
  let finalTextIndex = -1;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (
      finalTextIndex === -1 &&
      event?.kind === 'text' &&
      visibleModelText(event.delta).trim() !== ''
    ) {
      finalTextIndex = index;
    }
    if (finalTextIndex !== -1) break;
  }

  function renderActivitySegment(start: number, end: number): void {
    if (start >= end) return;
    const segment = events.slice(start, end);
    const visibleTextIndexes = segment.flatMap((event, index) =>
      event.kind === 'text' && visibleModelText(event.delta).trim() !== ''
        ? [index]
        : [],
    );
    const containsToolActivity = segment.some(isToolActivity);

    if (!containsToolActivity && visibleTextIndexes.length < 2) {
      segment.forEach((event, index) => {
        const absoluteIndex = start + index;
        const item = renderEvent(
          event,
          `${keyPrefix}-${absoluteIndex}`,
          workspaceId,
          keyPrefix,
          toolResults.get(absoluteIndex),
          onOpenFile,
          onAnswerQuestion,
          questionDisabled,
          knowledgeSearchPositions.get(absoluteIndex),
          historicalKnowledgeSearchQueryByIndex.get(absoluteIndex),
          slashCommands,
          harness,
          absoluteIndex === finalTextIndex ? responseTargetId : undefined,
        );
        if (item) rendered.push(item);
      });
      return;
    }

    const latestTextIndex = visibleTextIndexes.at(-1);
    const collapsedEvents = segment.filter(
      (_event, index) => index !== latestTextIndex,
    );
    const messageCount = collapsedEvents.filter(
      (event) =>
        event.kind === 'text' && visibleModelText(event.delta).trim() !== '',
    ).length;
    const toolCount = collapsedEvents.filter(isToolActivity).length;
    const toolNames = collapsedEvents.flatMap((event) => {
      if (event.kind === 'tool_use') return [event.name];
      if (event.kind === 'activity') return [event.title];
      if (event.kind === 'file_edit') return ['Edit'];
      if (event.kind === 'todo_update') return ['TodoWrite'];
      return [];
    });
    const children = segment.flatMap((event, index) => {
      if (latestTextIndex !== undefined && index === latestTextIndex) return [];
      const absoluteIndex = start + index;
      const item = renderEvent(
        event,
        `${keyPrefix}-${absoluteIndex}`,
        workspaceId,
        keyPrefix,
        toolResults.get(absoluteIndex),
        onOpenFile,
        onAnswerQuestion,
        questionDisabled,
        knowledgeSearchPositions.get(absoluteIndex),
        historicalKnowledgeSearchQueryByIndex.get(absoluteIndex),
        slashCommands,
        harness,
        absoluteIndex === finalTextIndex ? responseTargetId : undefined,
      );
      return item ? [item] : [];
    });

    rendered.push(
      <ModelActivity
        key={`${keyPrefix}-${start}-activity`}
        messageCount={messageCount}
        toolCount={toolCount}
        toolNames={toolNames}
      >
        {children}
      </ModelActivity>,
    );

    if (latestTextIndex === undefined) return;

    const latestText = segment[latestTextIndex];
    const absoluteIndex = start + latestTextIndex;
    const item = renderEvent(
      latestText,
      `${keyPrefix}-${absoluteIndex}`,
      workspaceId,
      keyPrefix,
      toolResults.get(absoluteIndex),
      onOpenFile,
      onAnswerQuestion,
      questionDisabled,
      knowledgeSearchPositions.get(absoluteIndex),
      historicalKnowledgeSearchQueryByIndex.get(absoluteIndex),
      slashCommands,
      harness,
      absoluteIndex === finalTextIndex ? responseTargetId : undefined,
    );
    if (item) rendered.push(item);
  }

  events.forEach((event, index) => {
    if (isActivityEvent(event) || isActivityMetadata(event)) return;
    renderActivitySegment(segmentStart, index);
    if (event.kind === 'todo_update') {
      segmentStart = index + 1;
      return;
    }
    if (literalPrompts && event.kind === 'user_message') {
      rendered.push(
        <UserMessage key={`${keyPrefix}-${index}`} literal text={event.text} />,
      );
      segmentStart = index + 1;
      return;
    }
    const item = renderEvent(
      event,
      `${keyPrefix}-${index}`,
      workspaceId,
      keyPrefix,
      toolResults.get(index),
      onOpenFile,
      onAnswerQuestion,
      questionDisabled,
      knowledgeSearchPositions.get(index),
      historicalKnowledgeSearchQueryByIndex.get(index),
      slashCommands,
      harness,
      index === finalTextIndex ? responseTargetId : undefined,
    );
    if (item) rendered.push(item);
    segmentStart = index + 1;
  });
  renderActivitySegment(segmentStart, events.length);

  return rendered;
}

export function Transcript({
  readOnly = false,
  literalPrompts = false,
  turns,
  workspaceId,
  onOpenFile,
  onApprovePlan,
  onHandoffPlan,
  onForkTurn,
  onAnswerQuestion,
  isBusy = false,
  workspace,
  project,
  workspacePr,
  jiraStatusColors,
}: TranscriptProps): React.JSX.Element {
  const readingTurnIdRef = useRef<string | null>(null);
  const [readingTurnId, setReadingTurnId] = useState<string | null>(null);
  const [slashCatalog, setSlashCatalog] = useState<{
    workspaceId: string;
    commands: SlashCommand[];
  } | null>(null);
  const slashCommands =
    workspaceId !== null &&
    workspaceId !== undefined &&
    slashCatalog?.workspaceId === workspaceId
      ? slashCatalog.commands
      : [];

  const updateReadingTurn = useCallback((turnId: string | null): void => {
    readingTurnIdRef.current = turnId;
    setReadingTurnId(turnId);
  }, []);

  useEffect(() => {
    if (readingTurnIdRef.current !== null) updateReadingTurn(null);
    return () => {
      if (readingTurnIdRef.current !== null) {
        // AppKit does not emit a completion event. Stop speech when its transcript
        // leaves the view so another workspace never inherits stale playback state.
        void invoke('speech:control', { action: 'stop' });
      }
    };
  }, [workspaceId, updateReadingTurn]);

  useEffect(() => {
    setSlashCatalog(null);
    if (workspaceId === null || workspaceId === undefined) return;
    let active = true;

    void invoke('slash:list', { workspaceId })
      .then((commands) => {
        if (!active) return;
        setSlashCatalog({
          workspaceId,
          commands: Array.isArray(commands) ? commands : [],
        });
      })
      .catch(() => {
        if (active) setSlashCatalog({ workspaceId, commands: [] });
      });

    return () => {
      active = false;
    };
  }, [workspaceId]);

  return (
    <div className="flex-1 px-6 pb-8 pt-8" data-testid="transcript">
      <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-8">
        {turns.length === 0 && workspace ? (
          <NewChatWorkspaceContext
            workspace={workspace}
            project={project}
            workspacePr={workspacePr}
            jiraStatusColors={jiraStatusColors}
          />
        ) : null}
        {turns.map((turn, index) => {
          const openTurnFile = onOpenFile
            ? (path: string) =>
                onOpenFile(resolveTurnFilePath(path, turn.events))
            : undefined;
          const responseMarkdown = finalPlanText(turn.events);
          const responseTargetId = `turn-response-${turn.turnId}`;
          const planPath = savedPlanPath(turn.events);
          const planTargetId = planPath
            ? `turn-plan-${turn.turnId}`
            : responseTargetId;
          const hasCompletedPlan =
            turn.mode === 'plan' &&
            turn.status === 'completed' &&
            !turn.events.some(isQuestionEvent) &&
            !endsWithUserResponseRequest(turn.events) &&
            hasPlanEvidence(turn.events);
          const showsPlanReady =
            hasCompletedPlan &&
            index === turns.length - 1 &&
            onApprovePlan !== undefined &&
            onHandoffPlan !== undefined;
          const showsPlanContent =
            !readOnly && (showsPlanReady || (hasCompletedPlan && planPath));
          const canFork =
            !hasCompletedPlan &&
            index === turns.length - 1 &&
            turn.status === 'completed' &&
            Boolean(turn.sessionId) &&
            (turn.harness === 'claude_code' || turn.harness === 'codex') &&
            onForkTurn !== undefined;
          const activeTodos =
            turn.status === 'streaming'
              ? latestTodoSnapshot(turn.events)
              : null;
          return (
            <div
              key={turn.turnId}
              className="space-y-4"
              data-testid="turn"
              data-status={turn.status}
            >
              <div className="space-y-3">
                {renderEvents(
                  turn.events,
                  turn.turnId,
                  workspaceId,
                  openTurnFile,
                  index === turns.length - 1 && turn.status !== 'streaming'
                    ? onAnswerQuestion
                    : undefined,
                  readOnly || isBusy || turn.status === 'streaming',
                  slashCommands,
                  turn.harness,
                  responseTargetId,
                  literalPrompts,
                )}
              </div>
              {showsPlanContent ? (
                <PlanReady
                  events={turn.events}
                  onApprove={onApprovePlan}
                  onHandoff={onHandoffPlan}
                  onOpenFile={openTurnFile}
                  showApproval={showsPlanReady}
                  responseElementId={planTargetId}
                  isReading={readingTurnId === turn.turnId}
                  onBeforeRead={async () => {
                    if (
                      readingTurnIdRef.current !== null &&
                      readingTurnIdRef.current !== turn.turnId
                    ) {
                      await invoke('speech:control', { action: 'stop' });
                      updateReadingTurn(null);
                    }
                  }}
                  onReadingChange={(reading) => {
                    if (reading) {
                      updateReadingTurn(turn.turnId);
                    } else if (readingTurnIdRef.current === turn.turnId) {
                      updateReadingTurn(null);
                    }
                  }}
                />
              ) : null}
              {readOnly && canFork && responseMarkdown !== '' && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isBusy}
                  data-testid="chat-fixture-fork"
                  onClick={() => void onForkTurn?.(turn.turnId)}
                >
                  <GitFork className="h-4 w-4" aria-hidden />
                  Fork
                </Button>
              )}
              {!readOnly &&
              !hasCompletedPlan &&
              turn.status !== 'streaming' &&
              responseMarkdown !== '' ? (
                <TurnActions
                  responseMarkdown={responseMarkdown}
                  responseElementId={responseTargetId}
                  canFork={canFork}
                  onFork={canFork ? () => onForkTurn?.(turn.turnId) : undefined}
                  isReading={readingTurnId === turn.turnId}
                  onBeforeRead={async () => {
                    if (
                      readingTurnIdRef.current !== null &&
                      readingTurnIdRef.current !== turn.turnId
                    ) {
                      await invoke('speech:control', { action: 'stop' });
                      updateReadingTurn(null);
                    }
                  }}
                  onReadingChange={(reading) => {
                    if (reading) {
                      updateReadingTurn(turn.turnId);
                    } else if (readingTurnIdRef.current === turn.turnId) {
                      updateReadingTurn(null);
                    }
                  }}
                />
              ) : null}
              {activeTodos ? <TodoList todos={activeTodos.todos} /> : null}
              {turn.status === 'streaming' ? (
                <StreamingElapsed startedAt={turn.startedAt} />
              ) : (
                <TurnDivider
                  status={turn.status}
                  usage={contextUsage(turn.events) ?? turn.usage}
                  model={turn.model}
                  costMicros={turn.costMicros}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
