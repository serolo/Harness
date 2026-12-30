// Packaged smoke only. Return a bounded step number, never a DOM snapshot.
function _gitStagingSmoke(phase) {
  if (
    (phase === 'reload' || phase.startsWith('replaced-')) &&
    window.__stagingProof &&
    window.__stagingProof.phase !== phase
  )
    return 0;
  if (!window.__stagingProof) {
    window.__stagingProof = {};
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
      window.__stagingProof.failed ??= category + window.__stagingProof.index;
    };
    window.addEventListener('securitypolicyviolation', fail);
    window.addEventListener('unhandledrejection', fail);
    window.addEventListener('error', fail);
  }
  const proof = window.__stagingProof;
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
    Array.from(document.querySelectorAll('button')).some((button) =>
      /^(?:Commit|Pull|Push|Stash)$/.test(button.textContent.trim()),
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
  const shell = el('fixture-git-staging');
  const revision = shell?.getAttribute('data-list');
  const move = (button) => {
    if (!revision || !button || button.disabled) return false;
    proof.previous = revision;
    return click(button);
  };
  const changed = () => !!revision && revision !== proof.previous;
  const single = (label) => move(query('button[aria-label="' + label + '"]'));
  const all = (label) =>
    move(
      Array.from(document.querySelectorAll('button')).find(
        (b) => b.textContent.trim() === label,
      ),
    );
  const check = (path) => el('check-unstaged-' + path);
  const open = () =>
    shell ||
    click(
      Array.from(
        document.querySelectorAll('[data-testid="workspace-item"] button'),
      ).find((b) => b.textContent.includes('Development')),
    );
  const full = (area) =>
    selected(area, 'partial.txt') &&
    preview('One', 'Unstaged') &&
    side('original').includes('Two') &&
    side('modified').includes('Staged');
  const reset = () =>
    !!revision &&
    !staged() &&
    !row('staged', 'new.txt') &&
    !query('[data-testid^="git-file-staged-"]') &&
    unstaged() &&
    row('unstaged', 'obsolete.txt') &&
    row('unstaged', 'notes.txt') &&
    row('unstaged', 'new.txt');
  const actions = [];
  if (phase === 'initial') {
    actions.push(
      open,
      () => {
        const text = el('workbench-metadata')?.textContent || '';
        return (
          revision &&
          text.includes('feature/tauri-dev-shell') &&
          text.includes('3 ahead') &&
          text.includes('1 behind') &&
          [staged(), unstaged()].every(
            (b) =>
              b?.textContent.includes('+1') && b.textContent.includes('-1'),
          ) &&
          (side('original') + side('modified')).includes('Obsolete') &&
          click(staged())
        );
      },
      indexOnly,
    );
  } else if (phase === 'workflow') {
    actions.push(
      () => indexOnly() && click(el('diff-view-toggle-layout')),
      () =>
        editor &&
        el('diff-view-toggle-layout')?.textContent.includes('Side-by-side') &&
        editor.querySelector('.editor.original')?.getBoundingClientRect()
          .width === 0 &&
        side('modified').includes('One') &&
        side('modified').includes('Staged') &&
        !side('modified').includes('Unstaged') &&
        click(el('diff-view-toggle-layout')),
      () => indexOnly() && click(row('staged', 'binary.dat')),
      () =>
        el('workbench-preview-error') &&
        !editor &&
        click(row('staged', 'large.txt')),
      () =>
        el('workbench-preview-error') &&
        !editor &&
        selected('staged', 'large.txt') &&
        click(row('staged', '東京.txt')),
      () => side('modified').includes('Unicode path') && click(unstaged()),
      () => workingOnly() && single('Stage partial.txt'),
      () => changed() && !unstaged() && click(staged()),
      () => full('staged') && single('Unstage partial.txt'),
      () => changed() && !staged() && click(unstaged()),
      () => full('unstaged') && click(check('obsolete.txt')),
      () => check('obsolete.txt')?.checked && click(check('notes.txt')),
      () => check('notes.txt')?.checked && move(el('move-selected-unstaged')),
      () =>
        changed() &&
        row('staged', 'obsolete.txt') &&
        row('staged', 'notes.txt') &&
        !row('unstaged', 'notes.txt') &&
        !row('unstaged', 'obsolete.txt') &&
        unstaged() &&
        single('Unstage new.txt'),
      () =>
        changed() &&
        row('staged', 'old.txt') &&
        row('unstaged', 'new.txt') &&
        !row('staged', 'new.txt') &&
        all('Stage all'),
      () =>
        changed() &&
        !query('[data-testid^="git-file-unstaged-"]') &&
        staged() &&
        row('staged', 'new.txt') &&
        all('Unstage all'),
      () => changed() && reset() && move(el('workbench-refresh')),
      () => changed() && reset() && click(unstaged()),
      () => full('unstaged'),
    );
  } else if (phase === 'reload') {
    actions.push(
      open,
      () => reset() && click(unstaged()),
      () => full('unstaged'),
    );
  } else if (phase === 'replace-before' || phase === 'replace-after') {
    actions.push(() => indexOnly() && single('Stage partial.txt'));
  } else if (phase === 'replaced-old' || phase === 'replaced-new') {
    actions.push(
      open,
      () =>
        revision &&
        (phase === 'replaced-new' ? !unstaged() : !!unstaged()) &&
        click(staged()),
      () => (phase === 'replaced-new' ? full('staged') : indexOnly()),
    );
  } else if (['before', 'prepared', 'after'].includes(phase)) {
    actions.push(
      () => indexOnly() && single('Stage partial.txt'),
      () =>
        el('workbench-error') &&
        !editor &&
        !staged() &&
        click(el('workbench-refresh')),
      () =>
        changed() &&
        (phase === 'after' ? !unstaged() : !!unstaged()) &&
        click(staged()),
      () => (phase === 'after' ? full('staged') : indexOnly()),
    );
  } else return 249;
  if (actions[proof.index]?.()) proof.index++;
  return proof.index === actions.length ? 255 : proof.index;
}
