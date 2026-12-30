// Keep availability independent of authentication. An incomplete Electron
// status can expose installation guidance and an active site simultaneously.
type Flags = { available?: boolean; authenticated?: boolean };

export function jiraConnectionPolicy(status: Flags | null, busy: boolean) {
  const connected = Boolean(status?.authenticated);
  const signIn = status?.available
    ? connected
      ? ('Sign in again' as const)
      : ('Sign in' as const)
    : null;
  return { connected, signIn, logout: connected, disabled: busy };
}

// Unsupported sites and inspection failure still have an installed CLI.
export function offlineJiraStatus(status: 0 | 1 | 2 | 3 | 4) {
  return { available: status !== 1, authenticated: status === 4 };
}
