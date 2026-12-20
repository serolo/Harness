export type AgentProvider = 'claude' | 'codex';

export class AgentRuntimeError extends Error {
  constructor(category?: string);
  readonly category: string;
}

interface ProviderCommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

interface ProviderRuntime {
  root: string;
  uid: number;
  binaries: Record<AgentProvider, string | null>;
  run(
    provider: AgentProvider,
    operation: 'version' | 'status' | 'login' | 'logout',
    signal?: AbortSignal,
  ): Promise<ProviderCommandResult>;
  attempted(provider: AgentProvider): Promise<boolean>;
  markAttempt(provider: AgentProvider): Promise<void>;
}

interface AgentStatus {
  id: 'claude_code' | 'codex';
  capabilities: {
    supportsResume: false;
    supportsMcp: false;
    supportsPlanMode: false;
    rawTerminalFallback: false;
  };
  detect: {
    installed: boolean;
    authenticated: boolean;
    version?: string;
    authMethod?: 'cli';
  };
}

export interface AgentRuntime {
  list(): Promise<AgentStatus[]>;
  connect(provider: AgentProvider, signal: AbortSignal): Promise<boolean>;
  disconnect(provider: AgentProvider): Promise<void>;
}

export function validateProviderExecutables(): Promise<
  Record<AgentProvider, string | null>
>;
export function prepareAgentRuntime(runtimeProfileRoot: string): Promise<void>;
export function openAgentRuntime(
  runtimeProfileRoot: string,
): Promise<AgentRuntime>;
export function cleanupAgentRuntime(runtimeProfileRoot: string): Promise<void>;
export function createAgentSession(runtime: ProviderRuntime): AgentRuntime;
export function agentProviderOptions(
  root: string,
  provider: AgentProvider,
): { cwd: string; env: Record<string, string> };
export function parseAgentStatus(
  provider: AgentProvider,
  result: ProviderCommandResult,
  configDirectory: string,
): boolean;
export function hasUnmanagedAgentProfile(
  enrollment: ProviderCommandResult,
  configuration: ProviderCommandResult,
): boolean;
export function isAgentPreferenceAbsent(
  result: ProviderCommandResult,
  domain: string,
  key?: string,
): boolean;
