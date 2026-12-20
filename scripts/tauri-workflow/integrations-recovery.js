// Used only in a throwaway offline package. All actions use the real panel.
function _integrationsRecovery(step, { byId, text, enabled, overlay }) {
  if (!overlay) {
    byId('open-settings')?.click();
    return 0;
  }
  const action = step.slice('jira-'.length);
  const section = byId('settings-section-integrations', overlay);
  if (!section) {
    if (action === 'leave' && byId('settings-section-general', overlay))
      return 1;
    byId('settings-nav-integrations', overlay)?.click();
    return 0;
  }
  const panel = byId('offline-integrations', section);
  if (!panel) return 0;
  const label = text(panel);
  if (
    !label.includes('Offline integration simulation') ||
    !label.includes(
      'No real account is connected. Samples are discarded on quit.',
    ) ||
    section.querySelector('input,textarea,a,iframe,[contenteditable],.xterm')
  )
    return 253;
  const el = (name) => byId('integrations-' + name, panel);
  const { state, revision, status } = panel.dataset;
  if (action === 'leave') {
    byId('settings-nav-general', overlay)?.click();
    return 0;
  }
  if (action === 'error')
    return state === 'error' &&
      enabled(el('retry')) &&
      !el('logout') &&
      !el('complete') &&
      !label.includes('Sample site')
      ? 1
      : 0;
  if (action === 'focus') {
    const button = el('begin');
    if (!enabled(button)) return 0;
    button.focus();
    return document.activeElement === button ? 1 : 254;
  }
  if (action === 'pending')
    return state === 'pending' &&
      enabled(el('complete')) &&
      enabled(el('cancel'))
      ? 1
      : 0;
  if (action === 'held')
    return (state === 'busy' || state === 'pending') &&
      !enabled(el('complete')) &&
      enabled(el('cancel'))
      ? 1
      : 0;
  if (['begin', 'complete', 'cancel', 'logout', 'retry'].includes(action)) {
    if (!enabled(el(action))) return 0;
    el(action).click();
    return 1;
  }
  if (state !== 'ready' || !enabled(el('refresh'))) return 0;
  const select = el('sample');
  // Only the explicit choice step may change storage. A post-reload check
  // must never recreate a missing publication.
  if (action.startsWith('choose-')) {
    const code = {
      'choose-unsupported': 2,
      'choose-failed': 3,
      'choose-installed': 0,
    }[action];
    if (code === undefined || !enabled(select) || select.value === String(code))
      return 254;
    select.value = String(code);
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return 1;
  }
  const expected = {
    empty: [0, 0],
    saved: [1, 4],
    renewed: [2, 4],
    unsupported: [1, 2],
    failed: [2, 3],
    restored: [3, 0],
  }[action];
  if (!expected) return 254;
  const [version, code] = expected;
  if (revision !== String(version) || status !== String(code)) return 0;
  if (code === 4)
    return label.includes('Sample site') &&
      enabled(el('logout')) &&
      text(el('begin')).includes('Sign in again') &&
      !select
      ? 1
      : 254;
  if (
    !label.includes('Not connected') ||
    (code === 2 && !label.includes('This sample site is unsupported.')) ||
    (code === 3 && !label.includes('The simulated inspection failed.')) ||
    (code === 0 &&
      !label.includes('The simulated CLI is installed and signed out.')) ||
    !enabled(select) ||
    select.value !== String(code) ||
    el('logout') ||
    !enabled(el('begin'))
  )
    return 254;
  return 1;
}
