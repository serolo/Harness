// Appended only to the private packaged smoke. Never part of the normal
// comparison. Capture the database and WAL while the writer is dead.
fn recovery(app: &AppHandle, state: &ManagedDevShell, token: &Admission) -> Check<usize> {
    let root = token.root()?;
    let control = root.join("control");
    let phase = fs::read_to_string(control.join("chat.phase")).map_err(|_| ())?;
    let require = |step| {
        if probe(app, step)? == 1 {
            Ok(())
        } else {
            Err(())
        }
    };
    require("workspace")?;
    let feed = state.chat_feed("main").ok_or(())?;
    let count = || state.stream_count.load(Ordering::Acquire);
    match phase.as_str() {
        "reload" => {
            require("damage")?;
            if compare_chat(app, state)? != "completed-reloaded" {
                return Err(());
            }
        }
        "visible" | "missing" => {
            // Reuse the real comparison steps against a deliberately damaged
            // view or readback. Neither defect may produce a passing receipt.
            require("damage")?;
            let outcome = compare_chat(app, state);
            let rejected = if phase == "visible" {
                outcome == Ok("broken")
            } else {
                outcome.is_err()
                    && fs::read(control.join("missing-readback")).ok().as_deref() == Some(b"1")
            };
            if !rejected || count() != 1 || state.chat_frame_counts() != [1, 4, 1, 1] {
                return Err(());
            }
        }
        "workflow" => {
            require("exercise")?;
            if count() != 4 {
                return Err(());
            }
            app.get_webview_window("main")
                .ok_or(())?
                .eval("window.location.reload()")
                .map_err(|_| ())?;
            require("after-exercise")?;
            if state.require_chat_feed("main", feed).is_ok() || count() != 6 {
                return Err(());
            }
        }
        "checkout" => {
            require("revoke")?;
            if count() != 1 || !state.chat_idle() {
                return Err(());
            }
        }
        "before" | "started" | "delta" | "terminal" => {
            require("fault")?;
            if state.snapshot()["running"] != false
                || count() != 1
                || state.snapshot()["restartCount"] != 0
            {
                return Err(());
            }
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
            if count() != 2 || !state.chat_idle() || state.snapshot()["running"] != true {
                return Err(());
            }
            return Ok(1);
        }
        _ => return Err(()),
    }
    Ok(0)
}
