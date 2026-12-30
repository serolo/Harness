// A fixed DOM-only driver. Only its numeric step escapes the renderer.
function _knowledgeSmoke(phase) {
  const byId = (id, scope = document) =>
    scope.querySelector(`[data-testid="${id}"]`);
  const click = (button) => {
    if (!(button instanceof HTMLButtonElement) || button.disabled) return false;
    button.click();
    return true;
  };
  const edit = (input, value) => {
    if (!(input instanceof HTMLInputElement) || input.disabled) return false;
    input.focus();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    ).set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.blur();
    return true;
  };
  const search = (value) => edit(byId('knowledge-search-input'), value);
  const buttons = () => [
    ...(byId('knowledge-search-results')?.querySelectorAll('button') ?? []),
  ];
  const cache = ['guides/cache.md', 'Cache entries expire after one minute.'];
  const queue = ['guides/queue.md', 'Queue jobs use a local cache.'];
  const retry = ['guides/retry.md', 'Retry failed queue jobs once.'];
  const ranked = (...expected) => {
    const rows = buttons();
    return (
      rows.length === expected.length &&
      expected.every(
        ([path, snippet], index) =>
          rows[index].title === path &&
          byId('knowledge-search-snippet', rows[index])?.textContent ===
            snippet,
      )
    );
  };
  const browse = [
    () =>
      click(
        document.querySelector(
          '[data-testid="workspace-item"][data-workspace-id="dev-workspace"] button',
        ),
      ),
    () => click(byId('right-tool-more')),
    () => click(byId('right-tool-knowledge')),
  ];
  const available = () => byId('workspace-knowledge-available');
  const folder = () => available()?.querySelector('button[title="guides"]');
  const tab = (view) => byId(`knowledge-view-${view}`);
  const selected = (view) =>
    tab(view)?.getAttribute('aria-selected') === 'true';
  const seeded = () =>
    selected('content') &&
    tab('history') &&
    tab('review') &&
    folder()?.querySelector('[aria-label="3 pages"]');
  // Check ordered visible values independently of the sidecar response.
  // Dates are localized by the system WebView.
  const historyVisible = () => {
    const rows = byId('knowledge-history-list')?.children;
    return (
      selected('history') &&
      rows?.length === 2 &&
      [
        ['Document the retry policy', 'Sample Editor', 'a17cbea'],
        ['Add queue and cache guides', 'Sample Writer', 'b42da71'],
      ].every(([subject, author, commit], index) => {
        const row = rows[index];
        return (
          row.querySelector('p')?.textContent === subject &&
          row.textContent.includes(author) &&
          row.querySelector('code')?.textContent === commit
        );
      })
    );
  };
  const previewVisible = () => {
    const list = byId('knowledge-proposal-list');
    return (
      selected('review') &&
      list?.children.length === 2 &&
      !available()?.querySelector(
        'form, textarea, input, a, button:not([role="tab"])',
      ) &&
      [
        [
          'Clarify cache lifetime',
          'Explain when queued jobs refresh a cache entry.',
          'update: guides/queue.md',
        ],
        [
          'Rename the retry guide',
          'Use a plural filename for the retry examples.',
          'move: guides/retry.md → guides/retries.md',
        ],
      ].every(([title, summary, operation], index) => {
        const item = list.children[index];
        return (
          item.querySelector('h3')?.textContent === title &&
          item.querySelector('p')?.textContent === summary &&
          item.querySelector('li')?.textContent === operation &&
          item.textContent === title + summary + operation
        );
      })
    );
  };
  const visitActivity = [
    () => selected('content') && click(tab('history')),
    () => historyVisible() && click(tab('review')),
    () => previewVisible() && click(tab('content')),
    () =>
      seeded() &&
      !byId('knowledge-history-list') &&
      !byId('knowledge-proposal-list'),
  ];
  const reader = () =>
    byId('knowledge-page')?.textContent.includes(queue[0]) &&
    byId('knowledge-page').textContent.includes(queue[1]);
  const searchOff = () =>
    seeded() &&
    byId('knowledge-search-disabled') &&
    !byId('knowledge-search-input') &&
    !byId('knowledge-search-results') &&
    !byId('knowledge-search-empty') &&
    !byId('knowledge-search-error');
  const wikiOff = () =>
    byId('workspace-knowledge-unavailable')?.textContent.includes(
      'Knowledge is disabled',
    ) &&
    !available() &&
    !tab('history') &&
    !tab('review') &&
    !byId('knowledge-history-list') &&
    !byId('knowledge-proposal-list') &&
    !byId('knowledge-page') &&
    !byId('knowledge-search-input') &&
    !byId('knowledge-search-results');
  const open = [
    () => click(byId('open-settings')),
    () =>
      click(
        [
          ...(byId('settings-nav-scroll')?.querySelectorAll('button') ?? []),
        ].find((button) => button.textContent.trim() === 'Projects'),
      ),
    () => click(byId('repo-project-dev-project')),
    () => click(byId('repo-settings-tab-knowledge')),
    () => byId('repo-knowledge-layer')?.value === 'project-shared',
  ];
  const close = () => click(byId('settings-close'));
  const choose = (select, value) => {
    if (!(select instanceof HTMLSelectElement) || select.disabled) return false;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const shared = 'project-shared';
  const local = 'project-local';
  const useLocal = () => choose(byId('repo-knowledge-layer'), local);
  const wiki = 'knowledge.enabled';
  const enabled = 'knowledge.search.enabled';
  const provider = 'knowledge.search.provider';
  const limit = 'knowledge.search.max_results';
  const input = (key) => byId(`setting-input-${key}`);
  const saved = (key, value, layer) =>
    byId(`setting-row-${key}`)?.querySelector(
      '[data-testid="provenance-badge"]',
    )?.dataset.layer === layer &&
    (typeof value === 'boolean'
      ? input(key)?.getAttribute('aria-checked') === String(value)
      : input(key)?.value === String(value));
  const toggle = (key) => {
    const control = input(key);
    if (control?.getAttribute('role') !== 'switch') return false;
    control.click();
    return true;
  };
  const defaults = () =>
    saved(wiki, true, shared) &&
    saved(enabled, true, 'default') &&
    saved(provider, 'basic', 'default') &&
    saved(limit, 12, 'default');
  const initial = [
    ...browse,
    seeded,
    ...visitActivity,
    () => seeded() && search('queue cache'),
    () => ranked(queue, cache, retry) && click(buttons()[0]),
    () => reader() && click(byId('knowledge-all-pages')),
    () => search('no_such_match'),
    () =>
      byId('knowledge-search-empty') &&
      !byId('knowledge-search-error') &&
      search('cache') &&
      search('retry'),
    () => ranked(retry) && search('queue cache'),
    () => ranked(queue, cache, retry),
    // The original query must refresh through the event while the panel stays mounted.
    ...open,
    () => defaults() && edit(input(limit), '1'),
    () => saved(limit, 1, shared) && ranked(queue) && useLocal(),
    () =>
      byId('repo-knowledge-layer')?.value === local && edit(input(limit), '2'),
    () => saved(limit, 2, local) && ranked(queue, cache) && close(),
    ...open,
    () => saved(limit, 2, local) && toggle(enabled),
    () => saved(enabled, false, shared) && searchOff() && close(),
    searchOff,
    ...visitActivity,
    searchOff,
  ];
  const none = [
    ...open,
    useLocal,
    () =>
      byId('repo-knowledge-layer')?.value === local &&
      choose(input(provider), 'none'),
    () => saved(provider, 'none', local) && searchOff() && close(),
    ...open,
    () => saved(enabled, false, shared) && toggle(enabled),
    () => saved(enabled, true, shared) && searchOff() && close(),
    ...visitActivity,
    () =>
      searchOff() &&
      (folder().getAttribute('aria-expanded') === 'true' || click(folder())),
    () => click(available()?.querySelector('button[title="guides/queue.md"]')),
    reader,
  ];
  const disable = [
    ...open,
    () => reader() && toggle(wiki),
    () => saved(wiki, false, shared) && wikiOff() && close(),
    wikiOff,
  ];
  const persisted = [
    ...browse,
    wikiOff,
    ...open,
    () =>
      saved(wiki, false, shared) &&
      saved(limit, 2, local) &&
      saved(enabled, true, shared) &&
      saved(provider, 'none', local),
  ];
  const restart = [
    ...persisted,
    () => toggle(wiki),
    () => saved(wiki, true, shared) && searchOff() && useLocal(),
    () =>
      byId('repo-knowledge-layer')?.value === local &&
      choose(input(provider), 'basic'),
    () => saved(provider, 'basic', local) && close(),
    seeded,
    ...visitActivity,
    () => seeded() && search('queue cache'),
    () => ranked(queue, cache),
    ...open,
    () => edit(input(limit), '12'),
    () => saved(limit, 2, local) && useLocal(),
    () =>
      byId('repo-knowledge-layer')?.value === local && edit(input(limit), '12'),
    () => saved(limit, 12, local) && ranked(queue, cache, retry) && close(),
    () => ranked(queue, cache, retry),
  ];
  const missing = [
    ...browse,
    seeded,
    ...open,
    () => defaults() && toggle(enabled),
    () => saved(enabled, false, shared) && searchOff() && close(),
    searchOff,
    ...visitActivity,
    searchOff,
  ];
  const reject = [
    ...open,
    () => saved(enabled, false, shared) && toggle(enabled),
    () => saved(enabled, true, shared) && close(),
    () => search('queue cache'),
    () =>
      byId('knowledge-search-error') &&
      !byId('knowledge-search-empty') &&
      !buttons().length,
    ...visitActivity,
  ];
  const steps = {
    initial,
    none,
    disable,
    reload: [...persisted, close, wikiOff],
    restart,
    missing,
    reject,
  }[phase];
  const state = (window.__harnessKnowledgeSmoke ??= { phase, step: 0 });
  // Only these transitions use the same document. Reload and restart must start fresh.
  if (state.phase !== phase) {
    if (
      !state.done ||
      { none: 'initial', disable: 'none', reject: 'missing' }[phase] !==
        state.phase
    )
      return 0;
    Object.assign(state, { phase, step: 0, done: false });
  }
  if (state.step < steps.length && steps[state.step]()) state.step++;
  state.done = state.step === steps.length;
  return state.done ? 255 : state.step;
}
