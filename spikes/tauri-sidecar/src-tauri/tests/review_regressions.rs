use harness_tauri_sidecar_spike::supervisor::{SidecarError, SupervisorPhase, SupervisorState};

#[test]
fn failure_categories_are_bounded_and_content_free() {
    let sensitive = "user-path-command-sql-terminal-secret";
    for category in [
        "startup-timeout",
        "terminated",
        "stderr-limit",
        "native-readiness",
        "protocol",
        "sidecar-unavailable",
    ] {
        let error = SidecarError::new(category);
        let rendered = error.to_string();
        assert_eq!(error.category(), category);
        assert_eq!(rendered, format!("sidecar unavailable ({category})"));
        assert!(!rendered.contains(sensitive));
        assert!(rendered.len() <= 64, "failure diagnostic must stay bounded");
    }
}

#[test]
fn failed_replacement_launch_opens_the_circuit() {
    let mut state = SupervisorState::default();
    let first = state.begin_launch().expect("initial launch");
    state.mark_ready(first).expect("initial readiness");

    let crash = state.fail_generation(first);
    assert!(
        crash.restart_allowed,
        "first crash should spend restart budget"
    );
    assert_eq!(state.snapshot().phase, SupervisorPhase::Recovering);

    let replacement = state.begin_launch().expect("replacement launch begins");
    assert_ne!(replacement, first);
    assert_eq!(state.snapshot().phase, SupervisorPhase::Starting);

    state.mark_failed();
    let failed = state.snapshot();
    assert_eq!(failed.phase, SupervisorPhase::Failed);
    assert_eq!(failed.restart_count, 1);
    assert_eq!(failed.pending_count, 0);
    assert!(
        state.begin_launch().is_err(),
        "a failed automatic replacement must not silently restart again"
    );
}

#[test]
fn failure_during_startup_is_terminal_after_restart_budget_is_spent() {
    let mut state = SupervisorState::default();
    let first = state.begin_launch().expect("initial launch");
    let first_failure = state.fail_generation(first);
    assert!(first_failure.restart_allowed);

    let replacement = state.begin_launch().expect("replacement launch");
    let second_failure = state.fail_generation(replacement);
    assert!(!second_failure.restart_allowed);
    assert_eq!(state.snapshot().phase, SupervisorPhase::Failed);
    assert_eq!(state.snapshot().restart_count, 1);
}
