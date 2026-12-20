// Fixed WebView steps. Only visible state and completed IPC move the driver.
function _chatActionsSmoke(phase) {
  const [stage, action, windowName] = phase.split('-');
  const after = windowName === 'after';
  const closing = action === 'workspace';
  const forked = action !== 'fork' || after;
  // Ignore the previous document while WebKit schedules the reload.
  if (stage === 'reload' && window.__actionProof?.phase.startsWith('retry-'))
    return 0;
  if (window.__actionProof?.phase !== phase)
    window.__actionProof = { phase, step: 0 };
  const proof = window.__actionProof;
  const get = (id) => document.querySelector('[data-testid="' + id + '"]');
  const workspace = (name) =>
    Array.from(
      document.querySelectorAll('[data-testid="workspace-item"] button'),
    ).find((b) => b.textContent.includes(name));
  const tabs = Array.from(
    document.querySelectorAll('[data-testid="center-tabs"] [role="tab"]'),
  );
  const labels = tabs
    .map((t) => t.querySelector('button')?.textContent.trim())
    .join('|');
  const tab = (i) => tabs[i]?.querySelector('button');
  const active = tabs.findIndex(
    (t) => t.getAttribute('aria-selected') === 'true',
  );
  const text = get('chat-fixture-transcript')?.textContent ?? '';
  const loaded = get('chat-fixture-notice') && get('chat-clear-context');
  const empty =
    loaded &&
    get('chat-fixture-empty') &&
    !text.includes('Parcel') &&
    !text.includes('queue');
  const research =
    loaded &&
    active === 0 &&
    get('chat-fixture-interrupted') &&
    text.includes('The queue is ready.') &&
    !text.includes('Parcel') &&
    !get('chat-fixture-fork');
  const delivery =
    loaded &&
    active === 1 &&
    text.includes('Parcel dispatched.') &&
    !text.includes('queue') &&
    get('chat-fixture-fork');
  const pending = empty && get('chat-fixture-pending');
  const click = (b) => {
    if (b && !b.disabled) {
      b.click();
      proof.step++;
    }
  };
  const clicked = (id) => click(get(id));
  if (stage === 'initial') {
    switch (proof.step) {
      case 0:
        if (workspace('Empty')) click(workspace('Development'));
        break;
      case 1:
        if (research && labels === 'Research|Delivery') click(tab(1));
        break;
      case 2:
        if (delivery) clicked('chat-clear-context');
        break;
      case 3:
        if (document.activeElement === get('chat-clear-cancel'))
          clicked('chat-clear-cancel');
        break;
      case 4:
        if (delivery && !get('chat-clear-confirm'))
          clicked('chat-clear-workspace');
        break;
      case 5:
        if (document.activeElement === get('chat-clear-cancel'))
          clicked('chat-clear-cancel');
        break;
      case 6:
        if (delivery && !get('chat-clear-confirm')) return 255;
    }
  } else if (stage === 'prepare') {
    if (action === 'fork') return delivery ? 255 : 0;
    switch (proof.step) {
      case 0:
        if (delivery) clicked('chat-fixture-fork');
        break;
      case 1:
        if (
          active === 2 &&
          pending &&
          labels === 'Research|Delivery|Forked chat'
        )
          click(tab(1));
        break;
      case 2:
        if (delivery) {
          if (!closing) return 255;
          clicked('chat-context-close-1');
        }
        break;
      case 3:
        clicked('chat-close-confirm');
        break;
      case 4:
        if (pending && labels === 'Research|Forked chat') return 255;
    }
  } else if (stage === 'interrupt') {
    if (
      get('chat-fixture-error') &&
      !loaded &&
      proof.step === (action === 'fork' ? 1 : 2)
    )
      return 255;
    if (proof.step === 0)
      clicked(action === 'fork' ? 'chat-fixture-fork' : 'chat-clear-' + action);
    else if (proof.step === 1 && action !== 'fork')
      clicked('chat-clear-confirm');
  } else {
    const expected =
      'Research' +
      (closing ? '' : '|Delivery') +
      (forked ? '|Forked chat' : '');
    switch (proof.step) {
      case 0:
        if (stage === 'retry')
          click(
            get('chat-fixture-error')?.parentElement.querySelector('button'),
          );
        else click(workspace('Development'));
        break;
      case 1:
        if (loaded && labels === expected) click(tab(0));
        break;
      case 2:
        if (
          closing && after
            ? active === 0 && empty && get('chat-clear-workspace').disabled
            : research
        )
          click(tab(1));
        break;
      case 3:
        if (
          closing
            ? pending
            : action === 'context' && after
              ? empty &&
                active === 1 &&
                !pending &&
                get('chat-clear-context').disabled
              : delivery
        ) {
          if (!closing && forked) click(tab(2));
          else proof.step++;
        }
        break;
      case 4:
        if (!forked || pending) click(workspace('Empty'));
        break;
      case 5:
        if (
          empty &&
          labels === 'Untitled' &&
          get('chat-clear-workspace').disabled
        )
          return 255;
    }
  }
  return proof.step;
}
