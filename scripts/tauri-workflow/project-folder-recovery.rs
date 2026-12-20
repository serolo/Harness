// Appended to a temporary verification build. Never publish comparison results.
use std::sync::atomic::AtomicBool;
static OMIT_ONCE: AtomicBool = AtomicBool::new(false);

// Fault only the comparison's view, after the real sidecar returned both rows.
// The original reader and the independent SQLite probe must still see both.
fn observed_rows(mut list: Value) -> Check<Value> {
    if OMIT_ONCE.load(Ordering::SeqCst) {
        let rows = list.as_array_mut().ok_or(())?;
        if rows.len() != 2 || !rows.iter().any(|r| r["id"] == "dev-workspace") {
            return Err(());
        }
        rows.retain(|r| r["location"] != "project");
        if rows.len() != 1 {
            return Err(());
        }
        OMIT_ONCE.store(false, Ordering::SeqCst);
    }
    Ok(list)
}

fn recovery(app: &AppHandle, state: &ManagedDevShell, token: &Admission) -> Check<usize> {
    let root = token.root()?;
    let control = root.join("control");
    let phase = fs::read_to_string(control.join("folder.phase")).map_err(|_| ())?;
    let require = |step: &str| {
        if probe(app, step)? == 1 {
            Ok(())
        } else {
            Err(())
        }
    };
    let marker = |name: &str| {
        let path = control.join(name);
        let deadline = Instant::now() + Duration::from_secs(5);
        // The path can become visible just before the one-byte write.
        while !path.try_exists().map_err(|_| ())?
            || fs::symlink_metadata(&path).map_err(|_| ())?.len() == 0
        {
            if Instant::now() >= deadline {
                return Err(());
            }
            thread::sleep(Duration::from_millis(15));
        }
        let meta = fs::symlink_metadata(&path).map_err(|_| ())?;
        if !meta.is_file()
            || !owned(&meta)
            || meta.nlink() != 1
            || meta.len() != 1
            || fs::read(path).map_err(|_| ())? != b"1"
        {
            return Err(());
        }
        Ok(())
    };
    require("workspace")?;
    if matches!(
        phase.as_str(),
        "lifecycle" | "dirty" | "race" | "restore-race"
    ) {
        if compare_folder(app, state, false)? != "both" {
            return Err(());
        }
        if phase == "race" || phase == "restore-race" {
            marker("rival-denied")?;
        }
        if phase == "dirty" {
            require("folder-dirty")?;
        }
        return Ok(0);
    }
    if phase == "hidden" {
        require("branch")?;
        for fault in [
            "folder-hide-project",
            "folder-hide-worktree",
            "folder-hide-both",
        ] {
            require(fault)?;
            if probe(app, "location")? != 253 {
                return Err(());
            }
        }
        return Ok(0);
    }
    if phase == "missing" {
        OMIT_ONCE.store(true, Ordering::SeqCst);
        if compare_folder(app, state, false).is_ok() || OMIT_ONCE.load(Ordering::SeqCst) {
            return Err(());
        }
        let active = folder_row(app, state, false)?;
        let id = active["id"].as_str().ok_or(())?;
        require(&format!("folder-selected:{id}"))?;
        if state.project_folder_evidence(id) != Some([1, 1, 0, 0, 0, 0]) {
            return Err(());
        }
        return Ok(0);
    }
    if phase == "busy" {
        require("folder-chat")?;
        require("chat")?;
        let feed = state.chat_feed("main").ok_or(())?;
        let (tabs, empty) = state.ordinary_chat_proof(app, feed).map_err(|_| ())?;
        if tabs.as_array().is_none_or(|rows| rows.len() != 1)
            || tabs[0]["label"] != "Untitled"
            || empty["turns"] != json!([])
            || !state.chat_idle()
            || state.chat_frame_counts() != [0; 4]
        {
            return Err(());
        }
        require("preview-reply")?;
        if state.chat_idle() {
            return Err(());
        }
        require("folder-duplicate")?;
        marker("busy-denied")?;
        require("folder-close")?;
        require("chat-submit")?;
        let saved = state.ordinary_chat_proof(app, feed).map_err(|_| ())?;
        if !state.chat_idle()
            || state.chat_frame_counts() != [1, 4, 1, 1]
            || !saved_chat(&saved.0, &saved.1, &tabs[0]["id"])
        {
            return Err(());
        }
        app.get_webview_window("main")
            .ok_or(())?
            .eval("window.location.reload()")
            .map_err(|_| ())?;
        require("chat-restored")?;
        let next = state.chat_feed("main").ok_or(())?;
        if next == feed
            || state.require_chat_feed("main", feed).is_ok()
            || state.ordinary_chat_proof(app, next).map_err(|_| ())? != saved
            || !state.chat_idle()
            || state.chat_frame_counts() != [1, 4, 1, 1]
        {
            return Err(());
        }
        return Ok(0);
    }
    if phase == "cancel" || phase == "reload" {
        let feed = state.chat_feed("main").ok_or(())?;
        require("crash-folder-create")?;
        marker("transaction-open")?;
        if phase == "reload" {
            app.get_webview_window("main")
                .ok_or(())?
                .eval("window.location.reload()")
                .map_err(|_| ())?;
        } else {
            require("folder-cancel")?;
        }
        marker("signal-aborted")?;
        if phase == "reload" {
            require("ready")?;
            if feed == state.chat_feed("main").ok_or(())?
                || state.require_chat_feed("main", feed).is_ok()
            {
                return Err(());
            }
        }
        require("workspace")?;
        return Ok(0);
    }
    if matches!(phase.as_str(), "stale" | "detached" | "registration") {
        require("folder-create")?;
        let original = folder_row(app, state, false)?;
        let id = original["id"].as_str().ok_or(())?;
        require(&format!("crash-folder-archive:{id}"))?;
        marker("stale-refused")?;
        require(&format!("folder-rested:{id}"))?;
        if folder_row(app, state, false)? != original
            || state.project_folder_evidence(id) != Some([1, 1, 0, 0, 0, 0])
        {
            return Err(());
        }
        return Ok(0);
    }
    if phase == "duplicate" {
        require("folder-create")?;
        let original = folder_row(app, state, false)?;
        require("folder-duplicate")?;
        marker("folder-conflict")?;
        if folder_row(app, state, false)? != original {
            return Err(());
        }
        return Ok(0);
    }
    let (action, when) = phase.split_once('-').ok_or(())?;
    let archived = match action {
        "create" => {
            require("crash-folder-create")?;
            false
        }
        "archive" | "restore" => {
            require("folder-create")?;
            let active = folder_row(app, state, false)?;
            let id = active["id"].as_str().ok_or(())?;
            if action == "archive" {
                require(&format!("crash-folder-archive:{id}"))?;
                when == "after"
            } else {
                require(&format!("folder-archive:{id}"))?;
                if folder_row(app, state, true)?["id"] != id {
                    return Err(());
                }
                require(&format!("crash-folder-restore:{id}"))?;
                when == "before"
            }
        }
        _ => return Err(()),
    };
    let deadline = Instant::now() + Duration::from_secs(6);
    while state.snapshot()["running"] != false {
        if Instant::now() >= deadline {
            return Err(());
        }
        thread::sleep(Duration::from_millis(15));
    }
    if state.snapshot()["restartCount"] != 0 {
        return Err(());
    }
    // No writer at either source. Copy the WAL as well as the main file.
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
        if !meta.is_file() || !owned(&meta) || meta.nlink() != 1 || meta.len() > 32 * 1024 * 1024 {
            return Err(());
        }
        fs::copy(source, checkpoint.join(name)).map_err(|_| ())?;
    }
    let rows = state
        .request(
            app,
            "main",
            "workspace:list",
            json!({"projectId":"dev-project","includeArchived":true}),
        )
        .map_err(|_| ())?;
    if phase == "create-before" {
        if rows
            .as_array()
            .is_none_or(|r| r.len() != 1 || r[0]["id"] != "dev-workspace")
        {
            return Err(());
        }
    } else {
        folder_row(app, state, archived)?;
    }
    if state.snapshot()["restartCount"] != 1 || state.snapshot()["running"] != true {
        return Err(());
    }
    Ok(1)
}
