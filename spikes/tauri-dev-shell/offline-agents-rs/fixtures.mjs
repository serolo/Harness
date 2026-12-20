// Synthetic status text exercises only the live providers' pure parsers.
// No sample value, user-supplied text or operation identifier enters a transition.
export function samples() {
  const inputs = [];
  const connected = { loggedIn: true };
  for (const result of [
    '{',
    'null',
    { loggedIn: 'true' },
    { loggedIn: false },
    connected,
    { ...connected, authMethod: 'ConSole' },
    { ...connected, authMethod: 'API' },
    { ...connected, apiProvider: 'FIRSTPARTY' },
    { ...connected, apiProvider: 'other' },
  ]) {
    inputs.push({
      kind: 'resolve',
      provider: 'claude_code',
      stdout: typeof result === 'string' ? result : JSON.stringify(result),
      configured: false,
      succeeded: true,
    });
  }
  inputs.push({ ...inputs[0], configured: true });
  for (const stdout of [
    '',
    'Not logged in',
    'LOGGED IN',
    'API Key',
    'unrecognized',
    'not logged in via API key',
  ]) {
    for (const succeeded of [false, true])
      inputs.push({
        kind: 'resolve',
        provider: 'codex',
        stdout,
        configured: false,
        succeeded,
      });
  }
  inputs.push({ ...inputs.at(-2), configured: true });

  const seed = {
    installed: true,
    error: false,
    cli: false,
    configured: false,
    revision: 42,
  };
  for (const provider of ['claude_code', 'codex', 'cursor']) {
    for (const selected of ['cli', 'api_key']) {
      for (const authMethod of ['none', 'cli', 'api_key']) {
        const policy = {
          kind: 'policy',
          provider,
          selected,
          previous: authMethod,
          providerChanged: false,
          installed: true,
          authenticated: authMethod !== 'none',
          authMethod,
        };
        inputs.push(policy, { ...policy, providerChanged: true });
        inputs.push(
          authMethod === 'none'
            ? { ...policy, installed: false }
            : { ...policy, previous: 'none' },
        );
      }
    }
    if (provider === 'cursor') continue;
    const configurations = [
      {},
      { installed: false },
      { error: true },
      { cli: true },
      { configured: true },
      { cli: true, configured: true },
    ];
    for (const patch of configurations) {
      const state = { ...seed, ...patch };
      for (const action of [
        'read',
        'begin',
        'complete',
        'cancel',
        'configure',
        'remove',
        'disconnect',
        'installed',
        'missing',
        'error',
      ])
        inputs.push({
          kind: 'transition',
          provider,
          state,
          pending: false,
          action,
          revision: 42,
        });
    }
    const pending = {
      kind: 'transition',
      provider,
      state: seed,
      pending: true,
      revision: 42,
    };
    for (const action of ['read', 'complete', 'cancel', 'configure', 'begin']) {
      inputs.push({ ...pending, action }, { ...pending, action, revision: 41 });
    }
  }
  return inputs;
}
