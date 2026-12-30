// Fixed, DOM-only steps. Only a numeric progress value crosses the boundary.
function _knowledgeApprovalSmoke(phase) {
  const byId = (id, root = document) =>
    root.querySelector(`[data-testid="${id}"]`);
  const click = (button) => {
    if (!(button instanceof HTMLButtonElement) || button.disabled) return false;
    button.click();
    return true;
  };
  const open = [
    () =>
      click(
        document.querySelector(
          '[data-testid="workspace-item"][data-workspace-id="dev-workspace"] button',
        ),
      ),
    () => click(byId('right-tool-more')),
    () => click(byId('right-tool-knowledge')),
  ];
  const tab = (name) => byId('knowledge-view-' + name);
  const selected = (name) =>
    tab(name)?.getAttribute('aria-selected') === 'true';
  const search = (query) => {
    const input = byId('knowledge-search-input');
    if (!(input instanceof HTMLInputElement) || input.disabled) return false;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    ).set.call(input, query);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  };
  const oldBody = 'Queue jobs use a local cache.';
  const newBody = 'Queue jobs refresh expired entries on the next request.';
  const result = (body) => {
    const hits = byId('knowledge-search-results')?.querySelectorAll('button');
    return (
      hits?.length === 1 &&
      hits[0].title === 'guides/queue.md' &&
      byId('knowledge-search-snippet', hits[0])?.textContent === body &&
      hits[0]
    );
  };
  const reading = (body) => {
    const text = byId('knowledge-page')?.textContent;
    return (
      selected('content') &&
      text?.includes('guides/queue.md') &&
      text.includes(body) &&
      !text.includes(body === newBody ? oldBody : newBody)
    );
  };
  const history = (approved) => {
    const rows = byId('knowledge-history-list')?.children;
    const expected = ['a17cbea', 'b42da71'];
    if (approved) expected.unshift('c23a000');
    return (
      selected('history') &&
      rows?.length === expected.length &&
      expected.every(
        (prefix, i) => rows[i].querySelector('code')?.textContent === prefix,
      ) &&
      (!approved ||
        (rows[0].querySelector('p')?.textContent === 'Clarify cache lifetime' &&
          rows[0].textContent.includes('Sample Reviewer')))
    );
  };
  const control = (row, name) =>
    [...row.querySelectorAll('button')].find(
      (button) => button.textContent.trim() === name && !button.disabled,
    );
  const review = (approved) => {
    const rows = byId('knowledge-proposal-list')?.children;
    if (!selected('review') || rows?.length !== (approved ? 1 : 2))
      return false;
    const retry = rows[rows.length - 1];
    if (
      retry.querySelector('h3')?.textContent !== 'Rename the retry guide' ||
      retry.querySelectorAll('button').length !== 1 ||
      !control(retry, 'Reject')
    )
      return false;
    return (
      approved ||
      (rows[0].querySelector('h3')?.textContent === 'Clarify cache lifetime' &&
        control(rows[0], 'Reject') &&
        control(rows[0], 'Approve changes'))
    );
  };
  const openQueue = (approved) => [
    () => selected('content') && search(approved ? 'refresh' : 'local'),
    () => click(result(approved ? newBody : oldBody)),
    () => reading(approved ? newBody : oldBody),
  ];
  const inspect = (approved) => [
    ...openQueue(approved),
    () => click(tab('history')),
    () => history(approved) && click(tab('review')),
    () => review(approved),
  ];
  const disabled = () =>
    !byId('workspace-knowledge-available') &&
    byId('workspace-knowledge-unavailable')?.textContent.includes(
      'Knowledge is disabled',
    );
  const steps = {
    initial: [...open, ...inspect(false)],
    disabled: [disabled],
    restored: [
      () => selected('content') && click(tab('review')),
      () => review(false),
    ],
    approve: [
      () => click(review(false)),
      () => review(true) && click(tab('content')),
      ...inspect(true),
    ],
    reload: [...open, ...inspect(true)],
    revoked: [disabled],
    enabled: inspect(true),
    reader: [...open, ...openQueue(false)],
    // No clicks, commands or navigation after the broker-only decision.
    event: [() => reading(newBody)],
    restart: [...open, ...inspect(true)],
  }[phase];
  const state = (window.__harnessApprovalSmoke ??= { phase, step: 0 });
  if (state.phase !== phase) {
    const previous = {
      disabled: 'initial',
      restored: 'disabled',
      approve: 'restored',
      revoked: 'reload',
      enabled: 'revoked',
      event: 'reader',
    };
    if (!state.done || previous[phase] !== state.phase) return 0;
    Object.assign(state, { phase, step: 0, done: false });
  }
  if (state.step < steps.length && steps[state.step]()) state.step++;
  state.done = state.step === steps.length;
  return state.done ? 255 : state.step;
}
