function _fixtureRunsSmoke(phase) {
  const byId = (id, scope = document) =>
    scope.querySelector(`[data-testid="${id}"]`);
  const click = (element) => {
    if (!element || element.disabled) return false;
    element.click();
    return true;
  };
  const mode = () =>
    document.querySelector('select[aria-label="Run script mode"]');
  const choose = (value) => {
    const select = mode();
    if (!select || select.disabled) return false;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const committed = (value) =>
    mode()?.value === value &&
    byId('repo-actions-run-mode-source')?.dataset.layer === 'project-shared';
  const workspace = () =>
    document.querySelector(
      '[data-testid="workspace-item"][data-workspace-id="dev-workspace"]',
    );
  const start = (name) => click(byId(`run-start-fixture-${name}`));
  const stop = (name) => click(byId(`run-stop-fixture-${name}`));
  const ended = (name) =>
    byId(`run-badge-fixture-${name}`)?.textContent.includes('killed');
  const running = (name) =>
    byId(`run-stop-fixture-${name}`) !== null &&
    byId(`run-start-fixture-${name}`)
      ?.closest('.flex-col')
      ?.textContent.includes(`Fixture action ${name.toUpperCase()} started.`);
  const openSettings = () => click(byId('open-settings'));
  const openProjects = () =>
    click(
      [...(byId('settings-nav-scroll')?.querySelectorAll('button') ?? [])].find(
        (button) => button.textContent.trim() === 'Projects',
      ),
    );
  const selectProject = () => click(byId('repo-project-dev-project'));
  const closeSettings = () => click(byId('settings-close'));
  const openRun = () => click(byId('right-tool-run'));
  const selectWorkspace = () => click(workspace()?.querySelector('button'));

  const setup = [
    selectWorkspace,
    openSettings,
    openProjects,
    selectProject,
    () => choose('concurrent'),
    () => committed('concurrent') && choose('single'),
    () => committed('single') && closeSettings(),
    openRun,
    () => start('a'),
    () => running('a') && start('b'),
    () => running('b') && ended('a') && stop('b'),
    () => ended('b'),
    openSettings,
    openProjects,
    selectProject,
    () => choose('concurrent'),
    () => committed('concurrent') && closeSettings(),
    () => start('a'),
    () => running('a') && start('b'),
    () => running('a') && running('b'),
  ];
  const cancel = [
    () => stop('a'),
    () => ended('a') && running('b') && stop('b'),
    () => ended('b') && start('a'),
    () => running('a') && click(byId('close-right-pane')),
    () => !byId('run-panel'),
  ];
  const crash = [openRun, () => start('b'), () => running('b')];
  const restart = [
    selectWorkspace,
    openSettings,
    openProjects,
    selectProject,
    () => committed('concurrent') && closeSettings(),
    openRun,
    () =>
      [byId('run-start-fixture-a'), byId('run-start-fixture-b')].every(
        (button) => button && !button.disabled,
      ),
    () => start('a'),
    () => running('a'),
  ];
  const steps = { setup, cancel, crash, restart }[phase];
  let state = window.__harnessFixtureRunsSmoke;
  if (state?.phase !== phase) {
    state = { phase, step: 0 };
    window.__harnessFixtureRunsSmoke = state;
  }
  if (state.step < steps.length && steps[state.step]()) state.step += 1;
  return state.step === steps.length ? 255 : state.step;
}
