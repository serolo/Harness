// Codex harness adapter (spec §4.2, phase-doc §3.1; plan Task 1). Implements the
// FROZEN `Harness` contract (README §6.3) over the user's installed `codex` CLI:
//   - detect(): checks `--version` plus the token-free `login status` exit code.
//   - startTurn(): `child_process.spawn('codex', [...])` headless with `exec --json`,
//     pipe stdout through the format-agnostic line splitter (`./parser`), normalize
//     each JSON object with the Codex-specific `normalizeCodex()`, and push the
//     resulting `AgentEvent`s into the caller's sink.
//   - interrupt(): SIGINT the child; a terminal event is ALWAYS emitted (synthesized
//     on exit if the CLI didn't emit one) so no turn is left hanging.
//
// ASSUMED CODEX STREAM FORMAT (drift risk — plan §9). The adapter is written against
// a hand-authored newline-delimited JSON shape (fixtures under ./fixtures/codex). It is
// conceptually similar to Claude Code's stream-json but uses Codex's OWN field names.
// The contract tests here prove adapter↔assumed-fixture only; they MUST be re-pinned
// against the real CLI later. Assumed against a `codex` CLI ~v0.x. Assumed events:
//
//   source object                                              → AgentEvent(s)
//   ─────────────────────────────────────────────────────────────────────────────
//   {type:'session_configured', session_id}                    → session capture
//   {type:'agent_message_delta', delta}                        → { text }
//   {type:'tool_call', name, arguments}                        → { tool_use }
//   {type:'file_change', path, kind:'add'|'modify'|'delete'}   → { file_edit }
//   {type:'turn_complete', usage?}                             → { turn_end }
//   {type:'error', message}                                    → { error }  (message only)
//   {type:<anything else>} / malformed                         → []  (forward-compat)
//
// SECURITY (heightened-scrutiny — process execution): we ALWAYS use `spawn`/`execa`
// with an ARGUMENT ARRAY, never a shell string (`shell: false`), so the workspace-
// derived prompt/attachments/cwd can never be interpreted as shell. `cwd` is the
// workspace worktree. Nothing from the prompt or CLI output is logged verbatim (no
// secret leakage — length only). The child is killed and its listeners removed on
// every terminal path (no zombie `codex` processes).

import { spawn } from 'node:child_process';
import { readFileSync, rmSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';

import { AppError } from '@shared/errors';
import type {
  AgentEvent,
  Attachment,
  DetectResult,
  Harness,
  HarnessCapabilities,
  McpServerConfig,
  SessionActivityAction,
  StartTurnOpts,
  TurnHandle,
  Usage,
} from '@shared/harness';
import type { StreamSink } from '@shared/ipc';
import { logger } from '../logging';
import { preparePtyCommand } from '../process/pty-command';
import { providerLaunch } from './executable';
import { treeKillEscalate, treeKillForce } from '../process/kill';
import {
  batchArgs,
  batchOutput,
  batchEnvironment,
  batchGuard,
  type BatchTurn,
} from './batchPolicy';
import { createJsonLineSplitter } from './parser';
import type { RawPtyHandle, RawPtySpawner } from './raw-terminal';
import {
  asRecord,
  isInteractionToolName,
  normalizeInteractionTool,
  stringField,
} from './interactions';
import { sanitizeSessionActivityObservation } from './sessionActivity';

/**
 * Minimum `codex` version we assume speaks the JSON event shape this adapter parses.
 * Older versions WARN (not hard-block) per Risk R4 — the contract test + unknown-event
 * tolerance are the real drift defense. Value is ASSUMED (no real CLI here).
 */
const MIN_CODEX_VERSION = '0.1.0';

/** How long to wait for the CLI's session line before resolving the handle anyway. */
const SESSION_RESOLVE_TIMEOUT_MS = 15_000;

/** Bound app-server negotiation so unsupported/older CLIs fall back promptly. */
const APP_SERVER_NEGOTIATION_TIMEOUT_MS = 5_000;

export class CodexHarness implements Harness {
  readonly id = 'codex' as const;

  constructor(
    private readonly rawPtySpawner?: RawPtySpawner,
    private readonly loginPath?: Promise<Record<string, string>>,
  ) {}

  capabilities(): HarnessCapabilities {
    // These reflect the Codex CLI's documented capabilities and are the exact point
    // the UI degrades on: Codex supports session resume and MCP passthrough, but has
    // no distinct plan-mode (so the plan-mode selector is hidden for it). It still
    // exposes a raw-terminal fallback like every adapter.
    return {
      supportsResume: true,
      supportsMcp: true,
      supportsPlanMode: false,
      rawTerminalFallback: true,
      supportsReadOnlyMode: true,
      // Codex exec currently cannot authorize MCP calls non-interactively without
      // the flag that also disables its sandbox. Keep coordinator eligibility false.
      supportsReadOnlyMcp: false,
      supportsScopedWriteMode: true,
      activityFidelity:
        this.rawPtySpawner?.bidirectional === true
          ? {
              level: 'degraded',
              protocol: 'app-server-v2',
              // The official v2 stream covers hooks, compaction, model reroutes,
              // approvals, agents, and background items. It has no distinct
              // per-execution skills notification.
              unavailable: ['skills'],
            }
          : {
              level: 'degraded',
              protocol: 'exec-json',
              unavailable: ['skills', 'hooks', 'memory', 'model'],
            },
    };
  }

  /**
   * Probe whether `codex` is installed and authenticated. The token-free
   * `codex login status` exit code is authoritative for onboarding readiness.
   */
  async detect(): Promise<DetectResult> {
    try {
      const { command, env } = await providerLaunch('codex', this.loginPath);
      const { stdout } = await execa(command, ['--version'], {
        env,
        extendEnv: false,
      });
      const version = parseVersion(stdout);
      if (version && isOlderThan(version, MIN_CODEX_VERSION)) {
        logger.warn(
          `[harness:codex] detected codex ${version} < minimum ${MIN_CODEX_VERSION}; JSON output may drift`,
        );
      }
      const auth = await execa(command, ['login', 'status'], {
        env,
        extendEnv: false,
        reject: false,
        timeout: 10_000,
      });
      const apiKey = env['OPENAI_API_KEY']?.trim();
      const authMethod = resolveCodexAuthMethod(
        `${auth.stdout}\n${auth.stderr}`,
        Boolean(apiKey),
        auth.exitCode === 0,
      );
      const cliMetadata =
        authMethod === 'cli' ? readCodexCliMetadata() : undefined;
      return {
        installed: true,
        version,
        authenticated: authMethod !== 'none',
        authMethod,
        credentialHint: apiKey ? apiKey.slice(-4) : undefined,
        ...cliMetadata,
      };
    } catch (err) {
      // ENOENT (not on PATH) or any spawn failure → not installed / not usable.
      logger.info(
        `[harness:codex] detect: codex not available (${errMessage(err)})`,
      );
      return { installed: false, authenticated: false };
    }
  }

  /**
   * Start a headless turn. Resolves the `TurnHandle` as soon as the session id is
   * captured from the CLI's session line (or on early exit / timeout), so a caller can
   * begin interrupting immediately. Normalized `AgentEvent`s are pushed to `sink` as
   * they stream; the sink is `end()`ed exactly once on the terminal path.
   */
  async startTurn(
    opts: StartTurnOpts,
    sink: StreamSink<AgentEvent>,
  ): Promise<TurnHandle> {
    // Batch permissions are supported only by the isolated exec path. PTYs
    // merge the parent environment and app-server can inherit user configuration.
    if ((opts as BatchTurn)[batchGuard])
      return this.startChildProcessTurn(opts, sink);
    if (this.rawPtySpawner !== undefined) {
      if (this.rawPtySpawner.bidirectional === true) {
        // A failed negotiation is not retried through exec-json: once turn/start has
        // been written, provider commitment can be ambiguous and a retry could run the
        // user's prompt twice. Older injected transports remain on the explicit
        // non-bidirectional exec-json path below.
        return this.startAppServerTurn(opts, sink);
      }
      return this.startPtyTurn(opts, sink);
    }
    return this.startChildProcessTurn(opts, sink);
  }

  private async startChildProcessTurn(
    opts: BatchTurn,
    sink: StreamSink<AgentEvent>,
  ): Promise<TurnHandle> {
    const check = opts[batchGuard];
    check?.();
    const launch = await providerLaunch('codex', this.loginPath);
    const { command } = launch;
    const env = check ? await batchEnvironment(command, opts) : launch.env;
    check?.();
    const preparedMcp = prepareCodexMcpConfig(opts.mcpConfig);
    let args: string[];
    try {
      args = buildArgs(opts, preparedMcp.override);
    } catch (error) {
      preparedMcp.cleanup();
      throw error;
    }
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {
        cwd: opts.workspaceDir,
        env,
        // Never a shell — args are passed as an array (command-injection defense).
        shell: false,
        // The CLI is prompt-driven through argv/temp files; stdin is unused, but keep a
        // valid fd open. The JS Codex wrapper spawns the native binary with stdio
        // inherited; closing fd 0 makes that inner spawn fail with EBADF.
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      preparedMcp.cleanup();
      throw new Error(
        formatSpawnFailure(command, args, opts.workspaceDir, err),
      );
    }

    // Recent exec versions wait for EOF on piped stdin even with a positional prompt.
    if (check) child.stdin?.end();
    const splitter = createJsonLineSplitter((msg) =>
      logger.warn(`[harness:codex] ${msg}`),
    );

    const forkSourceSessionId =
      opts.forkSession === true ? opts.sessionId : undefined;
    let sessionId =
      forkSourceSessionId === undefined ? (opts.sessionId ?? '') : '';
    let deferredTerminal: AgentEvent | undefined;
    let terminalEmitted = false;
    let textEmitted = false;
    let settled = false;
    let ended = false;

    return new Promise<TurnHandle>((resolve) => {
      const timer = setTimeout(resolveHandle, SESSION_RESOLVE_TIMEOUT_MS);

      const interrupt = async (): Promise<void> => {
        // SIGINT lets `codex` flush a clean result; the 'close' handler guarantees a
        // terminal event regardless of whether it did.
        if (child.exitCode === null && !child.killed) {
          if (check && child.pid) await treeKillEscalate(child.pid);
          else child.kill('SIGINT');
        }
      };

      function resolveHandle(): void {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const forceInterrupt = async () => {
          if (child.pid && child.exitCode === null && child.signalCode === null)
            await treeKillForce(child.pid);
        };
        if (check) {
          resolve({
            get sessionId() {
              return sessionId;
            },
            interrupt,
            forceInterrupt,
          });
        } else resolve({ sessionId, interrupt });
      }

      // A batch can expire during the first network handshake. Hand off
      // cancellation now and let finalization capture the eventual session id.
      if (check) resolveHandle();

      function endStream(): void {
        if (ended) return;
        ended = true;
        preparedMcp.cleanup();
        sink.end();
      }

      /** Feed parsed objects through the Codex normalization into the sink. */
      function consume(objects: unknown[]): void {
        for (const obj of objects) {
          const fallbackText = finalTextFallback(obj);
          if (!textEmitted && fallbackText !== undefined) {
            textEmitted = true;
            sink.push({ kind: 'text', delta: fallbackText });
          }
          for (const result of normalizeCodex(obj)) {
            if (result.type === 'session') {
              if (result.sessionId === forkSourceSessionId) continue;
              sessionId = result.sessionId;
              resolveHandle(); // session known → the handle is now authoritative
            } else {
              if (check) result.event = batchOutput(result.event);
              if (
                result.event.kind === 'turn_end' ||
                result.event.kind === 'error'
              ) {
                // Keep the reservation, timeout and cancellation handle until
                // the batch provider has actually exited, even after JSON success.
                if (check) {
                  if (!deferredTerminal || result.event.kind === 'error')
                    deferredTerminal = result.event;
                  continue;
                }
                terminalEmitted = true;
              }
              if (result.event.kind === 'text') {
                textEmitted = true;
              }
              sink.push(result.event);
            }
          }
        }
      }

      child.stdout!.on('data', (buf: Buffer) => {
        consume(splitter.push(buf.toString('utf8')));
      });

      // stderr is diagnostic only — never echo it as content, never log it verbatim
      // (it can carry prompt/tool fragments). Length is enough to spot noise.
      child.stderr!.on('data', (buf: Buffer) => {
        logger.debug(
          `[harness:codex] stderr (${buf.length} bytes) for cwd=${opts.workspaceDir}`,
        );
      });

      child.on('error', (err: Error) => {
        // spawn failure (e.g. `codex` not on PATH) — surface as a terminal error.
        if (!terminalEmitted) {
          sink.push({
            kind: 'error',
            message: formatSpawnFailure(command, args, opts.workspaceDir, err),
          });
          terminalEmitted = true;
        }
        resolveHandle();
        endStream();
      });

      child.on('close', (code: number | null, signal: string | null) => {
        consume(splitter.flush());
        if (!terminalEmitted) {
          // Synthesize a terminal event so the turn never hangs (interrupt or crash).
          if (check) {
            sink.push(
              deferredTerminal &&
                (deferredTerminal.kind === 'error' || (code === 0 && !signal))
                ? deferredTerminal
                : {
                    kind: 'error',
                    message:
                      'Batch provider exited without successful completion.',
                  },
            );
          } else if (signal !== null || (code !== null && code !== 0)) {
            sink.push({
              kind: signal !== null ? 'turn_end' : 'error',
              ...(signal !== null
                ? {}
                : { message: `codex exited with code ${code ?? 'unknown'}` }),
            } as AgentEvent);
          } else {
            sink.push({ kind: 'turn_end' });
          }
          terminalEmitted = true;
        }
        resolveHandle();
        endStream();
      });
    });
  }

  /**
   * Run one turn over Codex's official bidirectional app-server v2 protocol. The
   * process still uses the shared raw-PTY registry seam, so archive/quit and forced
   * interruption retain the same complete-process-tree cleanup as exec-json.
   *
   * Startup failures reject without an exec-json retry. Once `turn/start` is written,
   * provider commitment may be ambiguous, so retrying could execute the prompt twice.
   */
  private async startAppServerTurn(
    opts: StartTurnOpts,
    sink: StreamSink<AgentEvent>,
  ): Promise<TurnHandle> {
    const { command, env } = await providerLaunch('codex', this.loginPath);
    const captureDir = mkdtempSync(join(tmpdir(), 'harness-codex-app-server-'));
    const stdoutPath = join(captureDir, 'stdout');
    const stderrPath = join(captureDir, 'stderr');
    let preparedMcp: ReturnType<typeof prepareCodexMcpConfig>;
    try {
      preparedMcp = prepareCodexMcpConfig(opts.mcpConfig);
    } catch (error) {
      rmSync(captureDir, { recursive: true, force: true });
      throw error;
    }
    const args = buildAppServerArgs(preparedMcp.override);
    let handle: RawPtyHandle;
    try {
      const launch = await preparePtyCommand({
        privateDirectory: captureDir,
        rawStdin: true,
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
        cols: 120,
        rows: 40,
      });
    } catch (error) {
      preparedMcp.cleanup();
      rmSync(captureDir, { recursive: true, force: true });
      throw new Error(
        formatSpawnFailure(command, args, opts.workspaceDir, error),
      );
    }

    if (handle.write === undefined) {
      await handle.kill();
      preparedMcp.cleanup();
      rmSync(captureDir, { recursive: true, force: true });
      throw new Error('raw PTY transport is not bidirectional');
    }

    const splitter = createJsonLineSplitter((message) =>
      logger.warn(`[harness:codex] app-server ${message}`),
    );
    let stdoutOffset = 0;
    let poller: ReturnType<typeof setInterval> | undefined;
    let negotiationTimer: ReturnType<typeof setTimeout> | undefined;
    let sessionId = opts.forkSession === true ? '' : (opts.sessionId ?? '');
    let turnId: string | undefined;
    let progressiveUsage: Usage | undefined;
    let committed = false;
    let settled = false;
    let terminalEmitted = false;
    let ended = false;
    let cleaned = false;

    return new Promise<TurnHandle>((resolve, reject) => {
      const cleanup = (): void => {
        if (cleaned) return;
        cleaned = true;
        if (poller !== undefined) clearInterval(poller);
        if (negotiationTimer !== undefined) clearTimeout(negotiationTimer);
        preparedMcp.cleanup();
        rmSync(captureDir, { recursive: true, force: true });
      };

      const endStream = (): void => {
        if (ended) return;
        ended = true;
        sink.end();
      };

      const failStartup = (error: Error): void => {
        if (settled) return;
        settled = true;
        void (handle.forceKill?.() ?? handle.kill());
        cleanup();
        reject(error);
      };

      const emitTerminal = (event: AgentEvent): void => {
        if (terminalEmitted) return;
        terminalEmitted = true;
        sink.push(event);
        endStream();
        void handle.kill();
      };

      const handleTransportFailure = (): void => {
        const error = new Error('Codex app-server transport failed');
        if (committed) emitTerminal({ kind: 'error', message: error.message });
        else failStartup(error);
      };

      const send = (message: Record<string, unknown>): boolean => {
        try {
          handle.write!(`${JSON.stringify(message)}\n`);
          return true;
        } catch {
          handleTransportFailure();
          return false;
        }
      };

      const resolveHandle = (): void => {
        if (settled || !committed) return;
        settled = true;
        if (negotiationTimer !== undefined) clearTimeout(negotiationTimer);
        resolve({
          sessionId,
          interrupt: async () => {
            if (turnId === undefined || terminalEmitted) return;
            send({
              id: 4,
              method: 'turn/interrupt',
              params: { threadId: sessionId, turnId },
            });
          },
          forceInterrupt: async () => {
            await (handle.forceKill?.() ?? handle.kill());
          },
        });
      };

      const sendThreadRequest = (): boolean => {
        const method = opts.sessionId
          ? opts.forkSession === true
            ? 'thread/fork'
            : 'thread/resume'
          : 'thread/start';
        return send({
          id: 2,
          method,
          params: buildAppServerThreadParams(opts),
        });
      };

      const consume = (objects: unknown[]): void => {
        for (const object of objects) {
          if (ended) return;
          const message = asRecord(object);
          if (!message) continue;
          const responseId =
            typeof message.id === 'number' || typeof message.id === 'string'
              ? String(message.id)
              : undefined;
          const method = stringField(message, 'method');

          if (method && responseId !== undefined) {
            for (const result of normalizeCodex(message)) {
              if (result.type === 'event' && committed) sink.push(result.event);
            }
            sendAppServerRequestDenial(
              send,
              message.id as string | number,
              method,
              message.params,
            );
            continue;
          }

          if (responseId === '1') {
            if (message.error !== undefined) {
              failStartup(
                new Error('Codex app-server initialize was rejected'),
              );
              return;
            }
            if (!send({ method: 'initialized' })) return;
            if (!sendThreadRequest()) return;
            continue;
          }

          if (responseId === '2') {
            const thread = asRecord(asRecord(message.result)?.thread);
            const nextSessionId = stringField(thread, 'id');
            if (!nextSessionId) {
              failStartup(new Error('Codex app-server returned no thread id'));
              return;
            }
            sessionId = nextSessionId;
            // From this point onward the provider may commit the turn even if its
            // response is lost. Never retry through exec-json after this write.
            if (
              !send({
                id: 3,
                method: 'turn/start',
                params: buildAppServerTurnParams(opts, sessionId),
              })
            )
              return;
            continue;
          }

          if (responseId === '3') {
            const turn = asRecord(asRecord(message.result)?.turn);
            turnId = stringField(turn, 'id');
            if (!turnId) {
              failStartup(new Error('Codex app-server returned no turn id'));
              return;
            }
            committed = true;
            resolveHandle();
            continue;
          }

          if (!method) continue;
          if (method === 'thread/started') {
            const thread = asRecord(asRecord(message.params)?.thread);
            sessionId = stringField(thread, 'id') ?? sessionId;
          }
          if (!committed) continue;
          if (method === 'thread/tokenUsage/updated') {
            const params = asRecord(message.params);
            if (stringField(params, 'turnId') !== turnId) continue;
            const tokenUsage = asRecord(params?.tokenUsage);
            const increment = extractAppServerUsage(tokenUsage?.last);
            if (increment !== undefined) {
              progressiveUsage = addUsage(progressiveUsage, increment);
              sink.push({ kind: 'context_usage', usage: increment });
            }
            continue;
          }
          if (method === 'turn/completed') {
            const turn = asRecord(asRecord(message.params)?.turn);
            const status = stringField(turn, 'status');
            const error = asRecord(turn?.error);
            emitTerminal(
              status === 'failed'
                ? {
                    kind: 'error',
                    message:
                      stringField(error, 'message') ?? 'agent turn failed',
                  }
                : {
                    kind: 'turn_end',
                    ...(progressiveUsage ? { usage: progressiveUsage } : {}),
                  },
            );
            continue;
          }
          for (const result of normalizeCodex(message)) {
            if (result.type === 'session') {
              sessionId = result.sessionId;
            } else if (
              result.event.kind !== 'turn_end' &&
              result.event.kind !== 'error'
            ) {
              sink.push(result.event);
            }
          }
        }
      };

      const readCapturedStdout = (): void => {
        try {
          const next = readNewBytes(stdoutPath, stdoutOffset);
          if (next === null) return;
          stdoutOffset = next.offset;
          consume(splitter.push(next.text));
        } catch {
          handleTransportFailure();
        }
      };

      handle.onExit(({ exitCode }) => {
        readCapturedStdout();
        try {
          consume(splitter.flush());
        } catch {
          handleTransportFailure();
        }
        if (!committed) {
          failStartup(
            new Error(
              `Codex app-server exited during negotiation (${exitCode})`,
            ),
          );
          return;
        }
        if (!terminalEmitted) {
          emitTerminal(
            exitCode === 0
              ? { kind: 'turn_end' }
              : {
                  kind: 'error',
                  message: `codex exited with code ${exitCode}`,
                },
          );
        }
        cleanup();
      });

      poller = setInterval(readCapturedStdout, 25);
      negotiationTimer = setTimeout(
        () => failStartup(new Error('Codex app-server negotiation timed out')),
        APP_SERVER_NEGOTIATION_TIMEOUT_MS,
      );
      if (
        !send({
          id: 1,
          method: 'initialize',
          params: {
            clientInfo: { name: 'harness', title: 'Harness', version: '1' },
            capabilities: {
              experimentalApi: true,
              requestAttestation: false,
            },
          },
        })
      )
        return;
    });
  }

  private async startPtyTurn(
    opts: StartTurnOpts,
    sink: StreamSink<AgentEvent>,
  ): Promise<TurnHandle> {
    const { command, env } = await providerLaunch('codex', this.loginPath);
    const captureDir = mkdtempSync(join(tmpdir(), 'harness-codex-stream-'));
    const stdoutPath = join(captureDir, 'stdout');
    const stderrPath = join(captureDir, 'stderr');
    let preparedMcp: ReturnType<typeof prepareCodexMcpConfig>;
    let args: string[];
    try {
      preparedMcp = prepareCodexMcpConfig(opts.mcpConfig);
      args = buildArgs(opts, preparedMcp.override);
    } catch (error) {
      rmSync(captureDir, { recursive: true, force: true });
      throw error;
    }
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
        cols: 120,
        rows: 40,
      });
    } catch (err) {
      rmSync(captureDir, { recursive: true, force: true });
      preparedMcp.cleanup();
      throw new Error(
        formatSpawnFailure(command, args, opts.workspaceDir, err),
      );
    }

    const splitter = createJsonLineSplitter((msg) =>
      logger.warn(`[harness:codex] ${msg}`),
    );

    const forkSourceSessionId =
      opts.forkSession === true ? opts.sessionId : undefined;
    let sessionId =
      forkSourceSessionId === undefined ? (opts.sessionId ?? '') : '';
    let terminalEmitted = false;
    let textEmitted = false;
    let settled = false;
    let ended = false;
    let timer: ReturnType<typeof setTimeout>;
    let poller: ReturnType<typeof setInterval> | undefined;
    let stdoutOffset = 0;

    return new Promise<TurnHandle>((resolve) => {
      timer = setTimeout(resolveHandle, SESSION_RESOLVE_TIMEOUT_MS);
      poller = setInterval(readCapturedStdout, 50);

      const interrupt = async (): Promise<void> => {
        await handle.kill();
      };

      const forceInterrupt = async (): Promise<void> => {
        await (handle.forceKill?.() ?? handle.kill());
      };

      function resolveHandle(): void {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ sessionId, interrupt, forceInterrupt });
      }

      function endStream(): void {
        if (ended) return;
        ended = true;
        if (poller !== undefined) {
          clearInterval(poller);
          poller = undefined;
        }
        sink.end();
        rmSync(captureDir, { recursive: true, force: true });
        preparedMcp.cleanup();
      }

      function consume(objects: unknown[]): void {
        for (const obj of objects) {
          const fallbackText = finalTextFallback(obj);
          if (!textEmitted && fallbackText !== undefined) {
            textEmitted = true;
            sink.push({ kind: 'text', delta: fallbackText });
          }
          for (const result of normalizeCodex(obj)) {
            if (result.type === 'session') {
              if (result.sessionId === forkSourceSessionId) continue;
              sessionId = result.sessionId;
              resolveHandle();
            } else {
              if (
                result.event.kind === 'turn_end' ||
                result.event.kind === 'error'
              ) {
                terminalEmitted = true;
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
        const next = readNewBytes(stdoutPath, stdoutOffset);
        if (next === null) return;
        stdoutOffset = next.offset;
        consume(splitter.push(next.text));
      }

      handle.onExit(({ exitCode }) => {
        readCapturedStdout();
        consume(splitter.flush());
        const stderrBytes = fileSize(stderrPath);
        if (stderrBytes > 0) {
          logger.debug(
            `[harness:codex] stderr (${stderrBytes} bytes) for cwd=${opts.workspaceDir}`,
          );
        }
        if (!terminalEmitted) {
          if (exitCode !== 0) {
            sink.push({
              kind: 'error',
              message: `codex exited with code ${exitCode}`,
            });
          } else {
            sink.push({ kind: 'turn_end' });
          }
          terminalEmitted = true;
        }
        resolveHandle();
        endStream();
      });
    });
  }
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
    } else if (arg === '--' && args.length - i - 1 === 2) {
      out.push(arg, '<session id omitted>', '<prompt omitted>');
      break;
    } else if (arg === '--' && args.length - i - 1 === 1) {
      out.push(arg, '<prompt omitted>');
      break;
    } else {
      out.push(arg);
    }
  }
  return out;
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err;
}

function finalTextFallback(obj: unknown): string | undefined {
  const record = asRecord(obj);
  if (!record) return undefined;

  const type = stringField(record, 'type');
  if (
    type !== 'turn.completed' &&
    type !== 'turn_complete' &&
    type !== 'result'
  ) {
    return undefined;
  }

  for (const key of ['result', 'text', 'message', 'output']) {
    const value = stringField(record, key);
    if (value && value !== '') return value;
  }
  return undefined;
}

function readNewBytes(
  path: string,
  offset: number,
): { text: string; offset: number } | null {
  try {
    const bytes = readFileSync(path);
    if (bytes.length <= offset) return null;
    return {
      text: bytes.subarray(offset).toString('utf8'),
      offset: bytes.length,
    };
  } catch {
    return null;
  }
}

function fileSize(path: string): number {
  try {
    return readFileSync(path).length;
  } catch {
    return 0;
  }
}

/** App-server CLI argv. MCP secrets remain behind the existing private launch files. */
export function buildAppServerArgs(mcpConfigOverride?: string): string[] {
  return [
    'app-server',
    '--stdio',
    ...(mcpConfigOverride ? ['-c', mcpConfigOverride] : []),
  ];
}

function appServerSandboxMode(
  opts: StartTurnOpts,
): 'read-only' | 'workspace-write' | 'danger-full-access' {
  if (opts.readOnlyMode) return 'read-only';
  if (opts.scopedWriteMode || opts.metaRunId) return 'workspace-write';
  return 'danger-full-access';
}

function appServerSandboxPolicy(opts: StartTurnOpts): Record<string, unknown> {
  const mode = appServerSandboxMode(opts);
  if (mode === 'read-only') return { type: 'readOnly', networkAccess: false };
  if (mode === 'workspace-write') {
    return {
      type: 'workspaceWrite',
      writableRoots: [opts.workspaceDir],
      networkAccess: false,
      excludeTmpdirEnvVar: false,
      excludeSlashTmp: false,
    };
  }
  return { type: 'dangerFullAccess' };
}

/** Build official v2 thread/start|resume|fork params without provider text inference. */
export function buildAppServerThreadParams(
  opts: StartTurnOpts,
): Record<string, unknown> {
  return {
    ...(opts.sessionId ? { threadId: opts.sessionId } : {}),
    cwd: opts.workspaceDir,
    approvalPolicy: 'never',
    sandbox: appServerSandboxMode(opts),
    ...(opts.model
      ? { model: LEGACY_CODEX_MODEL_IDS[opts.model] ?? opts.model }
      : {}),
    ...(opts.sessionId ? { excludeTurns: true } : {}),
  };
}

/** Build official v2 turn/start params; prompts remain inert JSON string data. */
export function buildAppServerTurnParams(
  opts: StartTurnOpts,
  threadId: string,
): Record<string, unknown> {
  return {
    threadId,
    input: [
      {
        type: 'text',
        text: opts.prompt + serializeAttachments(opts.attachments),
        text_elements: [],
      },
    ],
    cwd: opts.workspaceDir,
    approvalPolicy: 'never',
    sandboxPolicy: appServerSandboxPolicy(opts),
    ...(opts.model
      ? { model: LEGACY_CODEX_MODEL_IDS[opts.model] ?? opts.model }
      : {}),
    ...(opts.effort ? { effort: opts.effort } : {}),
  };
}

/**
 * App-server requests are blocking JSON-RPC calls. Harness turns are deliberately
 * non-interactive at this boundary, so requests are answered with the protocol's
 * explicit decline/cancel shape rather than being left pending or implicitly granted.
 */
function sendAppServerRequestDenial(
  send: (message: Record<string, unknown>) => void,
  id: string | number,
  method: string,
  rawParams: unknown,
): void {
  if (
    method === 'item/commandExecution/requestApproval' ||
    method === 'item/fileChange/requestApproval'
  ) {
    send({ id, result: { decision: 'decline' } });
    return;
  }
  if (method === 'applyPatchApproval' || method === 'execCommandApproval') {
    send({
      id,
      result: {
        decision: {
          denied: { rejection: 'Denied by Harness non-interactive policy' },
        },
      },
    });
    return;
  }
  if (method === 'item/tool/requestUserInput') {
    const questions = asRecord(rawParams)?.questions;
    const answers: Record<string, { answers: string[] }> = {};
    if (Array.isArray(questions)) {
      for (const question of questions) {
        const id = stringField(asRecord(question), 'id');
        if (id) answers[id] = { answers: [] };
      }
    }
    send({ id, result: { answers } });
    return;
  }
  if (method === 'mcpServer/elicitation/request') {
    send({
      id,
      result: { action: 'decline', content: null, _meta: null },
    });
    return;
  }
  // Permission-profile grants have no deny result variant. A JSON-RPC error is the
  // protocol-safe refusal and, critically, grants no ambient filesystem/network access.
  send({
    id,
    error: {
      code: -32000,
      message: 'Denied by Harness non-interactive policy',
    },
  });
}

// ---------------------------------------------------------------------------
// Codex normalization (ASSUMED format — see the header) — pure, total, tolerant
// ---------------------------------------------------------------------------
//
// Return-shape mirrors `parser.ts`'s `NormalizeResult`: `normalizeCodex(obj)` ALWAYS
// returns an array (`[]` for ignored/unknown/malformed) so the call site stays a flat
// `for (const r of normalizeCodex(obj))`. Unknown/malformed input yields `[]`, never a
// throw (forward-compat — a single garbled line must not tear down the turn).

export type CodexNormalizeResult =
  { type: 'event'; event: AgentEvent } | { type: 'session'; sessionId: string };

/** Codex `file_change.kind` → the frozen `file_edit` op (tolerant of spellings). */
const FILE_CHANGE_OPS: Readonly<
  Record<string, 'create' | 'modify' | 'delete'>
> = {
  add: 'create',
  create: 'create',
  modify: 'modify',
  update: 'modify',
  delete: 'delete',
  remove: 'delete',
};

/** Map one parsed Codex JSON object to zero-or-more `AgentEvent`s (or a session id). */
export function normalizeCodex(
  obj: unknown,
  now: () => number = Date.now,
): CodexNormalizeResult[] {
  try {
    if (!isRecord(obj)) {
      return [];
    }
    const method = asString(obj.method);
    if (method) return normalizeServerMessage(method, obj, now);

    switch (asString(obj.type)) {
      // Current Codex `exec --json` protocol.
      case 'thread.started':
        return normalizeCurrentSession(obj);
      case 'item.started':
        return normalizeCurrentItem(obj, false, now);
      case 'item.completed':
        return normalizeCurrentItem(obj, true, now);
      case 'turn.completed':
        return normalizeTurnComplete(obj);
      case 'turn.failed':
        return normalizeCurrentError(obj);

      // Legacy protocol retained for older installed CLIs.
      case 'session_configured':
        return normalizeSession(obj);
      case 'agent_message_delta':
        return normalizeTextDelta(obj);
      case 'tool_call':
        return normalizeToolCall(obj);
      case 'file_change':
        return normalizeFileChange(obj);
      case 'turn_complete':
        return normalizeTurnComplete(obj);
      case 'error':
        return normalizeError(obj);
      default:
        // Unknown top-level type — ignore for forward-compat (spec §9).
        return [];
    }
  } catch {
    // Parsed provider objects are untrusted. A hostile accessor or future shape must
    // not tear down the provider stream; dropping observation is fail-open.
    return [];
  }
}

function normalizeCurrentSession(
  obj: Record<string, unknown>,
): CodexNormalizeResult[] {
  const sessionId = asString(obj.thread_id);
  return sessionId ? [{ type: 'session', sessionId }] : [];
}

function normalizeCurrentItem(
  obj: Record<string, unknown>,
  completed: boolean,
  now: () => number,
  emitCompletedText = true,
): CodexNormalizeResult[] {
  const item = asRecord(obj.item);
  if (!item) return [];
  const type = canonicalItemType(asString(item.type));
  const activity = normalizeCurrentItemActivity(item, completed, now);
  const activityResult: CodexNormalizeResult[] = activity
    ? [{ type: 'event', event: activity }]
    : [];

  if (type === 'agent_message' && completed && emitCompletedText) {
    const text = asString(item.text);
    return text
      ? [
          ...activityResult,
          { type: 'event', event: { kind: 'text', delta: text } },
        ]
      : activityResult;
  }
  if (type === 'agent_message' && !completed) {
    return activityResult;
  }

  if (type === 'command_execution') {
    if (!completed) {
      return [
        ...activityResult,
        {
          type: 'event',
          event: {
            kind: 'tool_use',
            name: 'command_execution',
            input: {
              command: item.command,
              cwd: item.cwd,
            },
          },
        },
      ];
    }
    return [
      ...activityResult,
      {
        type: 'event',
        event: {
          kind: 'tool_result',
          output: item.aggregated_output ??
            item.aggregatedOutput ?? {
              status: item.status,
              exitCode: item.exit_code ?? item.exitCode,
            },
        },
      },
    ];
  }

  if (type === 'mcp_tool_call') {
    const tool = stringField(item, 'tool') ?? stringField(item, 'name');
    const requestId = stringField(item, 'id');
    if (!completed && tool) {
      const interaction = normalizeInteractionTool(
        tool,
        item.arguments ?? item.input,
        requestId,
      );
      if (interaction) {
        return [...activityResult, { type: 'event', event: interaction }];
      }
    }
    // The completed question call only acknowledges UI delivery. Emitting it as a
    // normal tool result would create a second, internal-looking transcript card.
    if (completed && tool && isInteractionToolName(tool)) {
      return activityResult;
    }
  }

  if (type === 'file_change' && completed) {
    const changes: unknown[] = Array.isArray(item.changes) ? item.changes : [];
    return [
      ...activityResult,
      ...changes.flatMap((change) => {
        const record = asRecord(change);
        const path = stringField(record, 'path');
        const kind = stringField(record, 'kind');
        const op = kind ? FILE_CHANGE_OPS[kind] : undefined;
        return path && op
          ? [
              {
                type: 'event' as const,
                event: { kind: 'file_edit' as const, path, op },
              },
            ]
          : [];
      }),
    ];
  }

  return activityResult;
}

const APP_SERVER_ITEM_TYPES: Readonly<Record<string, string>> = {
  agentMessage: 'agent_message',
  commandExecution: 'command_execution',
  fileChange: 'file_change',
  mcpToolCall: 'mcp_tool_call',
  dynamicToolCall: 'dynamic_tool_call',
  collabAgentToolCall: 'collab_agent_tool_call',
  subAgentActivity: 'sub_agent_activity',
  webSearch: 'web_search',
  contextCompaction: 'context_compaction',
};

function canonicalItemType(type: string | undefined): string | undefined {
  return type ? (APP_SERVER_ITEM_TYPES[type] ?? type) : undefined;
}

type ActivityShape = {
  station:
    | 'model'
    | 'memory'
    | 'files'
    | 'shell'
    | 'network'
    | 'browser'
    | 'agents'
    | 'hooks'
    | 'mcp';
  label: string;
  action: SessionActivityAction;
};

const CURRENT_ITEM_ACTIVITY: Readonly<Record<string, ActivityShape>> = {
  agent_message: {
    station: 'model',
    label: 'Model response',
    action: 'model_response',
  },
  reasoning: { station: 'model', label: 'Model response', action: 'reasoning' },
  todo_list: {
    station: 'memory',
    label: 'Memory access',
    action: 'memory_lookup',
  },
  context_compaction: {
    station: 'memory',
    label: 'Context compaction',
    action: 'context_compaction',
  },
  command_execution: {
    station: 'shell',
    label: 'Shell operation',
    action: 'shell_command',
  },
  file_change: {
    station: 'files',
    label: 'File operation',
    action: 'file_edit',
  },
  mcp_tool_call: {
    station: 'mcp',
    label: 'MCP call',
    action: 'mcp_tool',
  },
  dynamic_tool_call: {
    station: 'hooks',
    label: 'Hook invocation',
    action: 'dynamic_tool',
  },
  web_search: {
    station: 'network',
    label: 'Network request',
    action: 'web_search',
  },
  browser_action: {
    station: 'browser',
    label: 'Browser action',
    action: 'browser_action',
  },
  collab_tool_call: {
    station: 'agents',
    label: 'Agent task',
    action: 'agent_dispatch',
  },
  collab_agent_tool_call: {
    station: 'agents',
    label: 'Agent task',
    action: 'agent_dispatch',
  },
  sub_agent_activity: {
    station: 'agents',
    label: 'Agent task',
    action: 'subagent_activity',
  },
};

function normalizeCurrentItemActivity(
  item: Record<string, unknown>,
  completed: boolean,
  now: () => number,
): AgentEvent | undefined {
  const operationId = stringField(item, 'id');
  const type = canonicalItemType(stringField(item, 'type'));
  if (!operationId || !type) return undefined;
  const shape = CURRENT_ITEM_ACTIVITY[type];
  if (!shape) return undefined;

  const subAgentActivity = type === 'sub_agent_activity';
  const rawStatus = (
    stringField(item, 'status') ??
    (subAgentActivity ? stringField(item, 'kind') : undefined)
  )?.toLowerCase();
  const background =
    booleanField(item, 'background', 'is_background') ??
    (subAgentActivity ? true : undefined);
  const terminal: {
    status:
      'running' | 'waiting' | 'completed' | 'failed' | 'blocked' | 'cancelled';
    errorClass?: 'provider_error' | 'permission_denied' | 'cancelled';
  } = completed
    ? terminalActivityStatus(rawStatus)
    : {
        status:
          background === true &&
          ['pending', 'waiting'].includes(rawStatus ?? '')
            ? 'waiting'
            : 'running',
      };
  const agentId =
    firstStringArrayField(item, 'receiver_thread_ids', 'receiverThreadIds') ??
    stringField(item, 'agent_thread_id') ??
    stringField(item, 'agentThreadId');
  const agentLabel =
    firstStringArrayField(item, 'receiver_agent_names', 'receiverAgentNames') ??
    stringField(item, 'agent_name') ??
    stringField(item, 'agentName') ??
    stringField(item, 'agent_type') ??
    stringField(item, 'agentType');
  const activity = sanitizeSessionActivityObservation(
    {
      operationId,
      parentOperationId:
        stringField(item, 'parent_id') ??
        stringField(item, 'parent_item_id') ??
        stringField(item, 'parentOperationId'),
      station: shape.station,
      status: terminal.status,
      at: numericField(item, 'started_at_ms', 'completed_at_ms') ?? now(),
      label: shape.label,
      action: shape.action,
      ...(shape.action === 'shell_command' ? { command: item.command } : {}),
      source: 'codex',
      ...(agentId ? { agentId, agentType: 'subagent' as const } : {}),
      ...(agentLabel ? { agentLabel } : {}),
      ...(background === undefined ? {} : { background }),
      ...(stringField(item, 'model')
        ? { model: stringField(item, 'model') }
        : {}),
      ...(terminal.errorClass ? { errorClass: terminal.errorClass } : {}),
      ...(type === 'context_compaction'
        ? { mark: 'context_compaction' as const }
        : {}),
    },
    now,
  );
  return activity ?? undefined;
}

function terminalActivityStatus(rawStatus: string | undefined): {
  status: 'completed' | 'failed' | 'blocked' | 'cancelled';
  errorClass?: 'provider_error' | 'permission_denied' | 'cancelled';
} {
  if (['declined', 'denied', 'rejected', 'blocked'].includes(rawStatus ?? '')) {
    return { status: 'blocked', errorClass: 'permission_denied' };
  }
  if (
    ['cancelled', 'canceled', 'interrupted', 'aborted', 'stopped'].includes(
      rawStatus ?? '',
    )
  ) {
    return { status: 'cancelled', errorClass: 'cancelled' };
  }
  if (['failed', 'error', 'errored'].includes(rawStatus ?? '')) {
    return { status: 'failed', errorClass: 'provider_error' };
  }
  return { status: 'completed' };
}

function booleanField(
  record: Record<string, unknown>,
  ...keys: string[]
): boolean | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'boolean') return value;
  }
  return undefined;
}

function numericField(
  record: Record<string, unknown>,
  ...keys: string[]
): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}

function firstStringArrayField(
  record: Record<string, unknown>,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) {
      const first = value.find(
        (candidate): candidate is string => typeof candidate === 'string',
      );
      if (first) return first;
    }
  }
  return undefined;
}

/** App-server request shapes, accepted here so interaction rendering stays protocol-ready. */
function normalizeServerMessage(
  method: string,
  obj: Record<string, unknown>,
  now: () => number,
): CodexNormalizeResult[] {
  const params = asRecord(obj.params);
  const requestId =
    typeof obj.id === 'string' || typeof obj.id === 'number'
      ? String(obj.id)
      : undefined;

  if (method === 'item/tool/requestUserInput') {
    const interaction = normalizeInteractionTool(
      'request_user_input',
      params,
      requestId,
    );
    return interaction ? [{ type: 'event', event: interaction }] : [];
  }

  if (
    method.endsWith('/requestApproval') ||
    method === 'item/permissions/requestApproval'
  ) {
    return [
      {
        type: 'event',
        event: {
          kind: 'permission_request',
          requestId,
          title: stringField(params, 'title'),
          description: stringField(params, 'reason'),
          toolName: permissionToolName(method),
          input: params,
        },
      },
    ];
  }
  if (method === 'item/started' || method === 'item/completed') {
    const item = asRecord(params?.item);
    if (!item) return [];
    const timestamp = numericField(
      params ?? {},
      method === 'item/completed' ? 'completedAtMs' : 'startedAtMs',
    );
    const results = normalizeCurrentItem(
      {
        item: {
          ...item,
          ...(timestamp === undefined
            ? {}
            : method === 'item/completed'
              ? { completed_at_ms: timestamp }
              : { started_at_ms: timestamp }),
        },
      },
      method === 'item/completed',
      now,
      false,
    );
    if (
      method === 'item/completed' &&
      canonicalItemType(stringField(item, 'type')) === 'agent_message' &&
      stringField(item, 'phase') !== 'commentary'
    ) {
      const itemId = stringField(item, 'id');
      const answerReady = itemId
        ? sanitizeSessionActivityObservation(
            {
              operationId: `answer-ready:${itemId}`,
              station: 'model',
              status: 'completed',
              at: timestamp ?? now(),
              label: 'Answer ready',
              source: 'codex',
              mark: 'answer_ready',
              action: 'answer_ready',
            },
            now,
          )
        : undefined;
      if (answerReady) results.push({ type: 'event', event: answerReady });
    }
    return results;
  }
  if (method === 'item/agentMessage/delta') {
    const delta = stringField(params, 'delta');
    return delta ? [{ type: 'event', event: { kind: 'text', delta } }] : [];
  }
  if (method === 'hook/started' || method === 'hook/completed') {
    const run = asRecord(params?.run);
    const hookId = stringField(run, 'id') ?? stringField(params, 'hookRunId');
    if (!hookId) return [];
    const terminal =
      method === 'hook/completed'
        ? terminalActivityStatus(stringField(run, 'status'))
        : { status: 'running' as const };
    const event = sanitizeSessionActivityObservation(
      {
        operationId: hookId,
        station: 'hooks',
        status: terminal.status,
        label: 'Hook invocation',
        source: 'codex',
        action: 'hook_invocation',
        ...('errorClass' in terminal
          ? { errorClass: terminal.errorClass }
          : {}),
      },
      now,
    );
    return event ? [{ type: 'event', event }] : [];
  }
  if (method === 'model/rerouted') {
    const turnId = stringField(params, 'turnId');
    if (!turnId) return [];
    const event = sanitizeSessionActivityObservation(
      {
        operationId: `model-switch:${turnId}`,
        station: 'model',
        status: 'completed',
        label: 'Model switch',
        source: 'codex',
        model: stringField(params, 'toModel'),
        mark: 'model_switch',
        action: 'model_switch',
      },
      now,
    );
    return event ? [{ type: 'event', event }] : [];
  }
  if (method === 'thread/compacted') {
    const threadId = stringField(params, 'threadId');
    if (!threadId) return [];
    const event = sanitizeSessionActivityObservation(
      {
        operationId: `compact:${threadId}`,
        station: 'memory',
        status: 'completed',
        label: 'Context compaction',
        source: 'codex',
        mark: 'context_compaction',
        action: 'context_compaction',
      },
      now,
    );
    return event ? [{ type: 'event', event }] : [];
  }
  return [];
}

function permissionToolName(method: string): string {
  if (method.includes('commandExecution')) return 'command_execution';
  if (method.includes('fileChange')) return 'file_change';
  if (method.includes('permissions')) return 'permissions';
  return 'tool';
}

function normalizeCurrentError(
  obj: Record<string, unknown>,
): CodexNormalizeResult[] {
  const error = asRecord(obj.error);
  const message = stringField(error, 'message') ?? 'agent turn failed';
  return [{ type: 'event', event: { kind: 'error', message } }];
}

/** session_configured carries the session id we thread onto the TurnHandle. */
function normalizeSession(
  obj: Record<string, unknown>,
): CodexNormalizeResult[] {
  const sessionId = asString(obj.session_id);
  return sessionId ? [{ type: 'session', sessionId }] : [];
}

/** agent_message_delta → a text event (empty deltas are dropped). */
function normalizeTextDelta(
  obj: Record<string, unknown>,
): CodexNormalizeResult[] {
  const delta = asString(obj.delta);
  if (delta === undefined || delta === '') {
    return [];
  }
  return [{ type: 'event', event: { kind: 'text', delta } }];
}

/** tool_call → a tool_use event; `arguments` is carried opaquely as `input`. */
function normalizeToolCall(
  obj: Record<string, unknown>,
): CodexNormalizeResult[] {
  const name = asString(obj.name);
  if (name === undefined) {
    return [];
  }
  const interaction = normalizeInteractionTool(
    name,
    obj.arguments,
    asString(obj.id),
  );
  return [
    {
      type: 'event',
      event: interaction ?? { kind: 'tool_use', name, input: obj.arguments },
    },
  ];
}

/** file_change → a file_edit event; an unmappable `kind` or missing path is dropped. */
function normalizeFileChange(
  obj: Record<string, unknown>,
): CodexNormalizeResult[] {
  const path = asString(obj.path);
  const kind = asString(obj.kind);
  if (path === undefined || kind === undefined) {
    return [];
  }
  const op = FILE_CHANGE_OPS[kind];
  if (op === undefined) {
    return [];
  }
  return [{ type: 'event', event: { kind: 'file_edit', path, op } }];
}

/** turn_complete closes a turn with optional usage. */
function normalizeTurnComplete(
  obj: Record<string, unknown>,
): CodexNormalizeResult[] {
  const usage = extractUsage(obj.usage);
  return [
    { type: 'event', event: { kind: 'turn_end', ...(usage ? { usage } : {}) } },
  ];
}

/** error → an error event carrying ONLY a string message (never a stringified object). */
function normalizeError(obj: Record<string, unknown>): CodexNormalizeResult[] {
  const message = asString(obj.message) ?? 'agent turn failed';
  return [{ type: 'event', event: { kind: 'error', message } }];
}

// ---------------------------------------------------------------------------
// Argument construction (spawn arg array — never a shell string)
// ---------------------------------------------------------------------------

const LEGACY_CODEX_MODEL_IDS: Readonly<Record<string, string>> = {
  'codex-gpt-5-6-sol': 'gpt-5.6-sol',
  'codex-gpt-5-6-terra': 'gpt-5.6-terra',
  'codex-gpt-5-6-luna': 'gpt-5.6-luna',
  'codex-gpt-5-5': 'gpt-5.5',
  'codex-gpt-5-4': 'gpt-5.4',
};

/**
 * Build the `codex` argv for a turn. The prompt (with serialized attachments) is a
 * single positional argument passed after a `--` end-of-flags separator, so no amount
 * of workspace-derived content can inject shell OR be mistaken for a flag.
 *
 * Exported for testing: it is the point where `mcpConfig` becomes a native Codex
 * `-c mcp_servers=...` override, so the MCP-passthrough test can assert the provider
 * contract without starting a model turn.
 */
export function buildArgs(
  opts: StartTurnOpts,
  mcpConfigOverride?: string,
): string[] {
  if (opts.mcpConfig.length > 0 && mcpConfigOverride === undefined) {
    throw new AppError('harness', 'Codex MCP configuration was not prepared');
  }
  const prompt = opts.prompt + serializeAttachments(opts.attachments);
  // `exec` is Codex's non-interactive/headless subcommand; `--json` selects the
  // newline-delimited JSON event stream this adapter parses (ASSUMED — see header).
  // Current Codex resumes through the `exec resume <session>` subcommand. Keep
  // `--json` after the subcommand because both `exec` and `exec resume` accept it.
  const args = opts.sessionId
    ? ['exec', opts.forkSession === true ? 'fork' : 'resume', '--json']
    : ['exec', '--json'];

  if ((opts as BatchTurn)[batchGuard]) {
    if (mcpConfigOverride) throw new Error('unsupported_capability');
    args.push(...batchArgs(opts));
  } else if (opts.readOnlyMode) {
    // Read-only is a sandbox policy, not Codex plan mode. Deny escalation requests
    // non-interactively so review/investigation roles cannot modify the worktree.
    args.push('--sandbox', 'read-only', '-c', 'approval_policy="never"');
  } else if (opts.scopedWriteMode || opts.metaRunId) {
    // Meta children may edit only their isolated worktree. The provider sandbox also
    // blocks network and protected git metadata, so push/merge authority cannot be
    // recovered from a prompt injection or a user-level Codex policy.
    args.push('--sandbox', 'workspace-write', '-c', 'approval_policy="never"');
  } else {
    // Writable turns are explicitly isolated in their own worktree. They remain
    // non-interactive so an unattended provider process cannot stall on approval.
    args.push('--dangerously-bypass-approvals-and-sandbox');
  }

  // Codex has no distinct plan mode. Callers must use readOnlyMode for roles that
  // inspect without writing; a plan request remains unsupported at the capability gate.

  if (mcpConfigOverride) {
    args.push('-c', mcpConfigOverride);
  }

  if (opts.effort) {
    args.push('-c', `model_reasoning_effort="${opts.effort}"`);
  }

  // Keep the selected model as one inert argv element. Both `exec` and `exec resume`
  // accept this provider-native flag, so a catalogue choice survives resumed turns.
  if (opts.model) {
    args.push('--model', LEGACY_CODEX_MODEL_IDS[opts.model] ?? opts.model);
  }

  // `--` ends flag parsing; the session id (resume only) and prompt then cannot be
  // read as options even if either begins with a dash.
  args.push('--', ...(opts.sessionId ? [opts.sessionId] : []), prompt);
  return args;
}

/**
 * Prepare private MCP launch files plus Codex's documented `-c key=value` override.
 * Codex sees only the app launcher and private file paths; server args and environment
 * values stay out of process argv. The caller must run cleanup after the provider exits.
 */
export function prepareCodexMcpConfig(servers: McpServerConfig[]): {
  override?: string;
  cleanup: () => void;
} {
  if (!servers || servers.length === 0) return { cleanup: () => undefined };

  // Preserve the previous last-definition-wins behavior for duplicate names.
  const byName = new Map(servers.map((server) => [server.name, server]));
  const cleanupDir = mkdtempSync(join(tmpdir(), 'harness-codex-mcp-'));
  const launcher = join(
    dirname(fileURLToPath(import.meta.url)),
    'mcp-launcher.js',
  );
  try {
    const entries = [...byName.values()].map((server, index) => {
      const configPath = join(cleanupDir, `server-${index}.json`);
      writeFileSync(
        configPath,
        JSON.stringify({
          command: server.command,
          args: server.args ?? [],
          env: server.env ?? {},
        }),
        { encoding: 'utf8', mode: 0o600 },
      );
      return `${tomlString(server.name)} = { command = ${tomlString(process.execPath)}, args = [${tomlString(launcher)}], env = { "ELECTRON_RUN_AS_NODE" = "1", "HARNESS_MCP_LAUNCH_CONFIG" = ${tomlString(configPath)} } }`;
    });
    let cleaned = false;
    return {
      override: `mcp_servers={ ${entries.join(', ')} }`,
      cleanup: () => {
        if (cleaned) return;
        cleaned = true;
        rmSync(cleanupDir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    rmSync(cleanupDir, { recursive: true, force: true });
    throw error;
  }
}

/** JSON basic strings are also valid TOML basic strings for our string-only values. */
function tomlString(value: string): string {
  return JSON.stringify(value);
}

// ---------------------------------------------------------------------------
// Attachment serialization — THE Phase-4 contract (shared textual format)
// ---------------------------------------------------------------------------
//
// Phase 4's "Send to agent" produces `diff_comment` attachments against EXACTLY this
// textual format (frozen with the Claude Code adapter). The block is appended to the
// user's prompt so the headless CLI sees it as ordinary prompt text (safe — it is a
// single positional argument after `--`, not shell).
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
// Small, defensive extractors (input is untrusted `unknown`)
// ---------------------------------------------------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function asNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** Map Codex `usage` (snake_case) to the frozen `Usage` (camelCase), or undefined. */
function extractUsage(raw: unknown):
  | {
      inputTokens?: number;
      outputTokens?: number;
      cachedInputTokens?: number;
    }
  | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const inputTokens = asNumber(raw.input_tokens);
  const outputTokens = asNumber(raw.output_tokens);
  const cachedInputTokens = asNumber(raw.cached_input_tokens);
  if (inputTokens === undefined && outputTokens === undefined) {
    return undefined;
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
  };
}

/** Map app-server v2's camelCase live increment to the frozen Usage contract. */
function extractAppServerUsage(raw: unknown): Usage | undefined {
  if (!isRecord(raw)) return undefined;
  const inputTokens = asNumber(raw.inputTokens);
  const outputTokens = asNumber(raw.outputTokens);
  const cachedInputTokens = asNumber(raw.cachedInputTokens);
  const cacheWriteInputTokens = asNumber(raw.cacheWriteInputTokens);
  if (inputTokens === undefined && outputTokens === undefined) return undefined;
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(cacheWriteInputTokens !== undefined ? { cacheWriteInputTokens } : {}),
  };
}

function addUsage(current: Usage | undefined, increment: Usage): Usage {
  return {
    inputTokens: (current?.inputTokens ?? 0) + (increment.inputTokens ?? 0),
    outputTokens: (current?.outputTokens ?? 0) + (increment.outputTokens ?? 0),
    cachedInputTokens:
      (current?.cachedInputTokens ?? 0) + (increment.cachedInputTokens ?? 0),
    cacheWriteInputTokens:
      (current?.cacheWriteInputTokens ?? 0) +
      (increment.cacheWriteInputTokens ?? 0),
  };
}

// ---------------------------------------------------------------------------
// Version helpers
// ---------------------------------------------------------------------------

/** Extract a dotted numeric version (e.g. "1.2.3") from `codex --version` output. */
function parseVersion(stdout: string): string | undefined {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(stdout);
  return match ? match[0] : undefined;
}

export function parseCodexAuthMethod(
  stdout: string,
): 'cli' | 'api_key' | 'none' {
  const normalized = stdout.toLowerCase();
  if (normalized.includes('not logged in')) return 'none';
  if (normalized.includes('api key')) return 'api_key';
  if (normalized.includes('logged in')) return 'cli';
  return 'none';
}

export function resolveCodexAuthMethod(
  stdout: string,
  hasApiKey: boolean,
  statusSucceeded = true,
): 'cli' | 'api_key' | 'none' {
  if (hasApiKey) return 'api_key';
  if (!statusSucceeded) return 'none';
  const parsed = parseCodexAuthMethod(stdout);
  return parsed === 'none' ? 'cli' : parsed;
}

export function parseCodexCliMetadata(rawAuth: string): {
  providerLabel: string;
  planLabel?: string;
  authLabel: string;
  accountLabel?: string;
} {
  const fallback = { providerLabel: 'openai', authLabel: 'ChatGPT login' };
  try {
    const auth = JSON.parse(rawAuth) as { tokens?: { id_token?: unknown } };
    if (typeof auth.tokens?.id_token !== 'string') return fallback;
    const payloadPart = auth.tokens.id_token.split('.')[1];
    if (!payloadPart) return fallback;
    const payload = JSON.parse(
      Buffer.from(payloadPart, 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    const plan = payload['https://api.openai.com/auth.chatgpt_plan_type'];
    const email = payload['email'];
    return {
      ...fallback,
      ...(typeof plan === 'string' ? { planLabel: titleCase(plan) } : {}),
      ...(typeof email === 'string' ? { accountLabel: email } : {}),
    };
  } catch {
    return fallback;
  }
}

function readCodexCliMetadata(): ReturnType<typeof parseCodexCliMetadata> {
  try {
    return parseCodexCliMetadata(
      readFileSync(join(homedir(), '.codex', 'auth.json'), 'utf8'),
    );
  } catch {
    return parseCodexCliMetadata('');
  }
}

function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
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
