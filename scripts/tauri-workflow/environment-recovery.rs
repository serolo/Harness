// Private package only. A run never mints a paired receipt.
fn environment_recovery(
    app: &AppHandle,
    state: &ManagedDevShell,
    control: &std::path::Path,
    phase: &str,
) -> Check<usize> {
    let require = |step: &str| {
        let code = probe(app, step)?;
        if code != 1 {
            eprintln!("T43-{step}:{code}");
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
    require("sample-empty")?;
    if phase == "lifecycle" {
        let scope = (
            state.chat_feed("main").ok_or(())?,
            state.edit_generation().ok_or(())?,
        );
        if probe(app, "environment")? != 3 {
            return Err(());
        }
        verify_environment(scope, &state.environment_evidence().ok_or(())?.1, true)?;
        require("environment-correct")?;
        verify_environment(scope, &state.environment_evidence().ok_or(())?.1, false)?;
        return Ok(0);
    }
    if phase == "keyboard" {
        require("sample-focus")?;
        activate_focused_sample(app)?;
    } else {
        require("sample-add")?;
    }
    require("sample-choose")?;
    if phase == "dirty" {
        reload()?;
        require("sample-empty")?;
        return Ok(0);
    }
    require("sample-save")?;
    require("sample-pending")?;
    match phase {
        "shutdown" => return Ok(0),
        "cancel" => {
            require("sample-cancel")?;
            require("sample-empty")?;
            return Ok(0);
        }
        "pending" => {
            reload()?;
            require("sample-empty")?;
            return Ok(0);
        }
        _ => (),
    }
    require("sample-confirm")?;
    if phase.starts_with("held-") {
        marker("environment-held")?;
        if phase == "held-reload" {
            reload()?;
        } else {
            require("sample-cancel")?;
        }
        marker("environment-retired")?;
        require("sample-empty")?;
        return Ok(0);
    }
    if phase != "first" {
        require("sample-saved")?;
        if phase == "keyboard" {
            reload()?;
            require("sample-saved")?;
            return Ok(0);
        }
        if phase == "exhausted" {
            require("sample-reveal")?;
            require("sample-visible")?;
            if !state.force_crash_for_smoke() {
                return Err(());
            }
            stopped(0)?;
            require("sample-error")?;
            reload()?;
            require("sample-saved")?;
            if !state.force_crash_for_smoke() {
                return Err(());
            }
            stopped(1)?;
            require("sample-error")?;
            require("sample-retry")?;
            require("sample-error")?;
            return Ok(1);
        }
        if phase.starts_with("reset") {
            require("sample-reset")?;
        } else {
            require("sample-edit")?;
            require("sample-save")?;
        }
        require("sample-pending")?;
        require("sample-confirm")?;
        if phase == "overwrite" {
            require("sample-edited")?;
            require("sample-reset")?;
            require("sample-pending")?;
            require("sample-confirm")?;
        }
        if phase == "reset" {
            require("sample-reset-done")?;
            return Ok(0);
        }
    }
    marker("environment-exit")?;
    stopped(0)?;
    if phase == "reload" {
        reload()?;
    } else {
        require("sample-error")?;
        require("sample-retry")?;
    }
    let outcome = match phase {
        "first" => "sample-empty",
        "reset-after" => "sample-reset-done",
        "after" | "reload" | "overwrite" => "sample-edited",
        "before" | "partial" | "staged" | "reset-staged" => "sample-saved",
        _ => return Err(()),
    };
    require(outcome)?;
    require("sample-refresh")?;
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
