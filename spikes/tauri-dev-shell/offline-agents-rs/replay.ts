// Verification only. Reject unexpected fields before reaching a pure decision.
// A well-formed but disallowed transition returns JSON null, distinct from ''.
type OfflineProvider = 'claude_code' | 'codex';
type HarnessId = OfflineProvider | 'cursor';
type AgentMethod = 'cli' | 'api_key';
type AgentAuthMethod = AgentMethod | 'none';
type Detection = { authenticated: boolean; authMethod: AgentAuthMethod };
type DetectResult = Detection & { installed: boolean };
type OfflineAgentState = {
  installed: boolean;
  error: boolean;
  cli: boolean;
  configured: boolean;
  revision: number;
};

function revision(value: number) {
  return (
    Number.isSafeInteger(value) && value >= 0 && value <= MAX_AGENT_REVISION
  );
}
function validState(state: OfflineAgentState, pending: boolean) {
  if (!state || typeof state !== 'object' || Object.keys(state).length !== 5)
    return false;
  const { installed, error, cli, configured } = state;
  return (
    [installed, error, cli, configured, pending].every(
      (v) => typeof v === 'boolean',
    ) &&
    revision(state.revision) &&
    (state.revision !== 0 || (installed && !error && !cli && !configured)) &&
    (installed || !error) &&
    ((installed && !error) || !(cli || configured || pending)) &&
    !(pending && (cli || configured))
  );
}
function encode(value: object) {
  // serde_json orders object fields lexically, including nested snapshots.
  return JSON.stringify(
    value,
    [
      ...Object.keys(value),
      'installed',
      'error',
      'cli',
      'configured',
      'revision',
    ].sort(),
  );
}

declare const MAX_AGENT_REVISION: number;
declare const actions: string[];
declare function resolveClaudeAuthDetails(
  stdout: string,
  configured: boolean,
): Detection;
declare function resolveCodexAuthMethod(
  stdout: string,
  configured: boolean,
  succeeded: boolean,
): AgentAuthMethod;
declare function agentConnectionPolicy(
  provider: HarnessId,
  selected: AgentMethod,
  detect: DetectResult,
): DetectResult;
declare function synchronizeAgentMethod(
  selected: AgentMethod,
  previous: AgentAuthMethod,
  current: AgentAuthMethod,
  providerChanged: boolean,
): AgentMethod;
declare function detectOfflineAgent(
  provider: OfflineProvider,
  state: OfflineAgentState,
): Detection;
declare function transitionOfflineAgent(
  state: OfflineAgentState,
  pending: boolean,
  action: string,
  revision: number,
): { state: OfflineAgentState; pending: boolean } | undefined;

export function replay(encoded: string): string {
  if (
    typeof encoded !== 'string' ||
    new TextEncoder().encode(encoded).length > 1024
  )
    return '';
  let sample;
  try {
    sample = JSON.parse(encoded);
  } catch {
    return '';
  }
  if (!sample || typeof sample !== 'object' || Array.isArray(sample)) return '';
  const { kind, provider } = sample;
  const size = Object.keys(sample).length;
  if (kind === 'policy') {
    const {
      selected,
      previous,
      providerChanged,
      installed,
      authenticated,
      authMethod,
    } = sample;
    const methods = ['cli', 'api_key', 'none'];
    if (
      size !== 8 ||
      !['claude_code', 'codex', 'cursor'].includes(provider) ||
      !['cli', 'api_key'].includes(selected) ||
      !methods.includes(previous) ||
      !methods.includes(authMethod) ||
      ![providerChanged, installed, authenticated].every(
        (v) => typeof v === 'boolean',
      )
    )
      return '';
    const policy = agentConnectionPolicy(provider, selected, {
      installed,
      authenticated,
      authMethod,
    });
    return encode({
      ...policy,
      synchronized: synchronizeAgentMethod(
        selected,
        previous,
        policy.authMethod,
        providerChanged,
      ),
    });
  }
  if (provider !== 'claude_code' && provider !== 'codex') return '';
  if (kind === 'resolve') {
    const { stdout, configured, succeeded } = sample;
    if (
      size !== 5 ||
      typeof stdout !== 'string' ||
      /\p{Cs}/u.test(stdout) ||
      typeof configured !== 'boolean' ||
      typeof succeeded !== 'boolean'
    )
      return '';
    if (provider === 'claude_code')
      return encode(resolveClaudeAuthDetails(stdout, configured));
    const authMethod = resolveCodexAuthMethod(stdout, configured, succeeded);
    return encode({ authMethod, authenticated: authMethod !== 'none' });
  }
  const { state, pending, action } = sample;
  if (
    kind !== 'transition' ||
    size !== 6 ||
    !actions.includes(action) ||
    !revision(sample.revision) ||
    !validState(state, pending)
  )
    return '';
  const next = transitionOfflineAgent(state, pending, action, sample.revision);
  return next
    ? encode({ ...next, ...detectOfflineAgent(provider, next.state) })
    : 'null';
}
