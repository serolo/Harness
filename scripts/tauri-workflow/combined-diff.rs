// Private verification driver, appended after the T55 chat driver. Nothing
// below is registered as a command or reachable from the ordinary renderer.
fn combined_denied(app: &AppHandle, channel: &str, payload: Value) -> Check<()> {
    let request =
        serde_json::from_value(json!({"channel":channel,"payload":payload})).map_err(|_| ())?;
    let window = app.get_webview_window("main").ok_or(())?;
    let result = tauri::async_runtime::block_on(crate::broker::dev_shell_invoke(
        window,
        app.state::<ManagedDevShell>(),
        request,
    ));
    if result.is_ok() {
        return Err(());
    }
    Ok(())
}

fn combined_legacy_denied(app: &AppHandle) -> Check<()> {
    combined_denied(
        app,
        "workspace:listDirectory",
        json!({"workspaceId":"dev-workspace","path":""}),
    )?;
    for channel in ["git:workingChanges", "chat:contexts:list", "chat:history"] {
        combined_denied(app, channel, json!({"workspaceId":"dev-workspace"}))?;
    }
    Ok(())
}

fn combined_revoke(root: &std::path::Path) -> Check<()> {
    use std::os::unix::fs::PermissionsExt;
    let dir = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(root.join("managed-worktrees/development"))
        .map_err(|_| ())?;
    let meta = dir.metadata().map_err(|_| ())?;
    if !meta.is_dir() || !owned(&meta) || meta.mode() & 0o200 == 0 {
        return Err(());
    }
    dir.set_permissions(fs::Permissions::from_mode(0o500))
        .map_err(|_| ())
}

fn combined_review(
    app: &AppHandle,
    state: &ManagedDevShell,
    token: &Admission,
    phase: &str,
) -> Check<usize> {
    let root = token.root()?;
    let control = root.join("control");
    let expect = |action: &str| {
        if probe(app, &format!("combined:{action}:{phase}"))? == 1 {
            Ok(())
        } else {
            Err(())
        }
    };
    let held = || {
        let deadline = Instant::now() + RENDERER_SMOKE_TIMEOUT;
        while Instant::now() < deadline {
            if let Ok(meta) = fs::symlink_metadata(control.join("combined-held")) {
                if meta.is_file() && owned(&meta) && meta.nlink() == 1 && meta.len() == 0 {
                    return Ok(());
                }
                return Err(());
            }
            thread::sleep(RENDERER_SMOKE_POLL_INTERVAL);
        }
        Err(())
    };
    let release = || {
        fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(control.join("combined-release"))
            .map(|_| ())
            .map_err(|_| ())
    };
    let pair = matches!(phase, "ab" | "ba");
    let isolated = matches!(
        phase,
        "staged"
            | "unstaged"
            | "partial"
            | "overlap"
            | "canceled"
            | "disjoint"
            | "deleted"
            | "renamed"
            | "renamed-edit"
            | "added"
            | "untracked"
            | "empty"
            | "binary"
            | "invalid"
            | "list-crash"
    );
    if state.combined_only() != isolated || state.edit_generation() != Some(1) {
        return Err(());
    }
    if !pair {
        if probe(app, "workspace")? != 1 {
            return Err(());
        }
        first_snapshot(&root, "combined-before")?;
    }
    if isolated {
        combined_legacy_denied(app)?;
    }
    if phase == "changed" {
        // The same checkout remains available through the area-oriented UI.
        if probe(app, "files")? != 1 || probe(app, "changes")? != 2 {
            return Err(());
        }
    }
    expect("open")?;
    let crash = phase.ends_with("-crash");
    if phase != "list-crash" {
        if matches!(phase, "clean" | "canceled") {
            expect("empty")?;
            combined_denied(
                app,
                "diff:fileQuery",
                json!({"arg":{"workspaceId":"dev-workspace","targetRef":"main","scope":{"kind":"uncommitted"},"path":"README.md"},"list":1}),
            )?;
        } else {
            expect("list")?;
            if phase == "checkout" {
                combined_revoke(&root)?;
            }
            expect("choose")?;
            match phase {
                "binary" | "invalid" => expect("unsafe")?,
                "checkout" => {
                    expect("failed-preview")?;
                    expect("refresh")?;
                    expect("failed-list")?;
                }
                "preview-crash" => {}
                _ => expect("paint")?,
            }
        }
    }
    match phase {
        "disjoint" => {
            expect("second")?;
            expect("paint-second")?;
        }
        "partial" => {
            expect("unified")?;
            expect("split")?;
        }
        "changed" | "reload" => {
            let prior = state.chat_feed("main").ok_or(())?;
            // Re-select the exact same path and stop it at the routed Node call.
            // Only release once the new user action has revoked its ticket.
            expect("repeat")?;
            held()?;
            if phase == "reload" {
                app.get_webview_window("main")
                    .ok_or(())?
                    .eval("window.location.reload()")
                    .map_err(|_| ())?;
                expect("reloaded")?;
                // The fresh document must first prove the old readiness mark
                // is absent, then establish its own before workspace selection.
                if probe(app, "ready")? != 1
                    || probe(app, "workspace")? != 1
                    || state.chat_feed("main").ok_or(())? == prior
                {
                    return Err(());
                }
                release()?;
                expect("open")?;
            } else {
                expect("refresh")?;
                expect("list")?;
                release()?;
            }
            expect("list")?;
            expect("again")?;
            expect("paint")?;
        }
        "ab" | "ba" => {
            expect("refresh")?;
            held()?;
            // The published fragments of both admitted jobs must still be live
            // during the in-flight Refresh. The caller repeats T55's full trace
            // check before releasing either job, then reads both histories.
            if state.chat_idle()
                || FIRST
                    .lock()
                    .map_err(|_| ())?
                    .iter()
                    .filter(|event| event.code == 3)
                    .count()
                    != 2
            {
                return Err(());
            }
            release()?;
            expect("list")?;
            // The coordinator also requires Node's first listing to have
            // ticket 1 and no extra preview dispatch for this stale call.
            combined_denied(
                app,
                "diff:fileQuery",
                json!({"arg":{"workspaceId":"dev-workspace","targetRef":"main","scope":{"kind":"uncommitted"},"path":"README.md"},"list":1}),
            )?;
            expect("again")?;
            expect("paint")?;
            expect("restore")?;
        }
        "refresh-crash" => {
            expect("refresh")?;
        }
        "idle-crash" => {
            // No command is pending. Invalidation must arrive through the
            // existing feed and retire a fully painted selection on its own.
            if !state.force_crash_for_smoke() {
                return Err(());
            }
        }
        _ => {}
    }
    if crash {
        expect(match phase {
            "preview-crash" => "failed-preview",
            "idle-crash" => "interrupted",
            _ => "failed-list",
        })?;
        let snapshot = state.snapshot();
        if snapshot["running"] != false || snapshot["restartCount"] != 0 {
            return Err(());
        }
        // Try a genuine preview against the first listing with the child dead.
        // It must not implicitly start a replacement or consume the restart.
        let path = if isolated { "alpha.txt" } else { "README.md" };
        combined_denied(
            app,
            "diff:fileQuery",
            json!({"arg":{"workspaceId":"dev-workspace","targetRef":"main","scope":{"kind":"uncommitted"},"path":path},"list":1}),
        )?;
        if state.snapshot()["running"] != false || state.snapshot()["restartCount"] != 0 {
            return Err(());
        }
        expect("retry")?;
        expect("list")?;
        if isolated {
            combined_legacy_denied(app)?;
        }
        expect("again")?;
        expect("paint")?;
    }
    let restarts = usize::from(crash);
    if state.snapshot()["restartCount"] != restarts
        || state.snapshot()["running"] != true
        || state.edit_generation() != Some(1 + restarts as u64)
    {
        return Err(());
    }
    if !pair {
        first_snapshot(&root, "combined-after")?;
    }
    Ok(restarts)
}
