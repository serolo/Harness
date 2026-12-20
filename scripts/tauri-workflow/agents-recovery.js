// Inserted into the private comparison driver only.
function _agentsRecovery(
  step,
  { byId, painted, text, enabled, click, seen, overlay },
) {
  const reopen = step === 'agents-reopen';
  const key = reopen ? 'second' : 'first';
  if (step === 'agents-closed') return overlay ? 0 : 1;
  if (!overlay) {
    click(key + '-open', byId('open-settings'));
    return 0;
  }
  const section = byId('settings-section-agents', overlay);
  if (!section) {
    click(key + '-nav', byId('settings-nav-agents', overlay));
    return 0;
  }
  const panel = byId('offline-agent-panel', section);
  if (!panel) return 0;
  if (
    !text(panel).includes(
      'Offline simulation · No real account is connected',
    ) ||
    panel.querySelector('input, textarea, select, a, [contenteditable]')
  )
    return 253;
  const action = (name) => byId('offline-agent-' + name, panel);
  const card = (name) => byId('agent-auth-' + name, panel);
  const status = painted(action('status'));
  const { provider, busy, pending, revision, current } = panel.dataset;
  const codex = provider === 'codex';
  const controls = {
    switch: byId('agent-tab-codex', section),
    back: byId('agent-tab-claude_code', section),
    close: byId('settings-close', overlay),
    key: card('api_key'),
    cli: card('cli'),
  };
  const name = step.slice('agents-'.length);
  if (name === 'focus-missing') {
    const sample = action('missing');
    if (!enabled(sample)) return 0;
    sample.focus();
    return document.activeElement === sample ? 1 : 253;
  }
  if (name.startsWith('do-')) {
    const operation = name.slice(3);
    const control = controls[operation] ?? action(operation);
    if (!enabled(control)) return 0;
    control.focus();
    if (document.activeElement !== control) return 253;
    if (seen(step)) return 253;
    click(step, control);
    return 1;
  }
  if (busy === 'true') return 0;
  if (name === 'codex')
    return codex && revision === '0' && status === 'Disconnected' ? 1 : 0;
  if (codex || provider !== 'claude_code') return 0;
  switch (name) {
    case 'reopen':
    case 'initial':
      return revision === '0' &&
        current === 'none' &&
        pending === 'false' &&
        status === 'Disconnected' &&
        enabled(action('begin'))
        ? 1
        : 0;
    case 'missing':
      return revision === '1' &&
        status.startsWith('CLI missing') &&
        !action('begin')
        ? 1
        : 0;
    case 'error':
      return revision === '2' &&
        status.startsWith('Simulation error') &&
        text(action('installed')) === 'Retry'
        ? 1
        : 0;
    case 'reset':
      return revision === '3' &&
        status === 'Disconnected' &&
        enabled(action('begin'))
        ? 1
        : 0;
    case 'pending':
      return revision === '0' &&
        pending === 'true' &&
        status === 'CLI setup pending' &&
        enabled(action('cancel'))
        ? 1
        : 0;
    case 'connected':
      return revision === '1' &&
        current === 'cli' &&
        status === 'Connected · CLI' &&
        enabled(action('disconnect'))
        ? 1
        : 0;
    case 'selected':
      return revision === '1' &&
        current === 'cli' &&
        card('api_key')?.getAttribute('aria-pressed') === 'true' &&
        enabled(action('configure'))
        ? 1
        : 0;
    case 'configured':
      return revision === '2' &&
        current === 'api_key' &&
        status === 'Connected · API key' &&
        enabled(action('remove'))
        ? 1
        : 0;
    case 'failed':
      return status.startsWith('Status unavailable') &&
        enabled(action('refresh'))
        ? 1
        : 0;
    default:
      return 253;
  }
}
