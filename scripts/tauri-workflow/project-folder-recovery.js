// Injected only into the private verification copy. Yield to Rust just after
// the real confirmation button is pressed so it can observe the killed writer.
function _folderRecovery(step, seen) {
  const action = step.slice(6);
  const key = {
    'folder-create': 'folder-submit',
    'folder-archive': 'archive-confirmed',
    'folder-restore': 'restore-confirmed',
  }[action.split(':')[0]];
  if (!key) return 255;
  return seen(key) ? 1 : action;
}

// Called after the regular driver's visibility and location checks are in scope.
function _folderNegative(
  step,
  {
    seen,
    mark,
    byId,
    click,
    text,
    button,
    enabled,
    dialog,
    project,
    projectForm,
  },
) {
  if (step === 'folder-chat') {
    if (!byId('chat-fixture-empty')) return 0;
    // Enter the standard chat driver's post-Settings startup state.
    mark('reload');
    return 1;
  }
  if (step === 'folder-close') {
    if (seen('close-refused')) return !dialog ? 1 : 0;
    if (dialog) click('close-refused', button(dialog, 'Cancel'));
    return 0;
  }
  if (step === 'folder-dirty') return seen('dirty-warning') ? 1 : 253;
  if (step.startsWith('folder-hide-')) {
    const projectButton = dialog?.querySelector(
      '[data-testid="location-project"]',
    );
    const treeButton = dialog?.querySelector(
      '[data-testid="location-worktree"]',
    );
    const group = projectButton?.closest('fieldset');
    if (!group || !treeButton || !group.contains(treeButton)) return 253;
    // Undo only our own previous fault. Reassert both controls are visible
    // before challenging the unmodified location reader with the next one.
    if (step === 'folder-hide-worktree')
      projectButton.style.removeProperty('opacity');
    if (step === 'folder-hide-both') treeButton.style.removeProperty('opacity');
    if (
      byId('location-project', dialog) !== projectButton ||
      byId('location-worktree', dialog) !== treeButton ||
      !enabled(treeButton) ||
      !enabled(projectButton)
    )
      return 253;
    const target =
      step === 'folder-hide-project'
        ? projectButton
        : step === 'folder-hide-worktree'
          ? treeButton
          : group;
    target.style.opacity = '0';
    if (getComputedStyle(target).opacity !== '0') return 253;
    return 1;
  }
  if (step === 'folder-cancel') {
    if (seen('stream-cancel')) return !dialog ? 1 : 0;
    const submit = byId('create-workspace-submit', dialog);
    if (projectForm() && submit?.disabled)
      click('stream-cancel', button(dialog, 'Cancel'));
    return 0;
  }
  if (step !== 'folder-duplicate') return 255;
  if (!seen('second-open') && !byId('project-new-workspace', project)) {
    // The chat composer, unlike the just-closed creation dialog, may still
    // own keyboard focus. Reveal the sidebar action before attempting it.
    project?.querySelector('button[aria-expanded]')?.focus();
    return 0;
  }
  if (seen('second-submit')) {
    const result = byId('workspace-creation-status', dialog);
    return result?.classList.contains('text-danger') &&
      text(result) &&
      enabled(byId('create-workspace-submit', dialog))
      ? 1
      : 0;
  }
  if (
    !click('second-open', byId('project-new-workspace', project)) ||
    !click('second-select', byId('location-project', dialog)) ||
    !projectForm()
  )
    return 0;
  const input = byId('workspace-name-input', dialog);
  if (!enabled(input) || !input.value) return 0;
  // A distinct valid name isolates checkout occupancy from name conflicts.
  if (!seen('second-name')) {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    ).set.call(input, 'Another sample');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    mark('second-name');
    return 0;
  }
  if (input.value === 'Another sample')
    click('second-submit', byId('create-workspace-submit', dialog));
  return 0;
}
