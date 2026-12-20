// Private, authenticated arm64 test package only. Never call a stream or
// history command from this driver. The real renderer owns those actions.
fn ordinary_resume(app: &AppHandle, state: &ManagedDevShell, token: &Admission) -> Check<usize> {
    let root = token.root()?;
    let control = root.join("control");
    let phase = fs::read_to_string(control.join("resume.phase")).map_err(|_| ())?;
    let require = |step: &str| {
        let code = probe(app, &format!("proof:{step}:{phase}"))?;
        if code
            == if phase == "visible" && step == "complete" {
                2
            } else {
                1
            }
        {
            Ok(())
        } else {
            Err(())
        }
    };
    if probe(app, "workspace")? != 1 {
        return Err(());
    }
    let feed = state.chat_feed("main").ok_or(())?;
    let count = || state.stream_count.load(Ordering::Acquire);
    require("seed")?;
    if count() != 1 || (phase != "send" && !state.chat_idle()) {
        return Err(());
    }
    match phase.as_str() {
        "exercise" => {
            require("stop")?;
            require("force")?;
            require("complete")?;
            require("send-draft")?;
            if count() != 5 || !state.chat_idle() {
                return Err(());
            }
        }
        "reload" | "visible" | "missing" => {
            if phase == "reload" {
                app.get_webview_window("main")
                    .ok_or(())?
                    .eval("window.location.reload()")
                    .map_err(|_| ())?;
                require("reloaded")?;
                if state.require_chat_feed("main", feed).is_ok() || count() != 1 {
                    return Err(());
                }
            }
            require("complete")?;
            if count() != 2 || !state.chat_idle() {
                return Err(());
            }
        }
        "shutdown" => {
            require("shutdown")?;
            if count() != 2 || state.chat_idle() {
                return Err(());
            }
        }
        "wrong" => {
            require("fault")?;
            if fs::read(control.join("replaced-source")).ok().as_deref() != Some(b"1") {
                return Err(());
            }
            require("recover")?;
            if count() != 1 || !state.chat_idle() {
                return Err(());
            }
        }
        "send" | "before" | "started" | "delta" | "terminal" => {
            if phase != "send" {
                require("fault")?;
            }
            let attempts = if phase == "send" { 1 } else { 2 };
            if state.snapshot()["running"] != false
                || count() != attempts
                || state.snapshot()["restartCount"] != 0
            {
                return Err(());
            }
            // Copy committed bytes before a new writer can reconcile them.
            let checkpoint = control.join("barrier");
            use std::os::unix::fs::DirBuilderExt;
            fs::DirBuilder::new()
                .mode(0o700)
                .create(&checkpoint)
                .map_err(|_| ())?;
            for name in ["app.db", "app.db-wal"] {
                let source = root.join("runtime-profile").join(name);
                if name == "app.db-wal" && !source.try_exists().map_err(|_| ())? {
                    continue;
                }
                let meta = fs::symlink_metadata(&source).map_err(|_| ())?;
                if !meta.is_file()
                    || !owned(&meta)
                    || meta.nlink() != 1
                    || meta.len() > 32 * 1024 * 1024
                {
                    return Err(());
                }
                fs::copy(source, checkpoint.join(name)).map_err(|_| ())?;
            }
            require("recover")?;
            if count() != attempts || !state.chat_idle() || state.snapshot()["running"] != true {
                return Err(());
            }
            if phase != "terminal" {
                require("complete")?;
                if count() != attempts + 1 || !state.chat_idle() {
                    return Err(());
                }
            }
            return Ok(1);
        }
        _ => return Err(()),
    }
    Ok(0)
}
