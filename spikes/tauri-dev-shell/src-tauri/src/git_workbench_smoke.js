// Packaged smoke only. Return a bounded step number, never a DOM snapshot.
function _workbenchSmoke(phase) {
  if (
    phase === 'reload' &&
    window.__workbenchProof &&
    window.__workbenchProof.phase !== phase
  )
    return 0;
  if (!window.__workbenchProof) {
    window.__workbenchProof = {};
    // Only fixed categories and the action index can leave this WebView.
    const fail = (event) => {
      const message = event.message || event.reason?.message || '';
      const category =
        event.type === 'securitypolicyviolation'
          ? 100
          : String(message).includes('disposed before')
            ? 130
            : event.type === 'unhandledrejection'
              ? 60
              : 30;
      window.__workbenchProof.failed ??=
        category + window.__workbenchProof.index;
    };
    window.addEventListener('securitypolicyviolation', fail);
    window.addEventListener('unhandledrejection', fail);
    window.addEventListener('error', fail);
  }
  const proof = window.__workbenchProof;
  if (proof.failed) return proof.failed;
  if (proof.phase !== phase) {
    proof.phase = phase;
    proof.index = 0;
  }
  // Occluded WKWebViews can lay out two columns without painting any
  // lines. Never click through a hidden state or count it as success.
  if (document.hidden) return 250;
  const query = (q) => document.querySelector(q);
  const el = (id) => query('[data-testid="' + id + '"]');
  const row = (area, path) => el('git-file-' + area + '-' + path);
  const selected = (area, path) =>
    row(area, path)?.getAttribute('aria-pressed') === 'true';
  const staged = () => row('staged', 'partial.txt');
  const unstaged = () => row('unstaged', 'partial.txt');
  const editor = query('.monaco-diff-editor');
  const side = (name) =>
    Array.from(
      editor?.querySelectorAll('.editor.' + name + ' .view-lines') ?? [],
      (block) => block.textContent ?? '',
    )
      .join('\n')
      .replace(/\u00a0/g, ' ');
  const split = () => {
    const left = editor
      ?.querySelector('.editor.original')
      ?.getBoundingClientRect();
    const right = editor
      ?.querySelector('.editor.modified')
      ?.getBoundingClientRect();
    return !!(
      left &&
      right &&
      left.width > 50 &&
      right.width > 50 &&
      right.left >= left.right - 1
    );
  };
  const preview = (left, right) =>
    split() &&
    side('original').includes(left) &&
    side('modified').includes(right);
  const click = (button) => {
    if (!button || button.disabled) return false;
    button.click();
    return true;
  };
  if (
    el('diff-view-add-comment') ||
    el('diff-view-show-anyway') ||
    el('comment-popover') ||
    el('git-commit-description') ||
    query('[aria-label^="Stage "], [aria-label^="Unstage "]') ||
    Array.from(document.querySelectorAll('button')).some((button) =>
      /^(?:Stage all|Unstage all|Commit|Pull|Push|Stash)$/.test(
        button.textContent.trim(),
      ),
    )
  )
    return 251;
  const indexOnly = () =>
    selected('staged', 'partial.txt') &&
    preview('One', 'Staged') &&
    side('modified').includes('Two') &&
    !side('modified').includes('Unstaged');
  const workingOnly = () =>
    selected('unstaged', 'partial.txt') &&
    preview('Two', 'Unstaged') &&
    side('original').includes('Staged') &&
    !side('original').includes('One');
  // Monaco's compact mode can display a pure deletion inline.
  const deletionVisible = () =>
    selected('unstaged', 'obsolete.txt') &&
    (side('original') + side('modified')).includes('Obsolete');
  const actions = [];
  if (phase === 'initial' || phase === 'reload') {
    actions.push(
      () =>
        el('fixture-git-workbench') ||
        click(
          Array.from(
            document.querySelectorAll('[data-testid="workspace-item"] button'),
          ).find((button) => button.textContent.includes('Development')),
        ),
      () => {
        const text = el('workbench-metadata')?.textContent || '';
        return (
          text.includes('feature/tauri-dev-shell') &&
          text.includes('main') &&
          text.includes('3 ahead') &&
          text.includes('1 behind') &&
          [staged(), unstaged()].every(
            (button) =>
              button?.textContent.includes('+1') &&
              button.textContent.includes('-1'),
          ) &&
          !row('unstaged', 'staged.txt') &&
          !row('staged', 'notes.txt') &&
          // Wait for the automatic selection to paint before changing files.
          // The workflow exercises overlapping selections separately.
          deletionVisible() &&
          click(staged())
        );
      },
      indexOnly,
    );
  } else if (phase === 'workflow') {
    actions.push(
      () => click(el('diff-view-toggle-layout')),
      () =>
        editor &&
        el('diff-view-toggle-layout')?.textContent.includes('Side-by-side') &&
        editor.querySelector('.editor.original')?.getBoundingClientRect()
          .width === 0 &&
        side('modified').includes('One') &&
        side('modified').includes('Staged') &&
        !side('modified').includes('Unstaged') &&
        click(el('diff-view-toggle-layout')),
      () => indexOnly() && click(unstaged()),
      // Queue a same-destination A/B/A series before the earlier reads return.
      () =>
        workingOnly() &&
        click(staged()) &&
        click(unstaged()) &&
        click(staged()),
      () => indexOnly() && click(el('workbench-refresh')),
      () => indexOnly() && click(row('staged', 'new.txt')),
      () =>
        preview('Original line', 'Renamed line') &&
        click(row('unstaged', 'obsolete.txt')),
      () => deletionVisible() && click(row('unstaged', 'notes.txt')),
      () =>
        side('modified').includes('Untracked note') &&
        click(row('unstaged', 'empty.txt')),
      () =>
        editor &&
        selected('unstaged', 'empty.txt') &&
        !side('modified').trim() &&
        !side('original').trim() &&
        click(row('staged', 'binary.dat')),
      () =>
        !editor &&
        el('workbench-preview-error') &&
        selected('staged', 'binary.dat') &&
        click(row('staged', 'large.txt')),
      () =>
        !editor &&
        el('workbench-preview-error') &&
        selected('staged', 'large.txt') &&
        click(row('staged', '東京.txt')),
      () =>
        side('modified').includes('Unicode path') &&
        click(row('unstaged', 'pause.txt')),
    );
  } else if (phase === 'crash' || phase === 'close') {
    actions.push(() => click(row('unstaged', 'pause.txt')));
  } else if (phase === 'restart') {
    actions.push(
      () => !editor && el('workbench-error') && click(el('workbench-refresh')),
      () =>
        selected('unstaged', 'pause.txt') &&
        preview('Start', 'Finish') &&
        click(unstaged()),
      workingOnly,
    );
  } else return 249;
  if (actions[proof.index]?.()) proof.index++;
  // A timeout must identify which predicate is still false without
  // exporting DOM text, dimensions or dynamic errors.
  if (
    (phase === 'initial' || phase === 'reload') &&
    proof.index > 0 &&
    proof.index < actions.length
  ) {
    const base = proof.index === 1 ? 160 : 170;
    if (el('workbench-error')) return base;
    if (el('workbench-preview-error')) return base + 1;
    if (proof.index === 2 && !selected('staged', 'partial.txt'))
      return base + 2;
    if (!editor) return base + 3;
    if (proof.index === 1) return deletionVisible() ? 166 : 165;
    if (!split()) return base + 4;
    if (!side('original').includes('One')) return base + 5;
    if (!side('modified').includes('Staged')) return base + 6;
    if (!side('modified').includes('Two')) return base + 7;
    if (side('modified').includes('Unstaged')) return base + 8;
  }
  return proof.index === actions.length ? 255 : proof.index;
}
