// Injected only in a temporary, offline WebView verification build.
function _environmentRecovery(step, { byId, text, enabled, click, overlay }) {
  if (!overlay) {
    click('sample-open', byId('open-settings'));
    return 0;
  }
  const section = byId('settings-section-environment', overlay);
  if (!section) {
    click('sample-section', byId('settings-nav-environment', overlay));
    return 0;
  }
  const editor = byId('offline-environment', section);
  if (!editor) return 0;
  if (
    !text(section).includes('Offline configuration simulation') ||
    section.querySelector(
      'input,textarea,a,[contenteditable],[data-testid="mcp-add-playwright"]',
    )
  )
    return 253;
  const el = (id) => byId(id, section);
  const { state, revision } = editor.dataset;
  const name = step.slice('sample-'.length);
  if (name === 'reveal') {
    const toggle = el('env-reveal-0');
    if (!enabled(toggle)) return 0;
    toggle.click();
    return 1;
  }
  if (name === 'visible') return text(el('env-sample-0')) === 'Amber' ? 1 : 0;
  if (name === 'error')
    return state === 'error' &&
      !el('env-key-0') &&
      !el('env-sample-0') &&
      enabled(el('environment-retry'))
      ? 1
      : 0;
  if (name === 'pending')
    return state === 'pending' && enabled(el('environment-confirm')) ? 1 : 0;
  if (name === 'empty' || name === 'reset-done') {
    return state === 'ready' &&
      revision === (name === 'empty' ? '0' : '2') &&
      !el('env-key-0') &&
      !el('mcp-row-0') &&
      enabled(el('env-add')) &&
      enabled(el('mcp-add'))
      ? 1
      : 0;
  }
  if (name === 'saved' || name === 'edited') {
    const expected = name === 'saved' ? '1' : '2';
    return state === 'ready' &&
      revision === expected &&
      el('env-key-0')?.value === '1' &&
      el('env-value-0')?.value === expected &&
      text(el('env-sample-0')) === '••••'
      ? 1
      : 0;
  }
  if (name === 'focus') {
    const add = el('env-add');
    if (!enabled(add)) return 0;
    add.focus();
    return document.activeElement === add ? 1 : 253;
  }
  if (name === 'choose' || name === 'edit') {
    const control = el(name === 'choose' ? 'env-key-0' : 'env-value-0');
    if (!enabled(control)) return 0;
    control.value = name === 'choose' ? '1' : '2';
    control.dispatchEvent(new Event('change', { bubbles: true }));
    return 1;
  }
  const button = el(name === 'add' ? 'env-add' : 'environment-' + name);
  if (!enabled(button)) return 0;
  button.click();
  return 1;
}
