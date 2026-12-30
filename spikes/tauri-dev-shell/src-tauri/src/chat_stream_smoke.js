// Fixed packaged WebView observations. The outer runner bounds each phase.
function _chatStreamSmoke(phase) {
  const [step, mode] = phase.split('-');
  if (
    step === 'reload' &&
    window.__streamProof &&
    window.__streamProof.phase !== phase
  )
    return 0;
  if (window.__streamProof?.phase !== phase)
    window.__streamProof = { phase, i: 0 };
  const state = window.__streamProof;
  const el = (id) =>
    document.querySelector('[data-testid="chat-fixture-' + id + '"]');
  const tabs = Array.from(
    document.querySelectorAll('[data-testid="center-tabs"] [role="tab"]'),
  );
  const active = tabs.findIndex(
    (t) => t.getAttribute('aria-selected') === 'true',
  );
  const busy = (n) => tabs[n]?.getAttribute('aria-busy') === 'true';
  const space = (name) =>
    Array.from(
      document.querySelectorAll('[data-testid="workspace-item"] button'),
    ).find((b) => b.textContent.includes(name));
  const click = (b) => {
    if (b && !b.disabled) {
      b.click();
      state.i++;
    }
  };
  const text = el('transcript')?.textContent || '';
  const input = el('prompt');
  const write = (body) => {
    if (!input || input.readOnly) return;
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    ).set.call(input, body);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    state.i++;
  };
  const research = active === 0 && text.includes('The queue is ready.');
  const empty = tabs.length === 1 && tabs[0].textContent.includes('Untitled');
  if (step === 'initial') {
    if (!state.i) click(space('Development'));
    else if (
      input &&
      research &&
      !busy(0) &&
      el('interrupted') &&
      !text.includes('Sample')
    )
      return 255;
  } else if (step === 'crash') {
    if (state.i === 0) write('Sample crash');
    else if (state.i === 1) click(el('send'));
    else if (el('refresh')) return 255;
  } else if (step === 'retry' || (step === 'reload' && mode !== 'workflow')) {
    if (!state.i)
      click(step === 'retry' ? el('refresh') : space('Development'));
    else if (
      research &&
      input &&
      !el('refresh') &&
      !busy(0) &&
      text.split('Sample crash').length === (mode === 'before' ? 1 : 2) &&
      (mode === 'terminal'
        ? text.includes('Research offline reply ready.')
        : !!el('interrupted'))
    )
      return 255;
  } else if (step === 'workflow') {
    switch (state.i) {
      case 0:
        write('Sample one');
        break;
      case 1:
        click(el('send'));
        break;
      case 2:
        if (
          busy(0) &&
          text.includes('Research') &&
          !text.includes('Research offline reply ready.')
        )
          click(tabs[1]?.querySelector('button'));
        break;
      case 3:
        if (active === 1 && busy(0) && !text.includes('Sample one'))
          write('Sample two');
        break;
      case 4:
        click(el('send'));
        break;
      case 5:
        if (busy(0) && busy(1) && text.includes('Delivery'))
          click(tabs[0]?.querySelector('button'));
        break;
      case 6:
        if (research && busy(1) && !text.includes('Sample two'))
          click(el('stop'));
        break;
      case 7:
        if (el('interrupted') && !busy(0) && busy(1))
          click(tabs[1]?.querySelector('button'));
        break;
      case 8:
        if (
          active === 1 &&
          text.includes('Delivery offline reply ready.') &&
          !busy(1)
        )
          click(tabs[0]?.querySelector('button'));
        break;
      case 9:
        if (research && el('interrupted')) write('Sample three');
        break;
      case 10:
        click(el('send'));
        break;
      case 11:
        if (
          text.includes('Research offline reply ready.') &&
          !busy(0) &&
          text.split('Sample one').length === 2
        )
          click(space('Empty'));
        break;
      case 12:
        if (empty) write('Sample force');
        break;
      case 13:
        click(el('send'));
        break;
      case 14:
        if (busy(0) && text.includes('Untitled')) click(el('stop'));
        break;
      case 15:
        click(el('force'));
        break;
      case 16:
        if (!busy(0) && el('interrupted')) write('Sample reload');
        break;
      case 17:
        click(el('send'));
        break;
      case 18:
        if (busy(0) && text.split('Untitled').length === 3) return 255;
    }
  } else if (step === 'reload') {
    if (!state.i) click(space('Empty'));
    else if (el('refresh')) el('refresh').click();
    else if (
      empty &&
      !busy(0) &&
      el('interrupted') &&
      text.split('Sample reload').length === 2 &&
      text.includes('Sample force')
    )
      return 255;
  } else if (step === 'shutdown') {
    if (state.i === 0) write('Sample shutdown');
    else if (state.i === 1) click(el('send'));
    else if (busy(0) && text.split('Untitled').length === 4) return 255;
  }
  return state.i;
}
