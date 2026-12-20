// Inserted into the fixed private driver, never installed in the WebView.
function _chatRecovery(step, phase) {
  const find = (id) => document.querySelector('[data-testid="' + id + '"]');
  const el = (id) => find('chat-fixture-' + id);
  const marked = (key) =>
    performance.getEntriesByName('proof-' + key).length > 0;
  const mark = (key) => performance.mark('proof-' + key);
  const text = () => el('transcript')?.textContent || '';
  const press = (key, button) => {
    if (marked(key)) return true;
    if (button && !button.disabled) {
      mark(key);
      button.click();
    }
    return false;
  };
  const send = (key, duplicate = false) => {
    const input = el('prompt');
    if (marked('send' + key)) return true;
    if (!input || input.readOnly || input.disabled) return false;
    const prompt = 'Sample ' + key;
    if (input.value !== prompt) {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      ).set.call(input, prompt);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return false;
    }
    const button = el('send');
    if (!button || button.disabled) return false;
    mark('send' + key);
    button.click();
    if (duplicate) button.click();
    return false;
  };
  const partial = (key) =>
    !!el('stop') &&
    text().includes('Sample ' + key) &&
    [...(el('transcript')?.querySelectorAll('[data-testid="turn"]') ?? [])]
      .at(-1)
      ?.textContent.includes('Development');
  const complete = (key) =>
    !!el('send') &&
    text().includes('Sample ' + key) &&
    [...(el('transcript')?.querySelectorAll('[data-testid="turn"]') ?? [])].at(
      -1,
    )?.dataset.status === 'completed';
  if (step === 'damage') {
    if (!el('empty')) return 0;
    performance.mark('comparison-reload');
    mark(phase);
    return 1;
  }
  if (step === 'fault')
    return send('crash') && el('refresh') && !el('refresh').disabled ? 1 : 0;
  if (step === 'recover') {
    if (!press('refresh', el('refresh'))) return 201;
    if (el('error')) return 241;
    if (marked('sendnext') && el('refresh')) return 242;
    if (!marked('recovered')) {
      if (!el('send')) return el('refresh') ? 202 : 203;
      if (
        phase === 'before'
          ? !el('empty')
          : phase === 'terminal'
            ? !complete('crash')
            : !el('interrupted')
      )
        return 254;
      mark('recovered');
    }
    if (!send('next')) return el('prompt')?.value === 'Sample next' ? 204 : 205;
    if (complete('next')) return 1;
    return el('stop') ? 206 : 207;
  }
  if (step === 'revoke') return send('checkout') && el('refresh') ? 1 : 0;
  if (step === 'exercise') {
    if (!send('one', true)) return 0;
    if (!marked('first')) {
      if (!complete('one')) return 0;
      mark('first');
    }
    for (const name of ['two', 'force']) {
      if (marked('done' + name)) continue;
      if (!send(name)) return 0;
      if (!marked('stop' + name) && !partial(name)) return 0;
      if (!press('stop' + name, el('stop'))) return 0;
      if (name === 'force' && !press('force', el('force'))) return 0;
      if (!el('send') || !el('interrupted')) return 0;
      mark('done' + name);
    }
    return send('reload') && partial('reload') ? 1 : 0;
  }
  if (step === 'after-exercise') {
    if (marked('sendreload')) return 0;
    const item = document.querySelector(
      '[data-workspace-id="dev-workspace"] button',
    );
    if (!press('select', item)) return 0;
    if (el('error'))
      press('retry', el('error').parentElement.querySelector('button'));
    if (!marked('restored')) {
      if (
        !el('interrupted') ||
        !text().includes('Sample reload') ||
        !el('send')
      )
        return 0;
      mark('restored');
    }
    if (!send('next')) return 0;
    if (!marked('next')) {
      if (!complete('next')) return 0;
      mark('next');
    }
    return send('shutdown') && partial('shutdown') ? 1 : 0;
  }
  return 255;
}
