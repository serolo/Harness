// Inserted in the private WebView observer only. Crash steps yield immediately
// after the click so Rust can observe the writer before requesting a new list.
function _registrationRecovery(
  step,
  { byId, query, text, visible, button, seen, mark, enabled, click },
) {
  const [action, id] = step.split(':');
  const rows = [
    ...document.querySelectorAll('[data-testid="project-group"]'),
  ].filter((row) => visible(row) && row.dataset.projectId !== 'dev-project');
  const row = rows[0];
  if (
    rows.length > 1 ||
    (row &&
      (!text(row).includes('Onboarding Repository') ||
        row.querySelector('[data-testid="project-new-workspace"]') ||
        (id && row.dataset.projectId !== id)))
  )
    return 253;
  const menu = byId('add-project');
  switch (action) {
    case 'proof-add':
    case 'proof-readd':
    case 'proof-duplicate': {
      if (seen(action)) return 1;
      if (!menu) {
        click(action + '-menu', byId('add-project-button'));
        return 0;
      }
      const local = button(menu, '+ Add local repo');
      if (!enabled(local)) return 0;
      mark(action);
      local.click();
      return 1;
    }
    case 'proof-remove': {
      const confirm = byId('project-remove-confirm');
      if (seen(action)) return 1;
      if (!row) return 0;
      if (!seen('proof-dialog')) {
        query('button[aria-expanded]', row)?.focus();
        click('proof-dialog', byId('project-remove', row));
        return 0;
      }
      if (!enabled(confirm)) return 0;
      mark(action);
      confirm.click();
      return 1;
    }
    case 'proof-list':
      return row && !menu && !byId('project-remove-confirm') ? 1 : 0;
    case 'proof-empty':
      return !row && !menu && !byId('project-remove-confirm') ? 1 : 0;
    case 'proof-settings': {
      const overlay = byId('settings-overlay');
      if (!row || byId('settings-error')) return 254;
      if (
        !click('proof-open', byId('open-settings')) ||
        !click(
          'proof-nav',
          button(byId('settings-nav-scroll', overlay), 'Projects'),
        ) ||
        !click('proof-project', byId('repo-project-' + id, overlay))
      )
        return 0;
      return text(query('h1', byId('repo-settings-content', overlay))) ===
        'Onboarding Repository' &&
        byId('repo-run-mode', overlay)?.value === 'single' &&
        byId('repo-actions-run-mode-source', overlay)?.dataset.layer ===
          'default'
        ? 1
        : 0;
    }
    default:
      return 255;
  }
}
