// Pure authentication decisions shared with the disposable offline simulator.
// Keep provider discovery, executable lookup and credentials in the live adapters.
import type { AgentAuthMethod } from '@shared/harness';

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
