// Run-scoped Claude PreToolUse hook for worker delegation.
//
// SECURITY: fail open on malformed/unreadable input. The authoritative broker still
// validates every path before reading it. This hook only decides whether a normal
// Claude Read/Bash call should be redirected to that broker.

import {
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MAX_FILE_BYTES } from './workspace-files';
import { callBroker, type BrokerAuth } from '../meta-harness/proxy-client';

export interface DelegationHookState {
  workspaceDir: string;
  minLines: number;
  degraded: boolean;
  degradedFile?: string;
  mcpReadyFile?: string;
  mcpHeartbeatFile?: string;
}

export interface PreToolUseInput {
  tool_name?: unknown;
  tool_input?: unknown;
  cwd?: unknown;
}

interface HookDecision {
  hookSpecificOutput: {
    hookEventName: 'PreToolUse';
    permissionDecision: 'deny';
    permissionDecisionReason: string;
  };
}

const DIRECT_READ_COMMANDS = new Set(['cat', 'head', 'tail', 'less', 'more']);
const TARGETED_LINE_LIMIT = 200;

function confined(root: string, candidate: string): boolean {
  const child = relative(root, candidate);
  return (
    child === '' ||
    (!child.startsWith(`..${sep}`) && child !== '..' && !isAbsolute(child))
  );
}

function block(path: string): HookDecision {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: [
        `Large unbounded read redirected for ${path}.`,
        'Use mcp__harness-worker-delegation__bulk_read with a focused question and workspace-relative paths.',
        'If delegation reports a fallback, retry the original direct read.',
      ].join(' '),
    },
  };
}

type ReadInspection = number | 'oversized' | null;

function inspectRead(
  requestedPath: string,
  cwd: string,
  state: DelegationHookState,
): ReadInspection {
  try {
    const root = realpathSync(state.workspaceDir);
    const candidate = isAbsolute(requestedPath)
      ? requestedPath
      : resolve(cwd, requestedPath);
    const link = lstatSync(candidate);
    if (!link.isFile() || link.isSymbolicLink()) {
      return null;
    }
    const resolved = realpathSync(candidate);
    if (!confined(root, resolved)) return null;
    if (link.size > MAX_FILE_BYTES) return 'oversized';
    const data = readFileSync(resolved);
    if (data.includes(0)) return null;
    let lines = data.length === 0 ? 0 : 1;
    for (const byte of data) if (byte === 10) lines += 1;
    return lines;
  } catch {
    return null;
  }
}

function markStateDegraded(state: DelegationHookState): void {
  if (!state.degradedFile) return;
  try {
    writeFileSync(
      state.degradedFile,
      `${JSON.stringify({ operation: 'bulk_read' })}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
  } catch {
    // The private run may already be tearing down.
  }
}

function transportHealthy(state: DelegationHookState): boolean {
  if (!state.mcpReadyFile || !state.mcpHeartbeatFile) return true;
  try {
    if (!existsSync(state.mcpReadyFile)) return false;
    return Date.now() - statSync(state.mcpHeartbeatFile).mtimeMs <= 2_000;
  } catch {
    return false;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function targetedRead(input: Record<string, unknown>): boolean {
  const limit = input['limit'];
  const offset = input['offset'];
  return (
    typeof limit === 'number' &&
    Number.isInteger(limit) &&
    limit > 0 &&
    limit <= TARGETED_LINE_LIMIT &&
    (offset === undefined ||
      (typeof offset === 'number' && Number.isInteger(offset) && offset >= 0))
  );
}

/** Split shell control segments while preserving quoted text. Single pipes are
 * retained for a second pass that distinguishes bounded filters from forwarding. */
function shellSegments(command: string): string[] | null {
  const segments: string[] = [];
  let current = '';
  let quote: 'single' | 'double' | null = null;
  let escaped = false;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]!;
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (char === '\\' && quote !== 'single') {
      current += char;
      escaped = true;
      continue;
    }
    if (char === "'" && quote !== 'double') {
      quote = quote === 'single' ? null : 'single';
      current += char;
      continue;
    }
    if (char === '"' && quote !== 'single') {
      quote = quote === 'double' ? null : 'double';
      current += char;
      continue;
    }
    if (quote === null && char === '|') {
      // `||` is handled below as a command separator. Preserve a single pipe so
      // `cat large | cat` cannot masquerade as a targeted filtering pipeline.
      if (command[index + 1] !== '|') {
        current += ' | ';
        continue;
      }
    }
    if (quote === null && (char === '>' || char === '<')) {
      // Keep direct reads with redirection enforceable. Surround the operator so
      // `cat large.ts>/tmp/copy` still tokenizes the source path independently.
      current += ` ${char} `;
      continue;
    }
    if (quote === null && char === ';') {
      if (current.trim()) segments.push(current.trim());
      current = '';
      continue;
    }
    if (
      quote === null &&
      (char === '&' || char === '|') &&
      command[index + 1] === char
    ) {
      if (current.trim()) segments.push(current.trim());
      current = '';
      index += 1;
      continue;
    }
    current += char;
  }
  if (quote !== null || escaped) return null;
  if (current.trim()) segments.push(current.trim());
  return segments;
}

function pipelineStages(segment: string): string[] | null {
  const stages: string[] = [];
  let current = '';
  let quote: 'single' | 'double' | null = null;
  let escaped = false;
  for (const char of segment) {
    if (escaped) {
      current += char;
      escaped = false;
    } else if (char === '\\' && quote !== 'single') {
      current += char;
      escaped = true;
    } else if (char === "'" && quote !== 'double') {
      quote = quote === 'single' ? null : 'single';
      current += char;
    } else if (char === '"' && quote !== 'single') {
      quote = quote === 'double' ? null : 'double';
      current += char;
    } else if (char === '|' && quote === null) {
      if (!current.trim()) return null;
      stages.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  if (quote !== null || escaped || !current.trim()) return null;
  stages.push(current.trim());
  return stages;
}

function shellWords(segment: string): string[] | null {
  const words: string[] = [];
  let word = '';
  let quote: 'single' | 'double' | null = null;
  let escaped = false;
  const flush = (): void => {
    if (word !== '') words.push(word);
    word = '';
  };
  for (const char of segment) {
    if (escaped) {
      word += char;
      escaped = false;
    } else if (char === '\\' && quote !== 'single') {
      escaped = true;
    } else if (char === "'" && quote !== 'double') {
      quote = quote === 'single' ? null : 'single';
    } else if (char === '"' && quote !== 'single') {
      quote = quote === 'double' ? null : 'double';
    } else if (/\s/.test(char) && quote === null) {
      flush();
    } else {
      word += char;
    }
  }
  if (quote !== null || escaped) return null;
  flush();
  return words;
}

function targetedHeadOrTail(command: string, args: string[]): boolean {
  if (command !== 'head' && command !== 'tail') return false;
  if (args.some((arg) => arg === '-c' || arg.startsWith('--bytes')))
    return false;
  if (args.some((arg) => arg === '-f' || arg.startsWith('--follow')))
    return false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    const compact = /^-(\d+)$/.exec(arg);
    if (compact) return Number(compact[1]) <= TARGETED_LINE_LIMIT;
    const equals = /^--lines=(\d+)$/.exec(arg);
    if (equals) return Number(equals[1]) <= TARGETED_LINE_LIMIT;
    if (arg === '-n' || arg === '--lines') {
      const count = args[index + 1];
      return /^\d+$/.test(count ?? '') && Number(count) <= TARGETED_LINE_LIMIT;
    }
  }
  // Only a path (plus the harmless quiet/verbose flags) uses the ten-line default.
  return args.every(
    (arg) =>
      !arg.startsWith('-') ||
      arg === '-q' ||
      arg === '--quiet' ||
      arg === '--silent' ||
      arg === '-v' ||
      arg === '--verbose',
  );
}

function unwrapShellCommand(words: string[]): string[] {
  let remaining = [...words];
  while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(remaining[0] ?? '')) {
    remaining = remaining.slice(1);
  }
  if (remaining[0] === 'command') remaining = remaining.slice(1);
  if (remaining[0] === 'env') {
    remaining = remaining.slice(1);
    while (
      (remaining[0]?.startsWith('-') ?? false) ||
      /^[A-Za-z_][A-Za-z0-9_]*=/.test(remaining[0] ?? '')
    ) {
      remaining = remaining.slice(1);
    }
  }
  return remaining;
}

function targetedPipeline(stages: string[]): boolean {
  if (stages.length < 2) return false;
  return stages.slice(1).some((stage) => {
    const parsed = shellWords(stage);
    if (!parsed) return false;
    const words = unwrapShellCommand(parsed);
    const executable = words[0]?.split(/[\\/]/).at(-1);
    const args = words.slice(1);
    if (executable === 'wc') return true;
    if (executable === 'head' || executable === 'tail') {
      return targetedHeadOrTail(executable, args);
    }
    if (
      executable === 'rg' ||
      executable === 'grep' ||
      executable === 'egrep' ||
      executable === 'fgrep'
    ) {
      return args.some((arg) => arg !== '' && !arg.startsWith('-'));
    }
    return false;
  });
}

function bashDecision(
  command: string,
  cwd: string,
  state: DelegationHookState,
): HookDecision | null {
  const segments = shellSegments(command);
  if (segments === null) return null;
  let segmentCwd = cwd;
  for (const segment of segments) {
    const stages = pipelineStages(segment);
    if (!stages) continue;
    if (targetedPipeline(stages)) continue;
    for (const stage of stages) {
      const parsedWords = shellWords(stage);
      if (!parsedWords || parsedWords.length === 0) continue;
      const words = unwrapShellCommand(parsedWords);
      if (words.length === 0) continue;
      const executable = words[0]!.split(/[\\/]/).at(-1) ?? words[0]!;
      if (executable === 'cd' && words.length === 2) {
        const next = words[1]!;
        if (!/[~$*?[\]]/.test(next)) segmentCwd = resolve(segmentCwd, next);
        continue;
      }
      if (!DIRECT_READ_COMMANDS.has(executable)) continue;
      const args = words.slice(1);
      if (targetedHeadOrTail(executable, args)) continue;
      const paths = args.filter(
        (arg) =>
          arg !== '>' &&
          arg !== '<' &&
          !arg.startsWith('-') &&
          !/^\d+$/.test(arg),
      );
      for (const rawPath of paths) {
        const path = rawPath
          .replace(/^\$PWD(?=\/|$)/, segmentCwd)
          .replace(/^\$\{PWD\}(?=\/|$)/, segmentCwd);
        if (/[~$*?[\]]/.test(path)) return block('dynamic workspace path');
        const lines = inspectRead(path, segmentCwd, state);
        if (lines === 'oversized') {
          markStateDegraded(state);
          return null;
        }
        if (lines !== null && lines > state.minLines) return block(rawPath);
      }
    }
  }
  return null;
}

export function evaluateDelegationHook(
  raw: PreToolUseInput,
  state: DelegationHookState,
): HookDecision | null {
  if (
    state.degraded ||
    (state.degradedFile !== undefined && existsSync(state.degradedFile)) ||
    !Number.isInteger(state.minLines) ||
    state.minLines < TARGETED_LINE_LIMIT + 1
  ) {
    return null;
  }
  if (!transportHealthy(state)) {
    markStateDegraded(state);
    return null;
  }
  const input = asRecord(raw.tool_input);
  if (!input) return null;
  const cwd =
    typeof raw.cwd === 'string' && raw.cwd ? raw.cwd : state.workspaceDir;
  if (raw.tool_name === 'Read') {
    if (targetedRead(input)) return null;
    const path = input['file_path'];
    if (typeof path !== 'string' || path === '') return null;
    const lines = inspectRead(path, cwd, state);
    if (lines === 'oversized') {
      markStateDegraded(state);
      return null;
    }
    return lines !== null && lines > state.minLines ? block(path) : null;
  }
  if (raw.tool_name === 'Bash') {
    const command = input['command'];
    return typeof command === 'string'
      ? bashDecision(command, cwd, state)
      : null;
  }
  return null;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    if (chunks.reduce((sum, item) => sum + item.length, 0) > 256 * 1024) {
      throw new Error('hook input too large');
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const authPath = process.argv[3];
  try {
    const statePath = process.argv[2];
    if (!statePath) return;
    const state = JSON.parse(
      readFileSync(statePath, 'utf8'),
    ) as DelegationHookState;
    const input = JSON.parse(await readStdin()) as PreToolUseInput;
    const decision = evaluateDelegationHook(input, state);
    if (decision) process.stdout.write(`${JSON.stringify(decision)}\n`);
  } catch {
    // Fail open and notify the broker so the fallback is both durable and visible.
    await markDegraded(authPath);
  }
}

async function markDegraded(authPath: string | undefined): Promise<void> {
  if (!authPath) return;
  try {
    const auth = JSON.parse(readFileSync(authPath, 'utf8')) as BrokerAuth & {
      degradedFile?: unknown;
    };
    if (typeof auth.degradedFile !== 'string' || auth.degradedFile === '') {
      return;
    }
    writeFileSync(
      auth.degradedFile,
      `${JSON.stringify({ operation: 'bulk_read' })}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
    await callBroker(auth, 'hook_degraded', {}, { timeoutMs: 1_000 }).catch(
      () => undefined,
    );
  } catch {
    // If even the private control file is gone, the turn is already tearing down.
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  await main();
}
