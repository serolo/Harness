// Native driver, evaluated only in the disposable packaged smoke. Return a step number.
function _chatSmoke(phase) {
  const byId = (id) => document.querySelector('[data-testid="' + id + '"]');
  const state = (window.__harnessChatProof ??= { phase, step: 0 });
  // Wait for the new document on a reload.
  if (state.phase !== phase) return 0;
  const workspace = (name) =>
    [
      ...document.querySelectorAll('[data-testid="workspace-item"] button'),
    ].find((b) => b.textContent.includes(name));
  const select = (name) => {
    const button = workspace(name);
    if (!button || button.disabled) return false;
    button.click();
    return true;
  };
  const tabs = [
    ...document.querySelectorAll('[data-testid="center-tabs"] [role="tab"]'),
  ];
  const labels = tabs.map((tab) =>
    tab.querySelector('button')?.textContent?.trim(),
  );
  const selected = tabs.findIndex(
    (tab) => tab.getAttribute('aria-selected') === 'true',
  );
  const text = byId('chat-fixture-transcript')?.textContent ?? '';
  const loaded =
    byId('chat-fixture-notice') &&
    !byId('chat-new') &&
    !byId('chat-fixture-error');
  const two = loaded && labels.join('|') === 'Research|Delivery';
  const research =
    two &&
    selected === 0 &&
    !!byId('chat-fixture-interrupted') &&
    text.includes('The queue is ready.') &&
    text.indexOf('Waiting for a reply.') >
      text.indexOf('The queue is ready.') &&
    !text.includes('Parcel dispatched.');
  const delivery =
    two &&
    selected === 1 &&
    text.includes('Parcel dispatched.') &&
    !text.includes('The queue') &&
    !text.includes('Waiting for a reply.') &&
    !byId('chat-fixture-interrupted');
  const empty =
    loaded &&
    labels.join('|') === 'Untitled' &&
    byId('chat-fixture-empty') &&
    !text.includes('Parcel dispatched.');
  if (byId('chat-fixture-error')) return 90;
  switch (state.step) {
    case 0:
      if (workspace('Empty') && select('Development')) state.step++;
      break;
    case 1:
      if (research) {
        tabs[1].querySelector('button').click();
        state.step++;
      }
      break;
    case 2:
      if (delivery) {
        tabs[0].querySelector('button').click();
        state.step++;
      }
      break;
    case 3:
      if (research) {
        tabs[1].querySelector('button').click();
        state.step++;
      }
      break;
    case 4:
      if (delivery && select('Empty')) state.step++;
      break;
    case 5:
      if (empty && select('Development')) state.step++;
      break;
    case 6:
      if (delivery && select('Empty')) state.step++;
      break;
    case 7:
      if (empty) return 255;
      break;
  }
  return state.step;
}
