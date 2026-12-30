import type { AgentAuthMethod, DetectResult, HarnessId } from '@shared/harness';

export type AgentMethod = Exclude<AgentAuthMethod, 'none'>;

/** Detection describes what is current. Selecting a different card only changes the editor. */
export function agentConnectionPolicy(
  provider: HarnessId,
  selected: AgentMethod,
  detect?: Pick<DetectResult, 'installed' | 'authenticated' | 'authMethod'>,
) {
  const supportsApiKey = provider === 'claude_code' || provider === 'codex';
  const authMethod: AgentAuthMethod = detect?.authenticated
    ? (detect.authMethod ?? 'cli')
    : 'none';
  const selectedMethodConnected = authMethod === selected;
  return {
    installed: detect?.installed ?? false,
    authMethod,
    selectedMethodConnected,
    supportsApiKey,
    canLogin: supportsApiKey && !selectedMethodConnected,
    isManagedApiKey: supportsApiKey && selected === 'api_key',
    isManagedCli: supportsApiKey && selected === 'cli',
  };
}

/** A refresh of the same connection must preserve a manual choice. */
export function synchronizeAgentMethod(
  selected: AgentMethod,
  previous: AgentAuthMethod,
  current: AgentAuthMethod,
  providerChanged: boolean,
): AgentMethod {
  return current !== 'none' && (providerChanged || previous !== current)
    ? current
    : selected;
}
