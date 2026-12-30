// Packaged smoke only. Return a bounded step number, never a DOM snapshot.
function _diffSmoke(phase) {
  if (
    phase === 'reload' &&
    window.__diffProof &&
    window.__diffProof.phase !== phase
  )
    return 0;
  if (!window.__diffProof) {
    window.__diffProof = {};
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
      window.__diffProof.failed ??= category + window.__diffProof.index;
    };
    window.addEventListener('securitypolicyviolation', fail);
    window.addEventListener('unhandledrejection', fail);
    window.addEventListener('error', fail);
  }
  const proof = window.__diffProof;
  if (proof.failed) return proof.failed;
  if (proof.phase !== phase) {
    proof.phase = phase;
    proof.index = 0;
  }
  // WebKit can defer Monaco layout while occluded. Keep the current action
  // pending until visible, without masking errors recorded above.
  if (document.hidden) return 250;
  const query = (q) => document.querySelector(q);
  const el = (id) => query('[data-testid="' + id + '"]');
  const row = (path) => el('diff-file-' + path);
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
  const target = query('select[aria-label="Review target"]');
  const scope = query('select[aria-label="Review commit"]');
  const commits = Array.from(scope?.options || []).filter((o) =>
    /^[a-f0-9]{40}$/.test(o.value),
  );
  const select = (control, value) => {
    if (
      !control ||
      control.disabled ||
      value === undefined ||
      !Array.from(control.options).some((o) => o.value === value)
    )
      return false;
    Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      'value',
    ).set.call(control, value);
    control.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  if (
    el('diff-view-add-comment') ||
    el('diff-view-show-anyway') ||
    el('comment-popover')
  )
    return 251;
  const actions = [];
  const story = (left, right) =>
    actions.push(
      () => click(row('story.txt')),
      () => preview(left, right),
    );
  if (phase === 'initial' || phase === 'reload') {
    actions.push(
      () =>
        el('fixture-diff') ||
        click(
          Array.from(
            document.querySelectorAll('[data-testid="workspace-item"] button'),
          ).find((b) => b.textContent.includes('Development')),
        ),
      () =>
        target?.value === 'main' &&
        scope?.value === '' &&
        commits.length === 3 &&
        row('committed file.txt'),
    );
    story('Before', 'After');
  } else if (phase === 'workflow') {
    actions.push(
      () => click(el('diff-view-toggle-layout')),
      () =>
        editor &&
        el('diff-view-toggle-layout')?.textContent.includes('Side-by-side') &&
        editor.querySelector('.editor.original')?.getBoundingClientRect()
          .width === 0 &&
        side('modified').includes('Before') &&
        side('modified').includes('After') &&
        click(el('diff-view-toggle-layout')),
      () => preview('Before', 'After') && click(row('new.txt')),
      () => preview('Original line', 'Renamed line') && click(row('notes.txt')),
      () =>
        side('modified').includes('Untracked note') && click(row('東京.txt')),
      () =>
        side('modified').includes('Unicode path') && click(row('binary.dat')),
      () => !editor && el('diff-preview-error') && click(row('large.txt')),
      () =>
        !editor &&
        el('diff-preview-error') &&
        row('large.txt')?.getAttribute('aria-pressed') === 'true' &&
        click(el('diff-uncommitted')),
      () =>
        scope?.value === 'uncommitted' &&
        !row('committed file.txt') &&
        row('partial.txt'),
    );
    story('Second', 'After');
    actions.push(
      () => select(scope, commits[2]?.value),
      () => row('committed file.txt') && !row('partial.txt'),
    );
    story('Before', 'First');
    actions.push(
      () => select(scope, commits[1]?.value),
      () => row('story.txt') && !row('committed file.txt'),
    );
    story('First', 'Second');
    actions.push(
      () => select(scope, commits[0]?.value),
      () =>
        !editor &&
        !row('story.txt') &&
        el('fixture-diff')?.textContent.includes('No changed files.'),
      () => select(target, 'milestone'),
      () =>
        target?.value === 'milestone' &&
        scope?.value === '' &&
        commits.length === 2 &&
        row('story.txt') &&
        !row('committed file.txt'),
    );
    story('First', 'After');
    actions.push(() => click(row('pause.txt')));
  } else if (phase === 'crash' || phase === 'close') {
    actions.push(() => click(row('pause.txt')));
  } else if (phase === 'restart') {
    actions.push(
      () => !editor && el('diff-preview-error') && click(el('diff-refresh')),
      () =>
        !el('diff-preview-error') &&
        scope?.value === '' &&
        row('committed file.txt'),
    );
    story('Before', 'After');
  } else return 249;
  if (actions[proof.index]?.()) proof.index++;
  if ((phase === 'initial' || phase === 'reload') && proof.index === 3) {
    if (el('diff-preview-error')) return 231;
    if (!editor)
      return el('diff-view-loading') ? 232 : el('diff-view') ? 233 : 234;
    if (!split())
      return (
        180 +
        Math.min(49, Math.floor(editor.getBoundingClientRect().width / 40))
      );
    if (!side('original')) return 236;
    if (!side('modified')) return 237;
    return 238;
  }
  if (phase === 'workflow' && proof.index === 1) {
    if (!el('diff-view-toggle-layout')?.textContent.includes('Side-by-side'))
      return 240;
    if (!editor) return 241;
    if (!side('modified').includes('After')) return 242;
    return 243;
  }
  return proof.index === actions.length ? 255 : proof.index;
}
