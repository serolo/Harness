// Private package only. A run never mints a paired receipt.
fn agents_recovery(
    app: &AppHandle,
    state: &ManagedDevShell,
    control: &std::path::Path,
    phase: &str,
) -> Check<usize> {
    let require = |step: &str| {
        let code = probe(app, step)?;
        if code != 1 {
            eprintln!("T42-{step}:{code}");
            return Err(());
        }
        Ok(())
    };
    let wait = |predicate: &dyn Fn() -> bool| {
        let limit = Instant::now() + Duration::from_secs(10);
        while !predicate() {
            if Instant::now() >= limit {
                return Err(());
            }
            thread::sleep(Duration::from_millis(15));
        }
        Ok(())
    };
    let marker = |name: &str| wait(&|| fs::read(control.join(name)).is_ok_and(|data| data == b"1"));
    let reload = || {
        let feed = state.chat_feed("main").ok_or(())?;
        app.get_webview_window("main")
            .ok_or(())?
            .eval("window.location.reload()")
            .map_err(|_| ())?;
        wait(&|| state.chat_feed("main").is_some_and(|f| f != feed))?;
        require("ready")?;
        if state.require_chat_feed("main", feed).is_ok() {
            return Err(());
        }
        Ok(())
    };
    let stopped = |previous: usize| {
        wait(&|| {
            state.snapshot()["running"] != true || state.snapshot()["restartCount"] != previous
        })
    };
    require("workspace")?;
    if phase == "lifecycle" {
        let scope = (
            state.chat_feed("main").ok_or(())?,
            state.edit_generation().ok_or(())?,
        );
        require("agents")?;
        verify_agents(scope, &state.agents_evidence().ok_or(())?.1)?;
        return Ok(0);
    }
    require("agents-initial")?;
    if phase == "samples" {
        require("agents-focus-missing")?;
        activate_focused_sample(app)?;
        for step in [
            "agents-missing",
            "agents-do-error",
            "agents-error",
            "agents-do-installed",
            "agents-reset",
            "agents-do-switch",
            "agents-codex",
        ] {
            require(step)?;
        }
        return Ok(0);
    }
    require("agents-do-begin")?;
    require("agents-pending")?;
    match phase {
        "shutdown" => return Ok(0),
        "cancel" | "switch" | "close" => {
            require("agents-do-complete")?;
            marker("agents-held")?;
            require(&format!("agents-do-{phase}"))?;
            marker("agents-retired")?;
            if phase == "close" {
                require("agents-closed")?;
                require("agents-reopen")?;
            } else {
                if phase == "switch" {
                    require("agents-codex")?;
                    require("agents-do-back")?;
                }
                require("agents-initial")?;
            }
            return Ok(0);
        }
        "reload" => {
            reload()?;
            require("agents-initial")?;
            require("agents-do-begin")?;
            require("agents-pending")?;
        }
        "before" | "partial" | "after" | "exhausted" => (),
        _ => return Err(()),
    }
    require("agents-do-complete")?;
    require("agents-connected")?;
    if phase == "reload" {
        reload()?;
        require("agents-connected")?;
        return Ok(0);
    }
    if phase == "exhausted" {
        if !state.force_crash_for_smoke() {
            return Err(());
        }
        stopped(0)?;
        reload()?;
        require("agents-connected")?;
        if !state.force_crash_for_smoke() {
            return Err(());
        }
        stopped(1)?;
        require("agents-do-refresh")?;
        require("agents-failed")?;
        return Ok(1);
    }
    require("agents-do-key")?;
    require("agents-selected")?;
    require("agents-do-configure")?;
    marker("agents-exit")?;
    stopped(0)?;
    require("agents-failed")?;
    require("agents-do-refresh")?;
    require(if phase == "after" {
        "agents-configured"
    } else {
        "agents-connected"
    })?;
    require("agents-do-switch")?;
    require("agents-codex")?;
    Ok(1)
}

// Send a Space key pair exclusively to our own window on AppKit's thread.
fn activate_focused_sample(app: &AppHandle) -> Check<()> {
    use objc2_app_kit::{NSEvent, NSEventModifierFlags, NSEventType, NSWindow};
    use objc2_foundation::{NSPoint, NSString};
    let window = app.get_webview_window("main").ok_or(())?;
    let (tx, rx) = mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let Ok(ptr) = window.ns_window() else { return; };
        // SAFETY: the owned WebviewWindow keeps this NSWindow alive for the call.
        let Some(native) = (unsafe { ptr.cast::<NSWindow>().as_ref() }) else { return; };
        let key = NSString::from_str(" ");
        for ty in [NSEventType::KeyDown, NSEventType::KeyUp] {
            let Some(event) = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
                ty, NSPoint::new(0.0, 0.0), NSEventModifierFlags::empty(), 0.0, native.windowNumber(), None, &key, &key, false, 49
            ) else {return;};
            native.sendEvent(&event);
        }
        let _ = tx.send(());
    }).map_err(|_| ())?;
    rx.recv_timeout(Duration::from_secs(3)).map_err(|_| ())
}
