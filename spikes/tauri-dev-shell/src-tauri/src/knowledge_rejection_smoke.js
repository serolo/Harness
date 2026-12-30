// Fixed DOM journey. Only the numeric step leaves the WebView.
function _knowledgeRejectionSmoke(phase) {
  const byId = (id) => document.querySelector(`[data-testid="${id}"]`);
  const click = (button) => {
    if (!(button instanceof HTMLButtonElement) || button.disabled) return false;
    button.click();
    return true;
  };
  const tab = (view) => byId(`knowledge-view-${view}`);
  const selected = (view) =>
    tab(view)?.getAttribute('aria-selected') === 'true';
  const browser = () => byId('workspace-knowledge-available');
  const open = [
    () =>
      click(
        document.querySelector(
          '[data-testid="workspace-item"][data-workspace-id="dev-workspace"] button',
        ),
      ),
    () => click(byId('right-tool-more')),
    () => click(byId('right-tool-knowledge')),
    () => selected('content') && click(tab('review')),
  ];
  const rows = () =>
    Array.from(byId('knowledge-proposal-list')?.children ?? []);
  const reason = (row) => row.querySelector('input, textarea');
  const reject = (row) => row.querySelector('button');
  const ready = (...titles) => {
    const items = rows();
    return (
      selected('review') &&
      items.length === titles.length &&
      browser()?.textContent.includes('Disposable session') &&
      !browser().querySelector('a') &&
      !browser().textContent.includes(
        'Queue jobs refresh expired entries on the next request.',
      ) &&
      titles.every((title, index) => {
        const row = items[index];
        const button = reject(row);
        return (
          row.querySelector('h3')?.textContent === title &&
          row.querySelectorAll('button').length === 1 &&
          button?.textContent.trim() === 'Reject' &&
          !button.disabled &&
          reason(row)?.getAttribute('aria-label') ===
            'Rejection reason for ' + title &&
          !reason(row).disabled
        );
      })
    );
  };
  const first = 'Clarify cache lifetime';
  const second = 'Rename the retry guide';
  const note = 'Synthetic review only';
  const onePending = () => ready(second) && reason(rows()[0]).value === '';
  const steps = {
    initial: [...open, () => ready(first, second)],
    reject: [
      () => {
        if (!ready(first, second)) return false;
        const field = reason(rows()[0]);
        const prototype =
          field instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(
          field,
          note,
        );
        field.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      },
      () =>
        ready(first, second) &&
        reason(rows()[0]).value === note &&
        click(reject(rows()[0])),
      onePending,
    ],
    reload: [...open, onePending],
    disabled: [
      () =>
        !browser() &&
        !tab('review') &&
        byId('workspace-knowledge-unavailable')?.textContent.includes(
          'Knowledge is disabled',
        ),
    ],
    restored: [() => selected('content') && byId('knowledge-search-disabled')],
    restart: [...open, () => byId('knowledge-search-disabled') && onePending()],
    // No input, navigation or API reads during this phase. Only the live feed can refresh Review.
    event: [
      () =>
        selected('review') &&
        !byId('knowledge-proposal-list') &&
        browser()?.textContent.includes('No knowledge changes need review.'),
    ],
  }[phase];
  const state = (window.__harnessRejectionSmoke ??= { phase, step: 0 });
  if (state.phase !== phase) {
    const prior = {
      reject: 'initial',
      disabled: 'reload',
      restored: 'disabled',
      event: 'restart',
    };
    if (!state.done || prior[phase] !== state.phase) return 0;
    Object.assign(state, { phase, step: 0, done: false });
  }
  if (state.step < steps.length && steps[state.step]()) state.step++;
  state.done = state.step === steps.length;
  return state.done ? 255 : state.step;
}
