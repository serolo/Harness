// Evaluated only by the packaged edit smoke. Every step waits for visible UI.
function _chatEditSmoke(phase) {
  const state = (window.__harnessEditProof ??= { phase, step: 0 });
  if (state.phase !== phase) return 0;
  const byId = (id) => document.querySelector('[data-testid="' + id + '"]');
  const workspace = (name) =>
    Array.from(
      document.querySelectorAll('[data-testid="workspace-item"] button'),
    ).find((b) => b.textContent.includes(name));
  const tabs = Array.from(
    document.querySelectorAll('[data-testid="center-tabs"] [role="tab"]'),
  );
  const labels = tabs
    .map((t) => t.querySelector('button')?.textContent?.trim())
    .join('|');
  const active = tabs.findIndex(
    (t) => t.getAttribute('aria-selected') === 'true',
  );
  const text = byId('chat-fixture-transcript')?.textContent ?? '';
  const loaded =
    byId('chat-fixture-notice') &&
    byId('chat-new') &&
    !byId('chat-new').disabled;
  const empty =
    loaded &&
    !!byId('chat-fixture-empty') &&
    !text.includes('Parcel dispatched.') &&
    !text.includes('The queue');
  const research =
    loaded &&
    active === 0 &&
    !!byId('chat-fixture-interrupted') &&
    text.includes('The queue is ready.') &&
    !text.includes('Parcel dispatched.');
  const click = (button) => {
    if (button && !button.disabled) {
      button.click();
      state.step++;
    }
  };
  const input = byId('chat-context-name-input');
  const key = (k) => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: k, bubbles: true }),
    );
    state.step++;
  };
  const close = (i) => click(byId('chat-context-close-' + i));
  const confirm = () => click(byId('chat-close-confirm'));
  if (byId('chat-fixture-error')) return 90 + state.step;
  if (phase !== 'initial') {
    if (state.step === 0) click(workspace('Development'));
    else if (
      state.step === 1 &&
      research &&
      labels === (phase === 'after' ? 'Crash proof' : 'Research')
    )
      click(workspace('Empty'));
    else if (state.step === 2 && empty && labels === 'Untitled') return 255;
    return state.step;
  }
  switch (state.step) {
    case 0:
      if (workspace('Empty')) click(workspace('Development'));
      break;
    case 1:
      if (research && labels === 'Research|Delivery') click(byId('chat-new'));
      break;
    case 2:
      if (empty && active === 2)
        click(tabs[2].querySelector('[aria-label^="Rename "]'));
      break;
    case 3:
      if (input) key('Escape');
      break;
    case 4:
      if (!input && labels === 'Research|Delivery|Untitled')
        click(tabs[2].querySelector('[aria-label^="Rename "]'));
      break;
    case 5:
      if (input) {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        ).set.call(input, '  Notes 🌱  ');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        state.step++;
      }
      break;
    case 6:
      if (input) key('Enter');
      break;
    case 7:
      if (empty && labels === 'Research|Delivery|Notes 🌱')
        click(tabs[1].querySelector('button'));
      break;
    case 8:
      if (active === 1 && text.includes('Parcel dispatched.')) close(1);
      break;
    case 9:
      click(byId('chat-close-cancel'));
      break;
    case 10:
      if (
        !byId('chat-close-confirm') &&
        labels === 'Research|Delivery|Notes 🌱'
      )
        close(1);
      break;
    case 11:
      confirm();
      break;
    case 12:
      if (active === 1 && labels === 'Research|Notes 🌱' && empty)
        click(tabs[0].querySelector('button'));
      break;
    case 13:
      if (research) close(1);
      break;
    case 14:
      confirm();
      break;
    case 15:
      if (research && labels === 'Research') click(workspace('Empty'));
      break;
    case 16:
      if (empty && labels === 'Untitled') {
        state.previous = tabs[0];
        close(0);
      }
      break;
    case 17:
      confirm();
      break;
    case 18:
      if (empty && labels === 'Untitled' && tabs[0] !== state.previous)
        click(workspace('Development'));
      break;
    case 19:
      if (research && labels === 'Research') return 255;
      break;
  }
  return state.step;
}
