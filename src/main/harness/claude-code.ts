// Claude Code harness adapter (spec §4.2, phase-doc §3.1). Implements the FROZEN
// `Harness` contract (README §6.3) over the user's installed `claude` CLI:
//   - detect(): checks `--version` plus the token-free `auth status` JSON response.
//   - startTurn(): `child_process.spawn('claude', [...])` headless with
//     `--output-format stream-json --verbose`, pipe stdout through the PURE parser
//     (`./parser`), and push normalized `AgentEvent`s into the caller's sink.
//   - interrupt(): SIGINT the child; a terminal event is ALWAYS emitted (synthesized
//     on exit if the CLI didn't emit one) so no turn is left hanging.
//
// SECURITY (heightened-scrutiny — process execution): we ALWAYS use `spawn` with an
// ARGUMENT ARRAY, never a shell string, so the workspace-derived prompt/attachments/
// cwd can never be interpreted as shell. `cwd` is the workspace worktree. Nothing from
// the prompt or CLI output is logged verbatim (no secret leakage). The child is killed
// and its listeners removed on every terminal path (no zombie `claude` processes).

import { treeKillEscalate } from '../process/kill';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { execa } from 'execa';

import type {
  AgentEvent,
  AgentAuthMethod,
  Attachment,
  DetectResult,
  Harness,
  HarnessCapabilities,
  McpServerConfig,
  StartTurnOpts,
  TurnHandle,
} from '@shared/harness';
import type { StreamSink } from '@shared/ipc';
import { AppError } from '@shared/errors';
import { logger } from '../logging';
import { preparePtyCommand } from '../process/pty-command';
import { providerLaunch } from './executable';
import {
  createClaudeStreamNormalizer,
  createJsonLineSplitter,
  extractSessionId,
} from './parser';
import type { RawPtyHandle, RawPtySpawner } from './raw-terminal';
import {
  ClaudeActivityObserver,
  type ClaudeActivityHookTrace,
} from './claudeActivityObserver';

/**
 * Minimum `claude` version we are confident speaks the stream-JSON shape the parser
 * expects. Older versions WARN (not hard-block) per Risk R4 — the contract test +
 * unknown-event tolerance are the real drift defense.
 */
const MIN_CLAUDE_VERSION = '0.2.0';
const CAPTURE_CHUNK_BYTES = 64 * 1024;

const META_CONTROL_SERVER = 'harness-meta-control';
const META_CONTROL_TOOLS = [
  'dispatch',
  'continue_dispatch',
  'await_dispatches',
  'cancel_dispatch',
].map((tool) => `mcp__${META_CONTROL_SERVER}__${tool}`);

export class ClaudeCodeHarness implements Harness {
  readonly id = 'claude_code' as const;

  constructor(
    private readonly rawPtySpawner?: RawPtySpawner,
    private readonly loginPath?: Promise<Record<string, string>>,
  ) {}

  capabilities(): HarnessCapabilities {
    return {
      supportsResume: true,
      supportsMcp: true,
      supportsPlanMode: true,
      rawTerminalFallback: true,
      supportsReadOnlyMode: true,
      supportsReadOnlyMcp: true,
      supportsScopedWriteMode: true,
      activityFidelity: {
        level: 'full',
        protocol: 'claude-stream-json+hooks-v2',
      },
    };
  }

  /**
   * Probe whether `claude` is installed and authenticated. Authentication uses the
   * CLI's token-free JSON status command; failure stays false so onboarding cannot
   * claim readiness from `--version` alone.
   */
  async detect(): Promise<DetectResult> {
    try {
      const { command, env } = await providerLaunch('claude', this.loginPath);
      const { stdout } = await execa(command, ['--version'], {
        env,
        extendEnv: false,
      });
      const version = parseVersion(stdout);
      if (version && isOlderThan(version, MIN_CLAUDE_VERSION)) {
        logger.warn(
          `[harness:claude_code] detected claude ${version} < minimum ${MIN_CLAUDE_VERSION}; stream-json output may drift`,
        );
      }
      const auth = await execa(command, ['auth', 'status'], {
        env,
        extendEnv: false,
        reject: false,
        timeout: 10_000,
      });
      const authDetails = resolveClaudeAuthDetails(
        auth.stdout,
        hasClaudeApiCredential(env),
      );
      const apiCredential = claudeApiCredential(env);
      const cliMetadata =
        authDetails.authMethod === 'cli' ? readClaudeCliMetadata() : undefined;
      return {
        installed: true,
        version,
        authenticated: authDetails.authenticated,
        authMethod: authDetails.authMethod,
        credentialHint:
          authDetails.authMethod === 'api_key' && apiCredential
            ? apiCredential.slice(-4)
            : undefined,
        ...cliMetadata,
      };
    } catch (err) {
      // ENOENT (not on PATH) or any spawn failure → not installed / not usable.
      logger.info(
        `[harness:claude_code] detect: claude not available (${errMessage(err)})`,
      );
      return { installed: false, authenticated: false };
    }
  }

  /**
   * Start a headless turn. Fresh turns receive a UUID before process launch via
   * `--session-id`, so the returned handle is immediately resumable even when provider
   * startup is slow or disconnected. Normalized `AgentEvent`s are pushed to `sink` as
   * they stream; the sink is `end()`ed exactly once on the terminal path.
   */
  async startTurn(
    opts: StartTurnOpts,
    sink: StreamSink<AgentEvent>,
  ): Promise<TurnHandle> {
    const resumeSessionId = opts.sessionId?.trim() ? opts.sessionId : undefined;
    const launchOpts =
      resumeSessionId === opts.sessionId
        ? opts
        : { ...opts, sessionId: resumeSessionId };
    const sessionId = resumeSessionId ?? randomUUID();
    let activityObserver: ClaudeActivityObserver | undefined;
    try {
      activityObserver = await ClaudeActivityObserver.create(sink);
    } catch {
      // Structured observation is optional and fail-open by design.
      logger.warn('[harness:claude_code] activity observer unavailable');
    }
    try {
      if (this.rawPtySpawner !== undefined) {
        return await this.startPtyTurn(
          launchOpts,
          sink,
          sessionId,
          activityObserver,
        );
      }
      return await this.startChildProcessTurn(
        launchOpts,
        sink,
        sessionId,
        activityObserver,
      );
    } catch (error) {
      activityObserver?.revoke();
      throw error;
    }
  }

  private async startChildProcessTurn(
    opts: StartTurnOpts,
    sink: StreamSink<AgentEvent>,
    launchSessionId: string,
    activityObserver?: ClaudeActivityObserver,
  ): Promise<TurnHandle> {
    const { command, env } = await providerLaunch('claude', this.loginPath);
    const args = buildArgs(
      opts,
      opts.sessionId === undefined ? launchSessionId : undefined,
      activityObserver?.hook,
    );
    const cleanupMcp = mcpConfigCleanup(args);
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {
        cwd: opts.workspaceDir,
        env,
        // Never a shell — args are passed as an array (command-injection defense).
        shell: false,
        // The CLI is prompt-driven through argv/temp files; stdin is unused, but keep a
        // valid fd open. Some CLI wrappers spawn helper binaries with stdio inherited;
        // closing fd 0 can make that inner spawn fail with EBADF.
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      cleanupMcp();
      throw new Error(
        formatSpawnFailure(command, args, opts.workspaceDir, err),
      );
    }

    const streamNormalizer = createClaudeStreamNormalizer();

    const forkSourceSessionId =
      opts.forkSession === true ? opts.sessionId : undefined;
    let sessionId = forkSourceSessionId === undefined ? launchSessionId : '';
    let pendingTerminal: AgentEvent | undefined;
    let terminalEmitted = false;
    let textEmitted = false;
    let answerReadyEmitted = false;
    let settled = false;
    let ended = false;

    return new Promise<TurnHandle>((resolve) => {
      const interrupt = async (): Promise<void> => {
        grace.cancel();
        // SIGINT lets `claude` flush a clean result; the 'close' handler guarantees a
        // terminal event regardless of whether it did.
        if (child.exitCode === null && !child.killed) {
          child.kill('SIGINT');
        }
        cleanupMcp();
      };

      const turnHandle: TurnHandle = { sessionId, interrupt };

      const grace = resultGrace(async () => {
        if (ended) return;
        if (
          child.exitCode === null &&
          child.signalCode === null &&
          child.pid !== undefined
        ) {
          await treeKillEscalate(child.pid).catch(() =>
            logger.warn('[harness:claude_code] process cleanup failed'),
          );
        }
        if (ended) return;
        emitTerminal({ kind: 'turn_end' });
        resolveHandle();
        endStream();
      });

      function resolveHandle(): void {
        if (settled) return;
        settled = true;
        resolve(turnHandle);
      }

      function captureSessionId(nextSessionId: string): void {
        if (nextSessionId === forkSourceSessionId) return;
        sessionId = nextSessionId;
        turnHandle.sessionId = nextSessionId;
        resolveHandle();
      }

      function endStream(): void {
        if (ended) return;
        ended = true;
        grace.cancel();
        cleanupMcp();
        activityObserver?.drainAndRevoke();
        sink.end();
      }

      function emitTerminal(fallback: AgentEvent): void {
        if (terminalEmitted) return;
        terminalEmitted = true;
        sink.push(pendingTerminal ?? fallback);
      }

      /** Feed parsed objects through the normalization table into the sink. */
      function consume(objects: unknown[]): void {
        if (ended) return;
        for (const obj of objects) {
          grace.observe(obj);
          const recordSessionId = extractSessionId(obj);
          if (recordSessionId !== undefined) {
            captureSessionId(recordSessionId);
          }
          const resultText = resultTextFallback(obj);
          if (!textEmitted && resultText !== undefined) {
            textEmitted = true;
            sink.push({ kind: 'text', delta: resultText });
          }
          for (const result of streamNormalizer.normalize(obj)) {
            if (!result) continue;
            if (result.type === 'session') {
              captureSessionId(result.sessionId);
            } else {
              if (
                result.event.kind === 'turn_end' ||
                result.event.kind === 'error'
              ) {
                if (result.event.kind === 'turn_end' && !answerReadyEmitted) {
                  answerReadyEmitted = true;
                  sink.push({
                    kind: 'session_activity',
                    operationId: `claude:answer:${sessionId || launchSessionId}`,
                    station: 'model',
                    status: 'completed',
                    at: Date.now(),
                    label: 'Answer ready',
                    source: 'claude',
                    agentType: 'coordinator',
                    mark: 'answer_ready',
                    action: 'answer_ready',
                  });
                }
                // Claude can emit a successful `result` while background agents are
                // still running, then continue streaming their output and a later
                // result. The process exit is the actual transport boundary; retain
                // only the latest terminal candidate until then.
                pendingTerminal = result.event;
                continue;
              }
              if (result.event.kind === 'text') {
                textEmitted = true;
              }
              sink.push(result.event);
            }
          }
        }
      }

      child.stdout!.setEncoding('utf8').on('data', (text: string) => {
        grace.feed(text, consume);
      });

      // stderr is diagnostic only — never echo it as content, never log it verbatim
      // (it can carry prompt/tool fragments). Length is enough to spot noise.
      child.stderr!.on('data', (buf: Buffer) => {
        logger.debug(
          `[harness:claude_code] stderr (${buf.length} bytes) for cwd=${opts.workspaceDir}`,
        );
      });

      child.on('error', (err: Error) => {
        // spawn failure (e.g. `claude` not on PATH) — surface as a terminal error.
        emitTerminal({
          kind: 'error',
          message: formatSpawnFailure(command, args, opts.workspaceDir, err),
        });
        resolveHandle();
        endStream();
      });

      child.on('close', (code: number | null, signal: string | null) => {
        consume(grace.flush());
        // Synthesize only when Claude supplied no result. A SIGINT is an intentional
        // interrupt and remains a clean terminal event for supervisor status mapping.
        emitTerminal(
          signal !== null
            ? { kind: 'turn_end' }
            : code !== null && code !== 0
              ? {
                  kind: 'error',
                  message: `claude exited with code ${code ?? 'unknown'}`,
                }
              : { kind: 'turn_end' },
        );
        resolveHandle();
        endStream();
      });

      // A normal resume keeps its existing provider id and can return immediately.
      // A fork must wait for Claude's init event because the source id is only the
      // branch point; exposing it as the new turn's id would resume the wrong branch.
      if (opts.forkSession !== true) resolveHandle();
    });
  }

  private async startPtyTurn(
    opts: StartTurnOpts,
    sink: StreamSink<AgentEvent>,
    launchSessionId: string,
    activityObserver?: ClaudeActivityObserver,
  ): Promise<TurnHandle> {
    const { command, env } = await providerLaunch('claude', this.loginPath);
    const args = buildArgs(
      opts,
      opts.sessionId === undefined ? launchSessionId : undefined,
      activityObserver?.hook,
    );
    const cleanupMcp = mcpConfigCleanup(args);
    const captureDir = mkdtempSync(join(tmpdir(), 'harness-claude-stream-'));
    const stdoutPath = join(captureDir, 'stdout');
    const stderrPath = join(captureDir, 'stderr');
    let handle: RawPtyHandle;
    try {
      const launch = await preparePtyCommand({
        privateDirectory: captureDir,
        command,
        args,
        env,
        stdoutPath,
        stderrPath,
      });
      handle = await this.rawPtySpawner!.spawn({
        workspaceId: opts.workspaceId ?? opts.workspaceDir,
        cwd: opts.workspaceDir,
        shell: launch.shell,
        args: launch.args,
        env: launch.env,
        // The PTY is only a process-launch transport here. JSON is captured via files
        // so terminal wrapping cannot corrupt newline-delimited stream-json.
        cols: 120,
        rows: 40,
      });
    } catch (err) {
      rmSync(captureDir, { recursive: true, force: true });
      cleanupMcp();
      activityObserver?.revoke();
      throw new Error(
        formatSpawnFailure(command, args, opts.workspaceDir, err),
      );
    }

    const streamNormalizer = createClaudeStreamNormalizer();

    const forkSourceSessionId =
      opts.forkSession === true ? opts.sessionId : undefined;
    let sessionId = forkSourceSessionId === undefined ? launchSessionId : '';
    let pendingTerminal: AgentEvent | undefined;
    let terminalEmitted = false;
    let textEmitted = false;
    let answerReadyEmitted = false;
    let settled = false;
    let ended = false;
    let poller: ReturnType<typeof setInterval> | undefined;
    let stdoutOffset = 0;
    const stdoutBuffer = Buffer.alloc(CAPTURE_CHUNK_BYTES);
    const stdoutDecoder = new StringDecoder('utf8');

    return new Promise<TurnHandle>((resolve) => {
      poller = setInterval(readCapturedStdout, 50);

      const interrupt = async (): Promise<void> => {
        grace.cancel();
        await handle.kill();
        // The raw PTY kill resolves after tree teardown. A lost onExit must
        // not leave a file poller, capture directory or observer behind.
        if (!ended) {
          readCapturedStdout();
          emitTerminal({ kind: 'turn_end' });
          resolveHandle();
          endStream();
        }
      };

      const forceInterrupt = async (): Promise<void> => {
        grace.cancel();
        await (handle.forceKill?.() ?? handle.kill());
        cleanupMcp();
      };

      const turnHandle: TurnHandle = {
        sessionId,
        interrupt,
        forceInterrupt,
      };

      const grace = resultGrace(async (stillCurrent) => {
        if (ended) return;
        // A newer result may have arrived between polls, with its own deadline.
        readCapturedStdout();
        if (!stillCurrent()) return;
        try {
          await handle.kill();
        } catch {
          logger.warn('[harness:claude_code] PTY cleanup failed');
        }
        if (ended) return;
        emitTerminal({ kind: 'turn_end' });
        resolveHandle();
        endStream();
      });

      function resolveHandle(): void {
        if (settled) return;
        settled = true;
        resolve(turnHandle);
      }

      function captureSessionId(nextSessionId: string): void {
        if (nextSessionId === forkSourceSessionId) return;
        sessionId = nextSessionId;
        turnHandle.sessionId = nextSessionId;
        resolveHandle();
      }

      function endStream(): void {
        if (ended) return;
        ended = true;
        grace.cancel();
        if (poller !== undefined) {
          clearInterval(poller);
          poller = undefined;
        }
        sink.end();
        rmSync(captureDir, { recursive: true, force: true });
        cleanupMcp();
        activityObserver?.drainAndRevoke();
      }

      function emitTerminal(fallback: AgentEvent): void {
        if (terminalEmitted) return;
        terminalEmitted = true;
        sink.push(pendingTerminal ?? fallback);
      }

      function consume(objects: unknown[]): void {
        if (ended) return;
        for (const obj of objects) {
          grace.observe(obj);
          const recordSessionId = extractSessionId(obj);
          if (recordSessionId !== undefined) {
            captureSessionId(recordSessionId);
          }
          const resultText = resultTextFallback(obj);
          if (!textEmitted && resultText !== undefined) {
            textEmitted = true;
            sink.push({ kind: 'text', delta: resultText });
          }
          for (const result of streamNormalizer.normalize(obj)) {
            if (!result) continue;
            if (result.type === 'session') {
              captureSessionId(result.sessionId);
            } else {
              if (
                result.event.kind === 'turn_end' ||
                result.event.kind === 'error'
              ) {
                if (result.event.kind === 'turn_end' && !answerReadyEmitted) {
                  answerReadyEmitted = true;
                  sink.push({
                    kind: 'session_activity',
                    operationId: `claude:answer:${sessionId || launchSessionId}`,
                    station: 'model',
                    status: 'completed',
                    at: Date.now(),
                    label: 'Answer ready',
                    source: 'claude',
                    agentType: 'coordinator',
                    mark: 'answer_ready',
                    action: 'answer_ready',
                  });
                }
                pendingTerminal = result.event;
                continue;
              }
              if (result.event.kind === 'text') {
                textEmitted = true;
              }
              sink.push(result.event);
            }
          }
        }
      }

      function readCapturedStdout(): void {
        // Partial messages make long captures large. Read only the new bytes up
        // to this poll's snapshot and preserve split UTF-8 across polls.
        if (ended) return;
        const end = fileSize(stdoutPath);
        while (stdoutOffset < end) {
          const count = readCaptureChunk(
            stdoutPath,
            stdoutBuffer,
            stdoutOffset,
            end,
          );
          if (count === 0) break;
          stdoutOffset += count;
          grace.feed(
            stdoutDecoder.write(stdoutBuffer.subarray(0, count)),
            consume,
          );
        }
      }

      handle.onExit(({ exitCode }) => {
        if (ended) return;
        readCapturedStdout();
        grace.feed(stdoutDecoder.end(), consume);
        consume(grace.flush());
        const stderrBytes = fileSize(stderrPath);
        if (stderrBytes > 0) {
          logger.debug(
            `[harness:claude_code] stderr (${stderrBytes} bytes) for cwd=${opts.workspaceDir}`,
          );
        }
        emitTerminal(
          exitCode !== 0
            ? {
                kind: 'error',
                message: `claude exited with code ${exitCode}`,
              }
            : { kind: 'turn_end' },
        );
        resolveHandle();
        endStream();
      });

      // A normal resume keeps its existing provider id and can return immediately.
      // A fork must wait for Claude's init event because the source id is only the
      // branch point; exposing it as the new turn's id would resume the wrong branch.
      if (opts.forkSession !== true) resolveHandle();
    });
  }
}

// A result can precede more Agent work. Only recover a quiet, successful
// top-level result. Any continuation requires a fresh result before recovery.
function resultGrace(
  onTimeout: (stillCurrent: () => boolean) => Promise<void>,
) {
  let partial = false;
  let malformed = false;
  const splitter = createJsonLineSplitter((msg) => {
    malformed = true;
    logger.warn(`[harness:claude_code] ${msg}`);
  });
  let successful = false;
  const tasks = new Set<string>();
  const retiredTasks = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  function pause(): void {
    clearTimeout(timer);
    timer = undefined;
  }
  function cancel(): void {
    successful = false;
    pause();
  }
  return {
    cancel,
    flush: () => splitter.flush(),
    feed(text: string, consume: (objects: unknown[]) => void) {
      malformed = false;
      consume(splitter.push(text));
      // Unknown output may be a continuation. Require a fresh success.
      if (malformed) cancel();
      partial = !text.endsWith('\n');
    },
    observe(obj: unknown) {
      if (!isRecord(obj)) {
        cancel();
        return;
      }
      // Heartbeats must not postpone an existing deadline. A split line
      // pauses recovery until we know whether it contains more work.
      const heartbeat =
        obj.type === 'keep_alive' || obj.type === 'rate_limit_event';
      if (heartbeat && timer) return;
      let retired = false;
      if (obj.type === 'system' && typeof obj.task_id === 'string') {
        // Terminal progress records can arrive without a separate notification.
        if (
          obj.subtype === 'task_notification' ||
          obj.status === 'completed' ||
          obj.status === 'failed' ||
          obj.status === 'stopped' ||
          obj.status === 'cancelled'
        ) {
          // A notification can repeat a terminal progress update.
          if (retiredTasks.has(obj.task_id) && successful && timer) return;
          retired = tasks.delete(obj.task_id) || retiredTasks.has(obj.task_id);
          if (retired) retiredTasks.add(obj.task_id);
        } else if (
          obj.subtype === 'task_started' ||
          obj.subtype === 'task_progress'
        ) {
          retiredTasks.delete(obj.task_id);
          tasks.add(obj.task_id);
        }
      }
      pause();
      // A worker can finish after the parent reports success. Only the
      // bookkeeping for a tracked worker may reuse that earlier result.
      if (!heartbeat && !retired) {
        successful =
          obj.type === 'result' &&
          obj.subtype === 'success' &&
          obj.is_error !== true &&
          obj.parent_tool_use_id == null;
      }
      // Silence is diagnostic only. A local server may legitimately run indefinitely.
      if (obj.type === 'assistant' || tasks.size > 0) {
        const hasResult = successful || obj.type === 'result';
        timer = setTimeout(() => {
          logger.warn(
            `[harness:claude_code] quiet stream after 120s, active tasks=${tasks.size}, result=${hasResult}`,
          );
        }, 120_000);
        timer.unref();
      }
      if (!successful || tasks.size > 0) return;
      const deadline = setTimeout(() => {
        if (partial) {
          pause();
          return;
        }
        logger.info(
          '[harness:claude_code] recovering quiet successful result after 30s',
        );
        void onTimeout(() => {
          if (timer !== deadline) return false;
          if (partial) pause();
          return !partial;
        });
      }, 30_000);
      timer = deadline;
      timer.unref();
    },
  };
}

export function parseClaudeAuthStatus(stdout: string): boolean {
  return parseClaudeAuthDetails(stdout).authenticated;
}

export function resolveClaudeAuthDetails(
  stdout: string,
  hasApiCredential: boolean,
): {
  authenticated: boolean;
  authMethod: AgentAuthMethod;
} {
  if (hasApiCredential) {
    return { authenticated: true, authMethod: 'api_key' };
  }
  return parseClaudeAuthDetails(stdout);
}

export function parseClaudeAuthDetails(stdout: string): {
  authenticated: boolean;
  authMethod: AgentAuthMethod;
} {
  try {
    const status = JSON.parse(stdout) as {
      loggedIn?: unknown;
      authMethod?: unknown;
      apiProvider?: unknown;
    };
    if (status.loggedIn !== true) {
      return { authenticated: false, authMethod: 'none' };
    }
    const method =
      typeof status.authMethod === 'string'
        ? status.authMethod.toLowerCase()
        : '';
    const apiProvider =
      typeof status.apiProvider === 'string'
        ? status.apiProvider.toLowerCase()
        : '';
    return {
      authenticated: true,
      authMethod:
        method.includes('console') ||
        method.includes('api') ||
        (apiProvider !== '' && apiProvider !== 'firstparty')
          ? 'api_key'
          : 'cli',
    };
  } catch {
    return { authenticated: false, authMethod: 'none' };
  }
}

function hasClaudeApiCredential(env: Record<string, string>): boolean {
  return claudeApiCredential(env) !== undefined;
}

function claudeApiCredential(env: Record<string, string>): string | undefined {
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) {
    const value = env[key]?.trim();
    if (value) return value;
  }
  return undefined;
}

export function parseClaudeCliMetadata(rawConfig: string): {
  providerLabel: string;
  planLabel?: string;
  authLabel: string;
  accountLabel?: string;
} {
  const fallback = { providerLabel: 'anthropic', authLabel: 'Claude login' };
  try {
    const config = JSON.parse(rawConfig) as {
      oauthAccount?: {
        emailAddress?: unknown;
        billingType?: unknown;
        organizationRateLimitTier?: unknown;
      };
    };
    const account = config.oauthAccount;
    const planSource =
      typeof account?.organizationRateLimitTier === 'string'
        ? account.organizationRateLimitTier
        : typeof account?.billingType === 'string'
          ? account.billingType
          : undefined;
    return {
      ...fallback,
      ...(planSource ? { planLabel: claudePlanLabel(planSource) } : {}),
      ...(typeof account?.emailAddress === 'string'
        ? { accountLabel: account.emailAddress }
        : {}),
    };
  } catch {
    return fallback;
  }
}

function readClaudeCliMetadata(): ReturnType<typeof parseClaudeCliMetadata> {
  try {
    return parseClaudeCliMetadata(
      readFileSync(join(homedir(), '.claude.json'), 'utf8'),
    );
  } catch {
    return parseClaudeCliMetadata('');
  }
}

function claudePlanLabel(value: string): string {
  const normalized = value.toLowerCase();
  for (const plan of ['enterprise', 'team', 'max', 'pro']) {
    if (normalized.includes(plan)) {
      return plan[0]!.toUpperCase() + plan.slice(1);
    }
  }
  return normalized.includes('subscription') ? 'Subscription' : value;
}

function formatSpawnFailure(
  command: string,
  args: readonly string[],
  cwd: string,
  err: unknown,
): string {
  const message = err instanceof Error ? err.message : String(err);
  const code = isErrnoException(err) ? err.code : undefined;
  const lines = [
    `Failed to start ${command}: ${message}`,
    `Command: ${command} ${redactPromptArgs(args).join(' ')}`,
    `Working directory: ${cwd}`,
  ];
  if (code === 'EBADF' || message.includes('EBADF')) {
    lines.push(
      'Likely cause: the CLI or one of its wrapper/helper processes tried to inherit a closed file descriptor.',
      'This is usually an Electron/process stdio issue, not a model response error.',
    );
  } else if (code === 'ENOENT') {
    lines.push(
      `Likely cause: ${command} was not found on PATH for the Electron main process.`,
    );
  }
  return lines.join('\n');
}

function redactPromptArgs(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === '-p' && i + 1 < args.length) {
      out.push(arg, '<prompt omitted>');
      i += 1;
    } else if (
      (arg === '--resume' || arg === '--session-id') &&
      i + 1 < args.length
    ) {
      out.push(arg, '<session omitted>');
      i += 1;
    } else {
      out.push(arg);
    }
  }
  return out;
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err;
}

function resultTextFallback(obj: unknown): string | undefined {
  if (!isRecord(obj)) return undefined;
  if (obj.type !== 'result') return undefined;
  if (obj.is_error === true) return undefined;
  const subtype = typeof obj.subtype === 'string' ? obj.subtype : undefined;
  if (subtype?.startsWith('error')) return undefined;
  const result = obj.result;
  return typeof result === 'string' && result !== '' ? result : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readCaptureChunk(
  path: string,
  buffer: Buffer,
  offset: number,
  end: number,
): number {
  try {
    const fd = openSync(path, 'r');
    try {
      return readSync(
        fd,
        buffer,
        0,
        Math.min(buffer.length, end - offset),
        offset,
      );
    } finally {
      closeSync(fd);
    }
  } catch {
    return 0;
  }
}

function fileSize(path: string): number {
  try {
    const stat = statSync(path);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Argument construction (spawn arg array — never a shell string)
// ---------------------------------------------------------------------------

/**
 * Build the `claude` argv for a turn. The prompt (with serialized attachments) is a
 * single `-p` argument, so no amount of workspace-derived content can inject shell.
 *
 * Exported for testing (Phase 6, Track F): it is the point where `mcpConfig` becomes
 * a written `.mcp.json` + a `--mcp-config` flag, so the MCP-passthrough test asserts
 * against it directly rather than spawning a real `claude`.
 */
export function buildArgs(
  opts: StartTurnOpts,
  freshSessionId?: string,
  activityHook?: ClaudeActivityHookTrace,
): string[] {
  const prompt = opts.prompt + serializeAttachments(opts.attachments);
  const args = [
    '-p',
    prompt,
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
  ];
  const isMetaCoordinator =
    opts.metaRunId !== undefined &&
    opts.mcpConfig.some((server) => server.name === META_CONTROL_SERVER);
  if (
    isMetaCoordinator &&
    (opts.mcpConfig.length !== 1 ||
      opts.mcpConfig[0]?.name !== META_CONTROL_SERVER)
  ) {
    throw new AppError(
      'invalid_input',
      'meta coordinator MCP configuration must contain only the control server',
    );
  }

  if (opts.sessionId) {
    args.push('--resume', opts.sessionId);
    if (opts.forkSession === true) args.push('--fork-session');
  } else if (freshSessionId) {
    args.push('--session-id', freshSessionId);
  }
  if (opts.chromeEnabled) {
    // Turn preparation grants this only for an explicit user opt-in on manual turns.
    args.push('--chrome');
  }

  const runtimeSettings: Record<string, unknown> = {};
  if (opts.claudeAutoCompactWindow !== undefined) {
    runtimeSettings.autoCompactWindow = opts.claudeAutoCompactWindow;
  }

  // Plan mode must reach Claude as an actual read-only planning turn. The renderer
  // offers a separate approval action that resumes the session in default mode.
  // Other modes remain non-blocking because Harness has no generic permission bridge.
  if (opts.mode === 'plan' || opts.readOnlyMode) {
    args.push('--permission-mode', 'plan');
  } else if (opts.scopedWriteMode || opts.metaRunId) {
    // `acceptEdits` confines built-in writes to the working tree. Bash subprocesses
    // receive an OS sandbox with no unsandboxed fallback; fail closed on hosts where
    // that provider boundary is unavailable.
    args.push('--permission-mode', 'acceptEdits');
    runtimeSettings.permissions = {
      disableBypassPermissionsMode: 'disable',
      deny: [
        'Bash(git push *)',
        'Bash(git merge *)',
        'Bash(git rebase *)',
        'Bash(gh pr *)',
      ],
    };
    runtimeSettings.sandbox = {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
    };
  } else {
    args.push('--dangerously-skip-permissions');
  }

  const hook = opts.workerDelegationTrace;
  if (hook?.hookCommand) {
    const handler = {
      type: 'command',
      command: hook.hookCommand,
      args: hook.hookArgs ?? [],
      timeout: 10,
      onFailure: 'continue',
    };
    runtimeSettings.hooks = {
      PreToolUse: [
        { matcher: 'Read', hooks: [handler] },
        { matcher: 'Bash', hooks: [handler] },
      ],
    };
  }
  if (activityHook) {
    const handler = {
      type: 'command',
      command: activityHook.command,
      args: activityHook.args,
      timeout: 2,
      async: true,
      onFailure: 'continue',
    };
    const hooks = (runtimeSettings.hooks ?? {}) as Record<string, unknown[]>;
    for (const eventName of [
      'SessionStart',
      'UserPromptSubmit',
      'PreToolUse',
      'PermissionRequest',
      'PostToolUse',
      'PostToolUseFailure',
      'PermissionDenied',
      'SubagentStart',
      'SubagentStop',
      'Stop',
      'StopFailure',
      'PreCompact',
      'PostCompact',
      'PreModelSwitch',
      'PostModelSwitch',
      'SessionEnd',
    ]) {
      const existing = hooks[eventName] ?? [];
      hooks[eventName] = [...existing, { hooks: [handler] }];
    }
    runtimeSettings.hooks = hooks;
  }
  if (Object.keys(runtimeSettings).length > 0) {
    // One temporary per-turn overlay. Never mutate project/global Claude settings.
    args.push('--settings', JSON.stringify(runtimeSettings));
  }

  // Phase 12: optional model override (e.g. `--model sonnet`). A DISCRETE argv element
  // under spawn(shell:false) — never string-interpolated. The value is validated against
  // MODEL_PATTERN at the IPC boundary before it can reach here, so a hostile string stays
  // an inert single argument rather than shell.
  if (opts.model) {
    args.push('--model', opts.model);
  }
  if (opts.effort) {
    args.push('--effort', opts.effort);
  }

  const mcpConfigPath = writeMcpConfig(opts.mcpConfig);
  if (mcpConfigPath) {
    args.push('--mcp-config', mcpConfigPath);
    if (isMetaCoordinator) {
      // Ignore user/project/global MCP configuration and allow only the broker's four
      // closed capabilities. This is the provider-side half of the broker boundary.
      args.push(
        '--strict-mcp-config',
        '--allowedTools',
        META_CONTROL_TOOLS.join(','),
      );
    }
  }

  return args;
}

/**
 * Write the MCP servers to a temp `.mcp.json` and return its path (or undefined when
 * there are none). Written OUTSIDE the workspace (a fresh tmp dir) so it never dirties
 * the user's worktree/diff. Format matches Claude Code's `--mcp-config` file schema.
 */
function writeMcpConfig(servers: McpServerConfig[]): string | undefined {
  if (!servers || servers.length === 0) {
    return undefined;
  }
  const mcpServers: Record<string, unknown> = {};
  for (const s of servers) {
    mcpServers[s.name] = {
      command: s.command,
      ...(s.args ? { args: s.args } : {}),
      ...(s.env ? { env: s.env } : {}),
    };
  }
  // mkdtemp gives a 0700 dir; write the file 0600 since MCP `env` may carry secrets
  // and the parent tmp dir is world-readable.
  const dir = mkdtempSync(join(tmpdir(), 'harness-mcp-'));
  const file = join(dir, 'mcp.json');
  writeFileSync(file, JSON.stringify({ mcpServers }, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  return file;
}

function mcpConfigCleanup(args: readonly string[]): () => void {
  const flag = args.indexOf('--mcp-config');
  const file = flag >= 0 ? args[flag + 1] : undefined;
  let cleaned = false;
  return () => {
    if (cleaned || file === undefined) return;
    cleaned = true;
    rmSync(dirname(file), { recursive: true, force: true });
  };
}

// ---------------------------------------------------------------------------
// Attachment serialization — THE Phase-4 contract
// ---------------------------------------------------------------------------
//
// Phase 4's "Send to agent" produces `diff_comment` attachments against EXACTLY this
// textual format. The block is appended to the user's prompt so the headless CLI sees
// it as ordinary prompt text (safe — it is a single `-p` argument, not shell).
//
//   [Attached file: <path>]
//   [Attached image: <path>]
//   [Diff comment on <file> lines <lineStart>-<lineEnd> (<side>)]
//   > <excerpt, each source line quoted>
//   <body>
//
// This format is FROZEN for Phase 4. Do not change the wording/structure without
// coordinating the Phase-4 producer.
function serializeAttachments(attachments: Attachment[]): string {
  if (!attachments || attachments.length === 0) {
    return '';
  }
  const blocks: string[] = [];
  for (const a of attachments) {
    if (a.type === 'file') {
      blocks.push(`[Attached file: ${a.path}]`);
    } else if (a.type === 'image') {
      blocks.push(`[Attached image: ${a.path}]`);
    } else {
      // diff_comment
      const quoted = a.excerpt
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      blocks.push(
        `[Diff comment on ${a.file} lines ${a.lineStart}-${a.lineEnd} (${a.side})]\n${quoted}\n${a.body}`,
      );
    }
  }
  return `\n\n${blocks.join('\n\n')}`;
}

// ---------------------------------------------------------------------------
// Version helpers
// ---------------------------------------------------------------------------

/** Extract a dotted numeric version (e.g. "1.2.3") from `claude --version` output. */
function parseVersion(stdout: string): string | undefined {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(stdout);
  return match ? match[0] : undefined;
}

/** True when semver `a` is strictly older than `b` (numeric, three-part, lenient). */
function isOlderThan(a: string, b: string): boolean {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10));
  const pb = b.split('.').map((n) => Number.parseInt(n, 10));
  for (let i = 0; i < 3; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da < db;
  }
  return false;
}

/** Safe message extraction from an unknown thrown value (no secret dumping). */
function errMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

// Re-export AppError use to keep the harness error code intentional/available to
// callers that wrap adapter failures (the supervisor maps terminal 'error' events).
export { AppError };
