// Fixed packaged WebView observations. The outer runner bounds each phase.
function _chatResumeSmoke(phase) {
  const delivery = phase.includes('-delivery');
  const [step, mode] = phase.replace('-delivery', '').split('-');
  if (
    step === 'reload' &&
    window.__resumeProof &&
    window.__resumeProof.phase !== phase
  )
    return 0;
  if (window.__resumeProof?.phase !== phase)
    window.__resumeProof = { phase, i: 0 };
  const state = window.__resumeProof;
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
  const source = el('resume');
  const count = text.split('Continue the interrupted task.').length - 1;
  const draft = 'Keep this draft';
  if (text.includes('recovered_conversation_json') || text.includes(draft))
    return 240;
  const research = active === 0 && text.includes('The queue is ready.');
  const empty = tabs.length === 1 && tabs[0].textContent.includes('Untitled');
  if (step === 'initial') {
    if (!state.i) click(space('Development'));
    else if (
      input &&
      research &&
      !busy(0) &&
      el('interrupted') &&
      source &&
      !count
    )
      return 255;
  } else if (step === 'crash') {
    if (delivery && !state.i) click(tabs[1]?.querySelector('button'));
    else if (state.i === Number(delivery) && active === Number(delivery))
      click(source);
    else if (el('refresh')) return 255;
  } else if (step === 'retry' || (step === 'reload' && mode !== 'workflow')) {
    if (!state.i)
      click(step === 'retry' ? el('refresh') : space('Development'));
    else if (delivery && active === 0 && state.i === 1 && source)
      click(tabs[1]?.querySelector('button'));
    else if (
      active === Number(delivery) &&
      (delivery ? text.includes('Parcel dispatched.') : research) &&
      input &&
      !el('refresh') &&
      !busy(active) &&
      count === (mode === 'before' ? 0 : 1) &&
      (mode === 'terminal'
        ? !source &&
          text.includes(
            (delivery ? 'Delivery' : 'Research') + ' offline reply ready.',
          )
        : source && el('interrupted'))
    )
      return 255;
  } else if (step === 'workflow') {
    switch (state.i) {
      case 0:
        write(draft);
        break;
      case 1:
        click(source);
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
        if (active === 1 && busy(0) && count === 0 && source)
          write('Second draft');
        break;
      case 4:
        click(source);
        break;
      case 5:
        if (busy(0) && busy(1) && text.includes('Delivery'))
          click(tabs[0]?.querySelector('button'));
        break;
      case 6:
        if (research && busy(1) && input?.value === draft && count === 1)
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
        if (research && el('interrupted') && input?.value === draft && source)
          state.i++;
        break;
      case 10:
        click(source);
        break;
      case 11:
        if (
          text.includes('Research offline reply ready.') &&
          !busy(0) &&
          count === 2 &&
          !source &&
          input?.value === draft
        )
          click(space('Empty'));
        break;
      case 12:
        if (empty && !source) write('Sample force');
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
        if (!busy(0) && el('interrupted') && source) state.i++;
        break;
      case 17:
        click(source);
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
      count === 1 &&
      source &&
      text.includes('Sample force')
    )
      return 255;
  } else if (step === 'shutdown') {
    if (state.i === 0) click(source);
    else if (busy(0) && text.split('Untitled').length === 4) return 255;
  }
  return state.i;
}
