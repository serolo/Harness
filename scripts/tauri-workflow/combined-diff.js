// Inserted inside _workflowComparison in the throwaway debug app. Reuse
// its visibility, polling and one-shot action helpers. Return codes only.
function _combinedDiff(
  step,
  {
    seen,
    selected,
    byId,
    click,
    pressed,
    enabled,
    button,
    query,
    text,
    rendered,
  },
  diagnose = false,
) {
  // Predicate numbers are only for the native poller's deadline report.
  // They are pending observations and can never satisfy an action.
  const pending = (code) => (diagnose ? code : 0);
  const [, action, phase] = step.split(':');
  if (action === 'reloaded') return seen('initial') ? pending(120) : 1;
  if (!selected()) return pending(121);
  const tab = byId('workspace-review-combined');
  const pane = byId('combined-review');
  const expand = byId('workspace-review-expand');
  if (action === 'open') {
    if (!byId('diff-panel')) click('combined-tool', byId('right-tool-files'));
    else if (tab?.getAttribute('aria-selected') !== 'true')
      click('combined-tab', tab);
    else if (!pressed(expand)) click('combined-expand', expand);
    else
      return pane && enabled(byId('combined-refresh', pane)) ? 1 : pending(122);
    return pending(123);
  }
  if (action === 'restore') {
    if (pressed(expand)) click('combined-shrink', expand);
    else if (pane)
      click('combined-files', button(byId('diff-panel'), 'All files'));
    else return byId('diff-panel') ? 1 : pending(124);
    return pending(125);
  }
  if (
    !pane ||
    tab?.getAttribute('aria-selected') !== 'true' ||
    !pressed(expand)
  )
    return pending(126);
  if (
    pane.querySelector(
      '[data-testid="diff-view-add-comment"],[data-testid="diff-view-show-anyway"],[data-testid="comment-popover"],[data-testid^="git-stage"],[data-testid^="git-unstage"],[data-testid^="git-discard"],select,textarea:not(.monaco-editor textarea)',
    )
  )
    return 251;
  // A refusal can replace the clicked row before the next poll. Accept only
  // the recorded action here. The next probe still requires the exact result.
  const choice = ['choose', 'repeat', 'again', 'second'].includes(action);
  if (choice && seen('combined-' + action)) return 1;
  const editor = query('.monaco-diff-editor', pane);
  const tree = byId('diff-file-tree', pane);
  const alert = query('[role=alert]', pane);
  if (action === 'refresh' || action === 'retry') {
    const key = 'combined-' + action;
    return click(key, byId('combined-refresh', pane)) ? 1 : pending(127);
  }
  if (
    action === 'failed-list' ||
    action === 'failed-preview' ||
    action === 'interrupted' ||
    action === 'unsafe'
  ) {
    if (!alert) return pending(128);
    if (editor || tree || byId('combined-rename', pane)) return 252;
    if (action === 'interrupted')
      return text(alert) ===
        'Workspace changed. Refresh to load the comparison again.' &&
        alert === byId('combined-interrupted-error', pane)
        ? 1
        : 253;
    const error = action === 'failed-list' ? 'list' : 'preview';
    const interrupted =
      action !== 'unsafe' && byId('combined-interrupted-error', pane);
    return text(alert) &&
      (interrupted || byId('combined-' + error + '-error', pane))
      ? 1
      : 253;
  }
  if (alert) return 254;
  if (action === 'empty') {
    return text(byId('combined-empty', pane)) === 'No net changes from HEAD.' &&
      !tree &&
      !editor
      ? 1
      : pending(129);
  }
  // Independent expectations from the registered Electron reference. Each
  // record is a destination, kind, counts and the two painted text columns.
  const initial =
    'alpha\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nlast';
  const header = '# Disposable Tauri development workspace';
  const modified = initial.replace('alpha', 'staged');
  const edit = (s) => s.replace('last', 'unstaged');
  const alpha = (newSide, n = 1) => [
    'alpha.txt',
    'modified',
    n,
    n,
    initial,
    newSide,
  ];
  const fixtures = {
    staged: [alpha(modified)],
    unstaged: [alpha(edit(initial))],
    partial: [alpha(edit(modified), 2)],
    overlap: [alpha(initial.replace('alpha', 'overlap'))],
    disjoint: [
      alpha(modified),
      ['bravo.txt', 'modified', 1, 1, 'bravo', 'changed'],
    ],
    deleted: [['alpha.txt', 'deleted', 0, 10, initial, '']],
    renamed: [['renamed.txt', 'renamed', 0, 0, initial, initial]],
    'renamed-edit': [['renamed.txt', 'renamed', 1, 1, initial, edit(initial)]],
    added: [['new.txt', 'added', 2, 0, '', 'new\ntext']],
    untracked: [['new.txt', 'added', 2, 0, '', 'new\ntext']],
    empty: [['new.txt', 'added', 0, 0, '', '']],
    binary: [['binary.bin', 'added', 0, 0]],
    invalid: [['binary.bin', 'added', 1, 0]],
  };
  const expected = fixtures[phase === 'list-crash' ? 'partial' : phase] ?? [
    [
      'README.md',
      'modified',
      2,
      0,
      header,
      header + '\n\nTracked comparison edit.',
    ],
  ];
  const rows = [...(tree?.querySelectorAll('button') ?? [])];
  if (!rows.length) return pending(130);
  if (
    rows.length !== expected.length ||
    !expected.every(([path, kind, added, removed], i) => {
      const row = rows[i];
      const stats = (added ? '+' + added : '') + (removed ? '-' + removed : '');
      return (
        row === byId('diff-file-' + path, tree) &&
        enabled(row) &&
        row.title === path &&
        text(row.children[0]) === path &&
        text(row.children[1]).replace(/\s/g, '') === stats &&
        row.children[2]?.getAttribute('aria-label') === kind
      );
    })
  )
    return 253;
  if (action === 'list') {
    return !editor &&
      rows.every((el) => !pressed(el)) &&
      byId('diff-view-empty', pane) &&
      !byId('combined-rename', pane)
      ? 1
      : pending(131);
  }
  if (choice) {
    return click('combined-' + action, rows[action === 'second' ? 1 : 0])
      ? 1
      : pending(132);
  }
  const second = action === 'paint-second';
  const [, kind, , , before, after] = expected[second ? 1 : 0];
  if (
    !editor ||
    !pressed(rows[second ? 1 : 0]) ||
    rows.filter(pressed).length !== 1
  )
    return pending(133);
  const rename = text(byId('combined-rename', pane));
  if (rename !== (kind === 'renamed' ? 'Renamed from alpha.txt' : ''))
    return 253;
  const toggle = byId('diff-view-toggle-layout', pane);
  const side = (name) => editor.querySelector('.editor.' + name);
  const left = side('original')?.getBoundingClientRect();
  const right = side('modified')?.getBoundingClientRect();
  if (!left || !right || right.width <= 50 || right.height <= 0)
    return pending(134);
  // Monaco hides its painted content from accessibility APIs. Unfold one
  // real, visible overlay at a time. Its click reveals both columns and may
  // rebuild the other controls, so observe a fresh frame before continuing.
  const painted = (el) =>
    rendered(el) && getComputedStyle(el).visibility === 'visible';
  const reveal = [
    ...editor.querySelectorAll(
      '.diff-hidden-lines-widget .diff-hidden-lines .center a[role="button"][title="Show Unchanged Region"]',
    ),
  ].find(
    (el) =>
      painted(el) &&
      enabled(el) &&
      getComputedStyle(el).pointerEvents !== 'none',
  );
  if (reveal) {
    reveal.click();
    return pending(135);
  }
  // Monaco appends virtualized rows in repaint order. Deleted lines are
  // separate view zones inside the modified column in Unified. Use screen
  // geometry for both layouts, preserving every interior line break.
  const glyphs = (name, selector = '.view-lines .view-line') =>
    [...side(name).querySelectorAll(selector)]
      .filter(painted)
      .sort(
        (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
      )
      .map(text)
      .join('\n')
      .trimEnd();
  const splitMode = editor.classList.contains('side-by-side');
  if (action === 'unified') {
    if (text(toggle) === 'Unified') click('combined-unified', toggle);
    if (text(toggle) !== 'Side-by-side' || splitMode) return pending(136);
    // With compactMode disabled, Monaco retains exactly the original
    // line-number gutter. Its right edge is the decorations offset. The
    // modified editor must begin there without overlap or a spare column.
    const number = [...side('original').querySelectorAll('.line-numbers')]
      .find((el) => painted(el) && /^\d+$/.test(text(el)))
      ?.getBoundingClientRect();
    if (
      !number ||
      number.width <= 0 ||
      left.height <= 0 ||
      left.width < 5 ||
      left.width > 50
    )
      return pending(142);
    if (
      Math.abs(left.width - Math.max(5, number.right - left.left)) > 1 ||
      Math.abs(right.left - left.right) > 1
    )
      return pending(143);
    if (
      glyphs('modified', '.view-zones .view-lines.line-delete .view-line') !==
      'alpha\nlast'
    )
      return pending(144);
    return glyphs('modified') ===
      'alpha\nstaged\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nlast\nunstaged'
      ? 1
      : pending(137);
  }
  if (action === 'split' && text(toggle) === 'Side-by-side') {
    click('combined-split', toggle);
    return pending(138);
  }
  if (!['paint', 'paint-second', 'split'].includes(action)) return 255;
  if (
    !splitMode ||
    left.width <= 50 ||
    left.height <= 0 ||
    right.left < left.right - 1 ||
    text(toggle) !== 'Unified' ||
    !editor.querySelector('.view-lines .view-line')
  )
    return pending(139);
  if (glyphs('original') !== before) return pending(140);
  return glyphs('modified') === after ? 1 : pending(141);
}
