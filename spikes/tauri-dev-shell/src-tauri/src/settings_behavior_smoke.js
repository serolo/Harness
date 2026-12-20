function _settingsBehaviorSmoke({ phase, played, stopped, pickerCancelled }) {
  if (window.__harnessSettingsBehaviorReloading) return 0;
  const smoke = (window.__harnessSettingsBehavior ??= { phase, step: 0 });
  if (smoke.phase !== phase) return 0;
  const byTestId = (id, scope = document) =>
    scope.querySelector(`[data-testid="${id}"]`);
  const click = (element) => {
    if (!(element instanceof HTMLElement)) return false;
    if (
      element instanceof HTMLButtonElement
        ? element.disabled
        : element.getAttribute('role') !== 'switch'
    )
      return false;
    element.click();
    return true;
  };
  const choose = (id, value) => {
    const element = byTestId(id);
    if (!(element instanceof HTMLSelectElement) || element.disabled)
      return false;
    element.value = value;
    element.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const openSettings = () => click(byTestId('open-settings'));
  const closeSettings = () => click(byTestId('settings-close'));
  const workspace = () =>
    document.querySelector('[data-workspace-id="dev-workspace"]');
  const openArchive = () =>
    workspace() && click(byTestId('workspace-more-actions', workspace()));
  const archiveMenu = () => click(byTestId('workspace-menu-archive'));
  const archiveDialog = () => byTestId('workspace-archive-dialog')?.textContent;
  const sound = 'setting-input-notifications.completionSound';
  const deletion = 'git.deleteWorktreeOnArchive';
  const deletionToggle = () => byTestId(`setting-input-${deletion}`);
  const userSource = (id) =>
    byTestId(`setting-row-${id}`)?.querySelector(
      '[data-testid="provenance-badge"]',
    )?.dataset.layer === 'user';
  const archived = () => byTestId('project-archived-toggle');
  const retain = [
    openSettings,
    () => click(byTestId('settings-nav-general')),
    () => choose(sound, 'ping'),
    () => played && byTestId(sound)?.value === 'ping' && choose(sound, 'none'),
    () => stopped && byTestId(sound)?.value === 'none' && closeSettings(),
    openArchive,
    archiveMenu,
    () =>
      archiveDialog()?.includes('permanently deleted') &&
      click(byTestId('workspace-archive-cancel')),
    openSettings,
    () => click(byTestId('settings-nav-git')),
    () =>
      deletionToggle()?.getAttribute('aria-checked') === 'true' &&
      click(deletionToggle()),
    () =>
      deletionToggle()?.getAttribute('aria-checked') === 'false' &&
      userSource(deletion) &&
      closeSettings(),
    openArchive,
    archiveMenu,
    () =>
      archiveDialog()?.includes('will remain in the preserved checkout') &&
      click(byTestId('workspace-archive-confirm')),
    () => archived() && !workspace(),
  ];
  const restore = [
    () => click(archived()),
    () => workspace() && click(byTestId('restore-btn', workspace())),
    () =>
      byTestId('workspace-restore-dialog')?.textContent?.includes(
        'using the preserved checkout',
      ) && click(byTestId('workspace-restore-confirm')),
    () => !archived() && workspace() && !byTestId('restore-btn', workspace()),
  ];

  const seededProject = () =>
    document.querySelector(
      '[data-testid="project-group"][data-project-id="dev-project"]',
    );
  const registeredProject = () =>
    [...document.querySelectorAll('[data-testid="project-group"]')].find(
      (group) =>
        [...group.querySelectorAll('span')].some(
          (label) => label.textContent?.trim() === 'Onboarding Repository',
        ),
    );
  const registeredId = () => registeredProject()?.dataset.projectId;
  const previousId = 'harness-settings-behavior-registration';
  const addFixture = () => {
    if (!seededProject()) return false;
    const menu = byTestId('add-project');
    if (!menu) return click(byTestId('add-project-button')) && false;
    return click(
      [...menu.querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Add local repo'),
      ),
    );
  };
  const projects = () =>
    click(
      [
        ...(byTestId('settings-nav-scroll')?.querySelectorAll('button') ?? []),
      ].find((button) => button.textContent.trim() === 'Projects'),
    );
  const selectRegistration = () =>
    registeredId() && click(byTestId(`repo-project-${registeredId()}`));
  const selectSeed = () => click(byTestId('repo-project-dev-project'));
  const runMode = 'repo-run-mode';
  const registeredSettingsShown = () =>
    byTestId('repo-settings-content')?.querySelector('h1')?.textContent ===
    'Onboarding Repository';
  const mode = (registered, value, layer) =>
    registeredSettingsShown() === registered &&
    byTestId(runMode)?.value === value &&
    byTestId('repo-actions-run-mode-source')?.dataset.layer === layer;
  const registration = [
    addFixture,
    () => pickerCancelled && addFixture(),
    () => {
      if (!registeredId()) return false;
      sessionStorage.setItem(previousId, registeredId());
      return openSettings();
    },
    projects,
    selectSeed,
    () => mode(false, 'single', 'default') && choose(runMode, 'concurrent'),
    () => mode(false, 'concurrent', 'project-shared') && selectRegistration(),
    () => mode(true, 'single', 'default') && choose(runMode, 'concurrent'),
    () =>
      mode(true, 'concurrent', 'project-shared') && choose(runMode, 'single'),
    () => mode(true, 'single', 'project-shared'),
  ];
  const registerAgain = [
    () =>
      registeredId() &&
      registeredId() === sessionStorage.getItem(previousId) &&
      openSettings(),
    projects,
    selectSeed,
    () => mode(false, 'concurrent', 'project-shared') && selectRegistration(),
    () => mode(true, 'single', 'project-shared') && closeSettings(),
    () =>
      registeredProject() &&
      click(byTestId('project-remove', registeredProject())),
    () => click(byTestId('project-remove-confirm')),
    () => !registeredProject() && addFixture(),
    () =>
      registeredId() &&
      registeredId() !== sessionStorage.getItem(previousId) &&
      openSettings(),
    projects,
    selectSeed,
    () => mode(false, 'concurrent', 'project-shared') && selectRegistration(),
    () => mode(true, 'single', 'default') && selectSeed(),
    () => mode(false, 'concurrent', 'project-shared'),
  ];
  const steps = {
    retain,
    restore,
    registration,
    'register-again': registerAgain,
  }[phase];
  if (steps[smoke.step]?.()) smoke.step++;
  if (smoke.step === steps.length) return 255;
  let state = 0;
  if (phase.startsWith('regist')) {
    const content = byTestId('settings-content-scroll');
    const error = content?.querySelector('.text-danger')?.textContent ?? '';
    if (byTestId(runMode)) state = registeredSettingsShown() ? 2 : 1;
    else if (error.includes('rejected')) state = 3;
    else if (error.includes('unavailable')) state = 4;
    else if (error.includes('failed')) state = 5;
    else if (error) state = 6;
  }
  return smoke.step + 16 * state;
}
