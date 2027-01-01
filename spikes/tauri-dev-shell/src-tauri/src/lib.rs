mod agent_sign_in;
mod analytics;
mod analytics_projection;
mod broker;
mod chat;
mod chat_actions;
mod chat_edit;
mod chat_fork_stream;
mod chat_resume;
mod chat_stream;
mod combined_diff;
mod diff;
mod fixture_runs;
mod git_staging;
mod git_workbench;
mod knowledge;
mod offline_agents;
mod offline_environment;
mod offline_github;
mod offline_github_projection;
mod offline_integrations;
mod ordinary_chat;
mod project_registration;
pub mod protocol;
mod runtime;
mod settings_boundary;
mod sound_preview;
mod supervisor;
mod verified_repository;
#[cfg(feature = "workflow-comparison")]
mod workflow_comparison;
mod workspace_review;

use broker::{
    dev_shell_invoke, dev_shell_stream_cancel, dev_shell_stream_start, run_fixture_runs_smoke,
    run_internal_smoke, run_settings_behavior_smoke, run_settings_smoke, runtime_mode,
};
use std::{
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
use supervisor::{
    is_imported_mode, repository_smoke_enabled, validate_repository_smoke_fixture, ManagedDevShell,
    RendererSmokeEvidence, IMPORTED_REPOSITORY_MODE, REPOSITORY_SMOKE_EXPECTED_BRANCH,
};
use tauri::{Manager, RunEvent, WindowEvent};

/// A content-free check for the private packaged launcher and recovery path.
pub fn agent_sign_in_preflight() -> bool {
    agent_sign_in::preflight_ready()
}

const RENDERER_SMOKE_TIMEOUT: Duration = Duration::from_secs(30);
const RENDERER_SMOKE_POLL_INTERVAL: Duration = Duration::from_millis(50);
const SETTINGS_RENDERER_SMOKE_SCRIPT: &str = r#"
(phase) => {
  if (window.__harnessSettingsSmokeReloading) return 0;
  const smoke = window.__harnessSettingsSmoke ??= { phase, step: 0 };
  if (smoke.phase !== phase) return 0;
  const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`);
  const click = (button) => {
    if (!(button instanceof HTMLButtonElement) || button.disabled) return false;
    button.click();
    return true;
  };
  const choose = (id, value) => {
    const field = byTestId(id);
    if (!(field instanceof HTMLSelectElement) || field.disabled) return false;
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const enterText = (id, value) => {
    const input = byTestId(id);
    if (!(input instanceof HTMLInputElement) || input.disabled) return false;
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.blur();
    return true;
  };
  const userSource = (key) => byTestId(`setting-row-${key}`)
    ?.querySelector('[data-testid="provenance-badge"]')?.dataset.layer === 'user';
  const theme = 'setting-input-appearance.theme';
  const prefix = 'setting-input-git.branchPrefix';
  const prefixValue = 'settings-proof';
  const actionsMode = 'repo-run-mode';
  const edit = phase === 'edit';
  switch (smoke.step) {
    case 0:
      if (click(byTestId('open-settings'))) smoke.step++;
      break;
    case 1:
      if (byTestId('settings-disposable-notice') && !byTestId('settings-error') &&
          click(byTestId('settings-nav-appearance'))) smoke.step++;
      break;
    case 2:
      if (edit ? choose(theme, 'light') : byTestId(theme)?.value === 'light') smoke.step++;
      break;
    case 3:
      if (document.documentElement.dataset.theme === 'light' && userSource('appearance.theme') &&
          click(byTestId('settings-nav-git'))) smoke.step++;
      break;
    case 4:
      if (edit ? enterText(prefix, prefixValue) : byTestId(prefix)?.value === prefixValue) smoke.step++;
      break;
    case 5:
      if (byTestId(prefix)?.value === prefixValue && userSource('git.branchPrefix') &&
          click(byTestId('settings-nav-environment'))) smoke.step++;
      break;
    case 6: {
      const environment = byTestId('settings-section-environment');
      if (environment?.textContent.includes('Environment variables, scripts, and MCP configuration are unavailable') &&
          !environment.querySelector('input, textarea, select, button') &&
          click(byTestId('settings-nav-integrations'))) smoke.step++;
      break;
    }
    case 7: {
      const integrations = byTestId('settings-section-integrations');
      const note = integrations?.querySelector('p');
      const projects = [...(byTestId('settings-nav-scroll')?.querySelectorAll('button') ?? [])]
        .find((button) => button.textContent.trim() === 'Projects');
      if (note?.getClientRects().length && note.innerText.trim() ===
          'GitHub and Jira account management is unavailable in this test session.' &&
          !integrations.querySelector('input, textarea, select, button, a, [role="button"], [tabindex], [contenteditable]') &&
          !byTestId('offline-integrations') && click(projects)) smoke.step++;
      break;
    }
    case 8:
      if (edit ? choose(actionsMode, 'concurrent') : byTestId(actionsMode)?.value === 'concurrent') smoke.step++;
      break;
    case 9:
      if (byTestId(actionsMode)?.value === 'concurrent' &&
          byTestId('repo-actions-run-mode-source')?.dataset.layer === 'project-shared' &&
          click(byTestId('settings-close'))) smoke.step++;
      break;
    case 10:
      if (!byTestId('settings-overlay') && click(byTestId('project-new-workspace'))) smoke.step++;
      break;
    case 11:
      if (byTestId('branch-name-input')?.value.startsWith(`${prefixValue}/`)) smoke.step++;
      break;
  }
  return smoke.step;
}
"#;
const PROJECT_REGISTRATION_RENDERER_SMOKE_SCRIPT: &str = r#"
(cancelled, listed) => {
  // An empty sidebar can mount before its first authenticated list returns. Only drive the
  // picker after the seeded project proves that the current sidecar generation is ready.
  if (!document.querySelector('[data-testid="project-group"][data-project-id="dev-project"]')) {
    return false;
  }
  const name = 'Onboarding Repository';
  const key = '__harnessTauriRegistrationSmoke';
  const smoke = window[key] ??= {stage: sessionStorage.getItem(key) ?? 'select'};
  const row = [...document.querySelectorAll('[data-testid="project-group"]')].find((group) =>
    [...group.querySelectorAll('span')].some((label) => label.textContent?.trim() === name));
  if (smoke.stage === 'remove') {
    const remove = row?.querySelector('[data-testid="project-remove"]');
    if (remove instanceof HTMLButtonElement) {
      remove.click();
      smoke.stage = 'confirm-remove';
    }
    return false;
  }
  if (smoke.stage === 'confirm-remove') {
    const confirm = document.querySelector('[data-testid="project-remove-confirm"]');
    if (confirm instanceof HTMLButtonElement && !confirm.disabled) {
      confirm.click();
      smoke.stage = 'complete';
    }
    return false;
  }
  if (smoke.stage === 'complete') return !row;
  if (smoke.stage === 'observe') {
    if (row && listed) {
      sessionStorage.setItem(key, 'remove');
      window.location.reload();
    }
    return false;
  }
  if (smoke.stage === 'retry-after-cancel' && !cancelled) return false;
  const menu = document.querySelector('[data-testid="add-project"]');
  if (!menu) {
    document.querySelector('[data-testid="add-project-button"]')?.click();
    return false;
  }
  const add = [...menu.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('Add local repo'));
  if (add instanceof HTMLButtonElement && !add.disabled) {
    smoke.stage = smoke.stage === 'select' ? 'retry-after-cancel' : 'observe';
    add.click();
  }
  return false;
}
"#;
const RENDERER_SMOKE_SCRIPT: &str = r#"
(() => {
  const key = '__harnessTauriDevShellSmoke';
  const smoke = window[key] || (window[key] = {
    workspaceClicked: false,
    terminalClicked: false,
  });
  if (!smoke.workspaceClicked) {
    const workspace = document.querySelector(
      '[data-testid="workspace-item"][data-workspace-id="dev-workspace"]',
    );
    const button = workspace && workspace.querySelector('button');
    if (button instanceof HTMLButtonElement) {
      smoke.workspaceClicked = true;
      button.click();
    }
    return;
  }
  if (!smoke.terminalClicked) {
    const title = document.querySelector('[data-testid="workspace-title"]');
    const terminal = document.querySelector('[data-testid="right-tool-terminal"]');
    if (
      title && title.textContent && title.textContent.trim() === 'Development' &&
      terminal instanceof HTMLButtonElement && !terminal.disabled
    ) {
      smoke.terminalClicked = true;
      terminal.click();
    }
  }
})();
"#;

const RENDERER_GITHUB_SMOKE_SCRIPT: &str = r#"
(() => {
  const key = '__harnessTauriDevShellGithubSmoke';
  if (window[key]) return;
  const pullRequest = document.querySelector('[data-testid="right-tool-pull-request"]');
  if (pullRequest instanceof HTMLButtonElement && !pullRequest.disabled) {
    window[key] = true;
    pullRequest.click();
  }
})();
"#;

const RENDERER_LIFECYCLE_SMOKE_SCRIPT: &str = r#"
(() => {
  const key = '__harnessTauriDevShellLifecycleSmoke';
  const createdName = 'Renderer Smoke';
  const renamedName = 'Renderer Smoke Renamed';
  const smoke = window[key] || (window[key] = { stage: 'open' });
  const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`);
  const setInput = (input, value) => {
    if (!(input instanceof HTMLInputElement)) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setter) return false;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const workspaceNamed = (name) => [...document.querySelectorAll('[data-testid="workspace-item"]')]
    .find((row) => [...row.querySelectorAll('span')]
      .some((label) => label.textContent?.trim() === name));

  if (smoke.stage === 'open') {
    const button = byTestId('project-new-workspace');
    if (button instanceof HTMLButtonElement) {
      button.click();
      smoke.stage = 'configure';
    }
    return;
  }
  if (smoke.stage === 'configure') {
    const currentBranch = byTestId('current-workspace-branch');
    if (!currentBranch?.textContent?.includes('Current project branch:') ||
        byTestId('location-project') || !byTestId('branch-item')) return;
    const configured =
      setInput(byTestId('workspace-name-input'), createdName) &&
      setInput(byTestId('worktree-name-input'), 'renderer-smoke') &&
      setInput(byTestId('branch-name-input'), 'renderer-smoke');
    if (configured) smoke.stage = 'select-branch';
    return;
  }
  if (smoke.stage === 'select-branch') {
    const branch = [...document.querySelectorAll('[data-testid="branch-item"]')]
      .find((candidate) => candidate instanceof HTMLButtonElement && !candidate.disabled);
    if (branch instanceof HTMLButtonElement) {
      branch.click();
      smoke.stage = 'create';
    }
    return;
  }
  if (smoke.stage === 'create') {
    const submit = byTestId('create-workspace-submit');
    if (submit instanceof HTMLButtonElement && !submit.disabled) {
      submit.click();
      smoke.stage = 'open-rename';
    }
    return;
  }
  if (smoke.stage === 'open-rename') {
    const row = workspaceNamed(createdName);
    const actions = row?.querySelector('[data-testid="workspace-more-actions"]');
    if (actions instanceof HTMLButtonElement) {
      actions.click();
      smoke.stage = 'choose-rename';
    }
    return;
  }
  if (smoke.stage === 'choose-rename') {
    const rename = byTestId('workspace-menu-rename');
    if (rename instanceof HTMLButtonElement) {
      rename.click();
      smoke.stage = 'fill-rename';
    }
    return;
  }
  if (smoke.stage === 'fill-rename') {
    const input = byTestId('workspace-rename-input');
    if (setInput(input, renamedName)) smoke.stage = 'check-rename-branch';
    return;
  }
  if (smoke.stage === 'check-rename-branch') {
    const checkbox = byTestId('workspace-rename-branch-checkbox');
    if (!(checkbox instanceof HTMLInputElement) || checkbox.disabled) return;
    if (!checkbox.checked) checkbox.click();
    smoke.stage = 'rename';
    return;
  }
  if (smoke.stage === 'rename') {
    const submit = document.querySelector('[form="workspace-rename-form"]');
    const checkbox = byTestId('workspace-rename-branch-checkbox');
    if (
      checkbox instanceof HTMLInputElement && checkbox.checked &&
      submit instanceof HTMLButtonElement && !submit.disabled
    ) {
      submit.click();
      smoke.stage = 'observe-rename';
    }
    return;
  }
  if (smoke.stage === 'observe-rename') {
    const row = workspaceNamed(renamedName);
    const actions = row?.querySelector('[data-testid="workspace-more-actions"]');
    if (actions instanceof HTMLButtonElement) {
      actions.click();
      smoke.stage = 'pin-observed-row';
    }
    return;
  }
  if (smoke.stage === 'pin-observed-row') {
    const pin = byTestId('workspace-menu-pin');
    if (pin instanceof HTMLButtonElement && pin.textContent?.trim().startsWith('Pin')) {
      pin.click();
      smoke.stage = 'observe-pin';
    }
    return;
  }
  if (smoke.stage === 'observe-pin') {
    const row = workspaceNamed(renamedName);
    const pinned = row?.querySelector('[data-testid="workspace-pinned-icon"]');
    const actions = row?.querySelector('[data-testid="workspace-more-actions"]');
    if (pinned && actions instanceof HTMLButtonElement) {
      actions.click();
      smoke.stage = 'archive';
    }
    return;
  }
  if (smoke.stage === 'archive') {
    const archive = byTestId('workspace-menu-archive');
    if (archive instanceof HTMLButtonElement) {
      archive.click();
      smoke.stage = 'confirm-archive';
    }
    return;
  }
  if (smoke.stage === 'confirm-archive') {
    const confirm = byTestId('workspace-archive-confirm');
    if (confirm instanceof HTMLButtonElement) {
      confirm.click();
      smoke.stage = 'complete';
    }
  }
})();
"#;

const IMPORTED_RENDERER_SMOKE_SCRIPT: &str = r#"
(() => {
  const selector = '[data-testid="workspace-item"][data-workspace-id]';
  const smoke = window.__harnessImportedProfileSmoke ??= { workspaceId: null, requested: false };
  if (smoke.workspaceId === null) {
    // Selecting an unread workspace in the shared UI attempts to mark it read.
    const row = [...document.querySelectorAll(selector)].find((entry) =>
      !entry.querySelector('[data-testid="workspace-unread-dot"]'));
    const button = row?.querySelector('button');
    if (!(button instanceof HTMLButtonElement)) return;
    smoke.workspaceId = row.dataset.workspaceId;
    button.click();
    return;
  }
  const row = [...document.querySelectorAll(selector)].find((entry) =>
    entry.dataset.workspaceId === smoke.workspaceId);
  const button = row?.querySelector('button[aria-current="true"]');
  const name = button?.querySelector('span.truncate')?.textContent?.trim();
  const title = document.querySelector('[data-testid="workspace-title"]');
  if (smoke.requested || !name || title?.textContent?.trim() !== name) return;
  smoke.requested = true;
  void window.__TAURI_INTERNALS__.invoke('dev_shell_invoke', {
    request: { channel: 'workspace:get', payload: { id: smoke.workspaceId } },
  }).catch(() => { smoke.requested = false; });
})();
"#;

const REPOSITORY_RENDERER_SMOKE_SCRIPT: &str = r#"
(inspect, expectedBranch) => {
  const name = 'Private Workspace 3';
  const smoke = window.__harnessVerifiedRepositorySmoke ??= {
    workspaceSelected: false,
    branchClicked: false,
    probeSent: false,
  };
  if (smoke.probeSent) return;
  const row = [...document.querySelectorAll('[data-testid="workspace-item"][data-workspace-id]')]
    .find((element) => element.querySelector('span.truncate')?.textContent?.trim() === name);
  const workspaceId = row?.dataset.workspaceId;
  if (!workspaceId) return;
  if (!smoke.workspaceSelected) {
    const button = row.querySelector('button');
    if (!(button instanceof HTMLButtonElement)) return;
    smoke.workspaceSelected = true;
    button.click();
    return;
  }
  const title = document.querySelector('[data-testid="workspace-title"]');
  if (title?.textContent?.trim() !== name) return;
  const details = title.closest('section');
  const copiedBranch = details?.querySelector('dl dd')?.textContent?.trim();
  const button = details?.querySelector('[data-testid="local-checkout-branch-check"]');
  const result = details?.querySelector('[data-testid="local-checkout-branch-result"]');
  if (copiedBranch !== 'feature/private-3') return;
  if (inspect) {
    if (!smoke.branchClicked) {
      if (!(button instanceof HTMLButtonElement) || button.disabled || result) return;
      smoke.branchClicked = true;
      button.click();
      return;
    }
    if (result?.querySelector('dd')?.textContent?.trim() !== expectedBranch) return;
  } else if (button || result) {
    return;
  }

  // This existing read with the dormant includeArchived option is the completion signal.
  // The application renderer never calls it that way in the imported shell.
  smoke.probeSent = true;
  const invoke = (channel, payload) => window.__TAURI_INTERNALS__.invoke('dev_shell_invoke', {
    request: { channel, payload },
  });
  void (async () => {
    const { projectId } = await invoke('workspace:get', { id: workspaceId });
    if (!inspect) {
      const denied = await invoke('project:getCurrentBranch', { projectId }).then(
        () => false,
        () => true,
      );
      if (!denied) return;
    }
    await invoke('workspace:list', { projectId, includeArchived: true });
  })().catch(() => { smoke.probeSent = false; });
}
"#;

fn wait_for_renderer_smoke(
    app: &tauri::AppHandle,
    state: &ManagedDevShell,
) -> Result<RendererSmokeEvidence, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "development shell renderer unavailable".to_owned())?;
    let github_fixture_enabled = state.github_fixture_enabled();
    let mode = runtime_mode();
    let imported_profile = is_imported_mode(mode);
    let inspect_repository = mode == IMPORTED_REPOSITORY_MODE;
    let repository_script = repository_smoke_enabled().then(|| {
        format!(
            "({REPOSITORY_RENDERER_SMOKE_SCRIPT})({inspect_repository}, {REPOSITORY_SMOKE_EXPECTED_BRANCH:?});"
        )
    });
    let deadline = Instant::now() + RENDERER_SMOKE_TIMEOUT;
    let mut registration_ready = !project_registration::smoke_enabled();
    while Instant::now() < deadline {
        if !registration_ready {
            let (sender, receiver) = mpsc::sync_channel(1);
            let (cancelled, listed) = state.project_registration_smoke_progress();
            let _ = window.eval_with_callback(
                format!("({PROJECT_REGISTRATION_RENDERER_SMOKE_SCRIPT})({cancelled}, {listed})"),
                move |result| {
                    let _ = sender.try_send(result == "true");
                },
            );
            registration_ready = receiver.recv_timeout(Duration::from_millis(250)) == Ok(true)
                && state.project_registration_smoke_observed();
            thread::sleep(RENDERER_SMOKE_POLL_INTERVAL);
            continue;
        }
        if imported_profile {
            let _ = window.eval(
                repository_script
                    .as_deref()
                    .unwrap_or(IMPORTED_RENDERER_SMOKE_SCRIPT),
            );
            let evidence = state.renderer_smoke_evidence();
            let repository_ready = repository_script.is_none()
                || (evidence.renderer_repository_dom_observed
                    && evidence.renderer_repository_branch_observed == inspect_repository);
            if evidence.renderer_booted && evidence.renderer_workspace_detail && repository_ready {
                return Ok(evidence);
            }
            thread::sleep(RENDERER_SMOKE_POLL_INTERVAL);
            continue;
        }
        // Evaluation is a smoke-only fixed script. It exposes no renderer-callable capability and
        // succeeds only when the real seeded row and terminal control have mounted.
        let _ = window.eval(RENDERER_SMOKE_SCRIPT);
        if github_fixture_enabled {
            let _ = window.eval(RENDERER_GITHUB_SMOKE_SCRIPT);
        }
        let mut evidence = state.renderer_smoke_evidence();
        if evidence.renderer_booted
            && evidence.renderer_terminal_opened
            && evidence.renderer_event_feed_registered
        {
            // The fixed script drives the existing React UI. Its final pin action can only be
            // reached after branch reads, creation, rename, and the renamed row are visible in
            // the renderer cache/DOM; Rust records only content-free successful-route booleans.
            let _ = window.eval(RENDERER_LIFECYCLE_SMOKE_SCRIPT);
            evidence = state.renderer_smoke_evidence();
        }
        let github_ready = !github_fixture_enabled
            || (evidence.renderer_github_workspace_pr_read
                && evidence.renderer_github_workspace_read);
        if evidence.renderer_booted
            && evidence.renderer_terminal_opened
            && evidence.renderer_event_feed_registered
            && evidence.renderer_lifecycle_observed
            && github_ready
        {
            // Preserve the eagerly registered workspace-event feed while clearing the renderer's
            // terminal stream. The feed is window-owned and remains live until reload/close.
            state.cancel_owner_streams("main");
            if state.owner_stream_count("main") != 0 {
                return Err("development shell renderer cleanup failed".to_owned());
            }
            // The authenticated wire is ordered. A response to this fixed ping proves the
            // sidecar processed the preceding renderer stream cancellation before crash proof.
            state.request(
                app,
                "renderer-smoke-cleanup",
                "app:ping",
                serde_json::Value::Null,
            )?;
            return Ok(evidence);
        }
        thread::sleep(RENDERER_SMOKE_POLL_INTERVAL);
    }
    if !registration_ready {
        return Err(format!(
            "development shell project registration renderer proof timed out ({})",
            state.project_registration_smoke_pending_stage()
        ));
    }
    Err("development shell renderer proof timed out".to_owned())
}

fn verify_settings_renderer(
    app: &tauri::AppHandle,
    phase: &str,
    reload: bool,
) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or("settings smoke renderer unavailable")?;
    if reload {
        window
            .eval("window.__harnessSettingsSmokeReloading = true; window.location.reload();")
            .map_err(|_| "settings smoke renderer reload failed".to_owned())?;
    }
    let script = format!("({SETTINGS_RENDERER_SMOKE_SCRIPT})({phase:?})");
    let deadline = Instant::now() + RENDERER_SMOKE_TIMEOUT;
    let mut last_step = 0;
    while Instant::now() < deadline {
        let (sender, receiver) = mpsc::sync_channel(1);
        let _ = window.eval_with_callback(&script, move |result| {
            let step = result.parse::<u8>().ok().filter(|step| *step <= 12);
            let _ = sender.try_send(step);
        });
        if let Ok(Some(step)) = receiver.recv_timeout(Duration::from_millis(250)) {
            last_step = step;
            if step == 12 {
                return Ok(());
            }
        }
        thread::sleep(RENDERER_SMOKE_POLL_INTERVAL);
    }
    Err(format!(
        "settings smoke renderer proof timed out ({phase}, step {last_step})"
    ))
}

fn verify_settings_behavior_renderer(
    app: &tauri::AppHandle,
    state: &ManagedDevShell,
    phase: &str,
    reload: bool,
) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or("settings behavior renderer unavailable")?;
    if reload {
        window
            .eval("window.__harnessSettingsBehaviorReloading = true; window.location.reload();")
            .map_err(|_| "settings behavior renderer reload failed".to_owned())?;
    }
    let deadline = Instant::now() + RENDERER_SMOKE_TIMEOUT;
    let mut last_step = 0;
    while Instant::now() < deadline {
        if phase == "terminal" {
            let _ = window.eval(RENDERER_SMOKE_SCRIPT);
            if state.renderer_smoke_evidence().renderer_terminal_opened {
                return Ok(());
            }
        } else {
            let (played, stopped) = state.sound_preview_counts();
            let (picker_cancelled, _) = state.project_registration_smoke_progress();
            let argument = serde_json::json!({"phase": phase, "played": played > 0,
                "stopped": stopped > 0, "pickerCancelled": picker_cancelled});
            let script = format!(
                "({})({argument})",
                include_str!("settings_behavior_smoke.js")
            );
            let (sender, receiver) = mpsc::sync_channel(1);
            let _ = window.eval_with_callback(&script, move |result| {
                let _ = sender.try_send(result.parse::<u8>());
            });
            if let Ok(Ok(step)) = receiver.recv_timeout(Duration::from_millis(250)) {
                if step == 255 {
                    return Ok(());
                }
                last_step = step;
            }
        }
        thread::sleep(RENDERER_SMOKE_POLL_INTERVAL);
    }
    let category = match last_step / 16 {
        1 => "seeded-scope-rendered",
        2 => "registered-scope-rendered",
        3 => "rejected",
        4 => "unavailable",
        5 => "failed",
        6 => "other-error",
        _ => "awaiting-control",
    };
    Err(format!(
        "settings behavior renderer proof timed out ({phase}, step {}, {category})",
        last_step % 16
    ))
}

fn verify_fixture_renderer(
    app: &tauri::AppHandle,
    driver: &str,
    phase: &str,
    reload: bool,
) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or("fixture window unavailable")?;
    if reload {
        window
            .eval("window.location.reload()")
            .map_err(|_| "fixture renderer reload rejected")?;
    }
    let deadline = Instant::now() + RENDERER_SMOKE_TIMEOUT;
    let mut last_step = 0;
    let phase_arg = serde_json::json!(phase);
    let script = format!("({driver})({phase_arg})");
    while Instant::now() < deadline {
        let (sender, receiver) = mpsc::sync_channel(1);
        let _ = window.eval_with_callback(&script, move |result| {
            let _ = sender.try_send(result.parse::<u8>());
        });
        if let Ok(Ok(step)) = receiver.recv_timeout(Duration::from_millis(250)) {
            if step == 255 {
                return Ok(());
            }
            // Only packaged review proofs signal occlusion. Request focus
            // once per hidden interval without extending the deadline.
            if step == 250 && last_step != 250 && app.state::<ManagedDevShell>().review_enabled() {
                window
                    .show()
                    .and_then(|_| window.set_focus())
                    .map_err(|_| "review proof window unavailable")?;
            }
            last_step = step;
        }
        thread::sleep(RENDERER_SMOKE_POLL_INTERVAL);
    }
    Err(format!(
        "fixture renderer {phase} timed out at step {last_step}"
    ))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // The comparison executable must fail closed before even creating a WebView.
    #[cfg(feature = "workflow-comparison")]
    let comparison = workflow_comparison::admit().unwrap_or_else(|_| std::process::exit(2));
    tauri::Builder::default()
        .manage(ManagedDevShell::default())
        .invoke_handler(tauri::generate_handler![
            dev_shell_invoke,
            dev_shell_stream_start,
            dev_shell_stream_cancel
        ])
        .setup(move |app| {
            validate_repository_smoke_fixture().map_err(std::io::Error::other)?;
            app.state::<ManagedDevShell>()
                .pin_agent_sign_in()
                .map_err(std::io::Error::other)?;
            app.state::<ManagedDevShell>()
                .pin_repository_grant()
                .map_err(std::io::Error::other)?;
            app.state::<ManagedDevShell>()
                .pin_project_registration()
                .map_err(std::io::Error::other)?;
            app.state::<ManagedDevShell>()
                .pin_fixture_runs()
                .map_err(std::io::Error::other)?;
            app.state::<ManagedDevShell>()
                .pin_fixture_knowledge()
                .map_err(std::io::Error::other)?;
            app.state::<ManagedDevShell>()
                .pin_chat()
                .map_err(std::io::Error::other)?;
            app.state::<ManagedDevShell>()
                .pin_review()
                .map_err(std::io::Error::other)?;
            app.state::<ManagedDevShell>()
                .pin_workspace_review()
                .map_err(std::io::Error::other)?;
            #[cfg(feature = "workflow-comparison")]
            workflow_comparison::start(app.handle().clone(), comparison);
            if std::env::var_os("HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT").is_some()
                && std::env::var_os("HARNESS_TAURI_DEV_SHELL_PID_LEDGER").is_some()
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    let state = handle.state::<ManagedDevShell>();
                    let mode = std::env::var_os(knowledge::SMOKE);
                    let result = if state.review_enabled() {
                        broker::run_review_smoke(&handle, state.inner(), |phase, reload| {
                            verify_fixture_renderer(
                                &handle,
                                if state.staging_enabled() {
                                    include_str!("git_staging_smoke.js")
                                } else if state.workbench_enabled() {
                                    include_str!("git_workbench_smoke.js")
                                } else {
                                    include_str!("diff_smoke.js")
                                },
                                phase,
                                reload,
                            )
                        })
                    } else if state.streaming() {
                        broker::run_chat_stream_smoke(&handle, state.inner(), |phase, reload| {
                            verify_fixture_renderer(
                                &handle,
                                if state.fork_streaming() {
                                    include_str!("chat_fork_stream_smoke.js")
                                } else if state.resuming() {
                                    include_str!("chat_resume_smoke.js")
                                } else {
                                    include_str!("chat_stream_smoke.js")
                                },
                                phase,
                                reload,
                            )
                        })
                    } else if state.chat_actions_enabled() {
                        broker::run_chat_actions_smoke(&handle, state.inner(), |phase, reload| {
                            verify_fixture_renderer(
                                &handle,
                                include_str!("chat_actions_smoke.js"),
                                phase,
                                reload,
                            )
                        })
                    } else if state.chat_edit_enabled() {
                        broker::run_chat_edit_smoke(&handle, state.inner(), |phase, reload| {
                            verify_fixture_renderer(
                                &handle,
                                include_str!("chat_edit_smoke.js"),
                                phase,
                                reload,
                            )
                        })
                    } else if state.chat_enabled() {
                        broker::run_chat_smoke(&handle, state.inner(), |phase, reload| {
                            verify_fixture_renderer(
                                &handle,
                                include_str!("chat_smoke.js"),
                                phase,
                                reload,
                            )
                        })
                    } else if matches!(
                        mode.as_ref().and_then(|m| m.to_str()),
                        Some("approval" | "approval-event")
                    ) {
                        broker::run_knowledge_approval_smoke(
                            &handle,
                            state.inner(),
                            |phase, reload| {
                                verify_fixture_renderer(
                                    &handle,
                                    include_str!("knowledge_approval_smoke.js"),
                                    phase,
                                    reload,
                                )
                            },
                        )
                    } else if mode.as_deref() == Some(std::ffi::OsStr::new("rejection")) {
                        broker::run_knowledge_rejection_smoke(
                            &handle,
                            state.inner(),
                            |phase, reload| {
                                verify_fixture_renderer(
                                    &handle,
                                    include_str!("knowledge_rejection_smoke.js"),
                                    phase,
                                    reload,
                                )
                            },
                        )
                    } else if mode.is_some() {
                        broker::run_knowledge_smoke(&handle, state.inner(), |phase, reload| {
                            verify_fixture_renderer(
                                &handle,
                                include_str!("knowledge_smoke.js"),
                                phase,
                                reload,
                            )
                        })
                    } else if std::env::var_os(crate::fixture_runs::SMOKE).as_deref()
                        == Some(std::ffi::OsStr::new("1"))
                    {
                        run_fixture_runs_smoke(&handle, state.inner(), |phase, reload| {
                            verify_fixture_renderer(
                                &handle,
                                include_str!("fixture_runs_smoke.js"),
                                phase,
                                reload,
                            )
                        })
                    } else if std::env::var_os("HARNESS_TAURI_DEV_SHELL_SETTINGS_BEHAVIOR_SMOKE")
                        .as_deref()
                        == Some(std::ffi::OsStr::new("1"))
                    {
                        run_settings_behavior_smoke(&handle, state.inner(), |phase, reload| {
                            verify_settings_behavior_renderer(&handle, state.inner(), phase, reload)
                        })
                    } else if std::env::var_os("HARNESS_TAURI_DEV_SHELL_SETTINGS_SMOKE").as_deref()
                        == Some(std::ffi::OsStr::new("1"))
                    {
                        run_settings_smoke(&handle, state.inner(), |phase, reload| {
                            verify_settings_renderer(&handle, phase, reload)
                        })
                    } else {
                        wait_for_renderer_smoke(&handle, state.inner()).and_then(|renderer| {
                            run_internal_smoke(&handle, state.inner(), renderer)
                        })
                    };
                    if let Err(error) = result {
                        eprintln!("development shell smoke failed: {error}");
                        handle.state::<ManagedDevShell>().shutdown();
                        handle.exit(2);
                    } else {
                        handle.exit(0);
                    }
                });
            }
            Ok(())
        })
        .on_page_load(|webview, payload| {
            if webview.label() == "main"
                && matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
            {
                webview
                    .state::<ManagedDevShell>()
                    .workspace_review_navigation();
            }
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Destroyed) {
                window
                    .state::<ManagedDevShell>()
                    .cancel_owner(window.label());
                if window.label() == "main" {
                    sound_preview::stop();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to build the disposable Tauri development shell")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
                sound_preview::stop();
                app.state::<ManagedDevShell>().shutdown();
            }
        });
}
