// Private package only. A run never mints a paired receipt.
fn integrations_recovery(
    app: &AppHandle,
    state: &ManagedDevShell,
    control: &std::path::Path,
    phase: &str,
) -> Check<usize> {
    let require = |step: &str| {
        let code = probe(app, step)?;
        if code != 1 {
            eprintln!("T44-{step}:{code}");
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
    require("jira-empty")?;
    if phase == "lifecycle" {
        let scope = (
            state.chat_feed("main").ok_or(())?,
            state.edit_generation().ok_or(())?,
        );
        if probe(app, "integrations")? != 3 {
            return Err(());
        }
        verify_integrations(scope, &state.integrations_evidence().ok_or(())?.1, true)?;
        require("integrations-finish")?;
        verify_integrations(scope, &state.integrations_evidence().ok_or(())?.1, false)?;
        return Ok(0);
    }
    if phase == "samples" {
        require("jira-choose-unsupported")?;
        require("jira-unsupported")?;
        require("jira-choose-failed")?;
        require("jira-failed")?;
        require("jira-choose-installed")?;
        require("jira-restored")?;
        reload()?;
        require("jira-restored")?;
        return Ok(0);
    }
    if phase == "keyboard" {
        require("jira-focus")?;
        activate_focused_sample(app)?;
    } else {
        require("jira-begin")?;
    }
    require("jira-pending")?;
    match phase {
        "shutdown" => return Ok(0),
        "cancel" | "section" | "pending" => {
            match phase {
                "section" => require("jira-leave")?,
                "pending" => reload()?,
                _ => require("jira-cancel")?,
            }
            require("jira-empty")?;
            return Ok(0);
        }
        _ => (),
    }
    require("jira-complete")?;
    if phase.starts_with("held-") {
        marker("integrations-held")?;
        require("jira-held")?;
        match phase {
            "held-reload" => reload()?,
            "held-section" => require("jira-leave")?,
            "held-cancel" => require("jira-cancel")?,
            _ => return Err(()),
        }
        marker("integrations-retired")?;
        require("jira-empty")?;
        return Ok(0);
    }
    if phase != "first" {
        require("jira-saved")?;
        if phase == "keyboard" {
            reload()?;
            require("jira-saved")?;
            return Ok(0);
        }
        if phase == "acknowledged" || phase == "exhausted" {
            if !state.force_crash_for_smoke() {
                return Err(());
            }
            stopped(0)?;
            require("jira-error")?;
            require("jira-retry")?;
            require("jira-saved")?;
            reload()?;
            require("jira-saved")?;
            if phase == "exhausted" {
                if !state.force_crash_for_smoke() {
                    return Err(());
                }
                stopped(1)?;
                require("jira-error")?;
                require("jira-retry")?;
                require("jira-error")?;
            }
            return Ok(1);
        }
        require("jira-begin")?;
        require("jira-pending")?;
        require("jira-complete")?;
        if phase.starts_with("logout") || phase == "overwrite" {
            require("jira-renewed")?;
            require("jira-logout")?;
            if phase == "logout" {
                require("jira-restored")?;
                return Ok(0);
            }
        }
    }
    marker("integrations-exit")?;
    stopped(0)?;
    if phase == "reload" {
        reload()?;
    } else {
        require("jira-error")?;
        require("jira-retry")?;
    }
    let outcome = match phase {
        "first" => "jira-empty",
        "logout-after" => "jira-restored",
        "after" | "reload" | "overwrite" | "logout-staged" => "jira-renewed",
        "before" | "partial" | "staged" => "jira-saved",
        _ => return Err(()),
    };
    require(outcome)?;
    require("jira-leave")?;
    require(outcome)?;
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
