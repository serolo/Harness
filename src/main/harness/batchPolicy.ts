import { realpathSync, lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, sep } from 'node:path';
import { execa } from 'execa';
import { conversationalQuestions } from '@shared/questionAnswers';
import type { AgentEvent, StartTurnOpts } from '@shared/harness';

// A renderer cannot supply this key. The supervisor's option copies preserve it.
export const batchGuard = Symbol('batchGuard');
export type BatchTurn = StartTurnOpts & { [batchGuard]?: () => void };

// An explicit response format lets exec-only children pause without giving
// them any MCP bridge, responder credentials or permission approval channel.
const questionPrefix = 'Harness question: ';
export const batchQuestionInstruction =
  'If missing user input blocks the task, end the turn with one message containing only "' +
  questionPrefix +
  '<your question>". Never ask for credentials or permission escalation.';

export function batchOutput(event: AgentEvent): AgentEvent {
  if (event.kind !== 'text' || !event.delta.startsWith(questionPrefix))
    return event;
  const question = event.delta.slice(questionPrefix.length).trim();
  const request: AgentEvent = {
    kind: 'question_request',
    questions: [{ question }],
  };
  if (
    !question ||
    question.length > 2000 ||
    !conversationalQuestions([request])
  )
    return { kind: 'error', message: 'Batch question requires manual review.' };
  return request;
}

function unsupported(): never {
  throw new Error('unsupported_capability');
}

// Default Codex read-only allows reading the whole home directory. A named
// profile is necessary even for readers, to deny local credentials and IPC.
function profile(write: boolean) {
  return [
    '-c',
    'default_permissions="harness_batch"',
    '-c',
    `permissions.harness_batch.filesystem={":minimal"="read",":workspace_roots"="${write ? 'write' : 'read'}"}`,
    '-c',
    'permissions.harness_batch.network.enabled=false',
  ];
}

export function batchArgs(opts: BatchTurn): string[] {
  if (
    !opts[batchGuard] ||
    !opts.metaRunId ||
    opts.mode !== 'default' ||
    opts.sessionId ||
    opts.forkSession ||
    opts.attachments.length ||
    opts.mcpConfig.length ||
    opts.workerDelegationTrace ||
    opts.knowledgeTrace ||
    opts.model ||
    opts.effort ||
    typeof opts.readOnlyMode !== 'boolean' ||
    opts.scopedWriteMode !== !opts.readOnlyMode
  )
    unsupported();
  return [
    '--no-subagents',
    '--ignore-user-config',
    '--ignore-rules',
    ...profile(!opts.readOnlyMode),
    '-c',
    'approval_policy="never"',
    '-c',
    'mcp_servers={}',
    '-c',
    'shell_environment_policy.inherit="none"',
    '-c',
    'allow_login_shell=false',
    '-c',
    'web_search="disabled"',
    ...[
      'apps',
      'hooks',
      'plugins',
      'multi_agent',
      'multi_agent_v2',
      'memories',
    ].flatMap((feature) => ['-c', `features.${feature}=false`]),
  ];
}

function checkPaths(command: string, root: string) {
  const home = realpathSync(homedir());
  if (
    !isAbsolute(command) ||
    realpathSync(command).startsWith(root + sep) ||
    home === root ||
    home.startsWith(root + sep) ||
    root === sep
  )
    unsupported();
  assertBatchConfigAbsent(root);
}

export function assertBatchConfigAbsent(root: string) {
  const home = realpathSync(homedir());
  // --ignore-user-config does not promise to suppress project-local providers.
  for (
    let dir = root;
    dir !== home && dir !== dirname(dir);
    dir = dirname(dir)
  ) {
    if (
      lstatSync(join(dir, '.codex'), {
        throwIfNoEntry: false,
      })?.isSymbolicLink() ||
      lstatSync(join(dir, '.codex', 'config.toml'), { throwIfNoEntry: false })
    )
      throw new Error('codex_project_config');
  }
}

export async function batchEnvironment(command: string, opts: BatchTurn) {
  if (process.platform !== 'darwin') unsupported();
  batchArgs(opts);
  const root = realpathSync(opts.workspaceDir);
  checkPaths(command, root);
  const env = {
    HOME: homedir(),
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin',
    LANG: 'en_US.UTF-8',
  };
  // Probe the installed binary, not just a semver guess. Older CLIs can
  // silently ignore unknown -c settings and fall back to broad filesystem reads.
  try {
    await execa(
      command,
      [
        'sandbox',
        ...profile(!!opts.scopedWriteMode),
        '--',
        '/bin/sh',
        '-c',
        'test -r . && test ! -r "$1" && test ! -w .git && if test "$2" = write; then test -w .; else test ! -w .; fi',
        'probe',
        env.HOME,
        opts.scopedWriteMode ? 'write' : 'read',
      ],
      { env, extendEnv: false, cwd: root, timeout: 5000 },
    );
  } catch {
    unsupported();
  }
  if (realpathSync(opts.workspaceDir) !== root) unsupported();
  checkPaths(command, root);
  return env;
}
