// Compiled into a throwaway arm64 build only. Inspect the application's own
// list/history receipts. The driver cannot issue IPC or mint a new permission.
fn ordinary_tabs(app: &AppHandle, state: &ManagedDevShell, token: &Admission) -> Check<usize> {
    let root = token.root()?;
    let control = root.join("control");
    let phase = fs::read_to_string(control.join("tabs.phase")).map_err(|_| ())?;
    let require = |step: &str| {
        if probe(app, &format!("proof:{step}:{phase}"))? == 1 {
            Ok(())
        } else {
            Err(())
        }
    };
    let observe = |count: usize, tabs: usize, turns: usize| {
        let feed = state.chat_feed("main").ok_or(())?;
        let (list, history) = state.ordinary_chat_proof(app, feed).map_err(|_| ())?;
        if !state.chat_idle()
            || state.stream_count.load(Ordering::Acquire) != count
            || list.as_array().ok_or(())?.len() != tabs
            || history.as_object().ok_or(())?.len() != 1
            || history["turns"].as_array().ok_or(())?.len() != turns
        {
            return Err(());
        }
        Ok((list, history))
    };
    if probe(app, "workspace")? != 1 {
        return Err(());
    }
    require("empty")?;
    let initial = observe(0, 1, 0)?.0[0]["id"].clone();
    if !initial.is_string() {
        return Err(());
    }
    if phase == "bounds" {
        for n in 2..=8 {
            require(&format!("add{n}"))?;
            observe(0, n, 0)?;
        }
        require("limit")?;
        let mut ids = observe(0, 8, 0)?.0.as_array().ok_or(())?.clone();
        let original = ids.clone();
        for i in [3, 6, 0, 0, 0, 0, 0, 0] {
            require(&format!("remove{}-{i}", ids.len()))?;
            ids.remove(i);
            let actual = observe(0, ids.len().max(1), 0)?.0;
            if ids.is_empty() {
                if original.iter().any(|t| t["id"] == actual[0]["id"]) {
                    return Err(());
                }
            } else if actual != json!(ids) {
                return Err(());
            }
        }
        return Ok(0);
    }
    require("seed")?;
    let (first, history) = observe(1, 1, 1)?;
    if first[0]["id"] != initial
        || history["turns"][0]["contextId"] != initial
        || history["turns"][0]["status"] != "interrupted"
    {
        return Err(());
    }
    let mut sibling = Value::Null;
    if !phase.starts_with("last-")
        && !phase.starts_with("create-")
        && !phase.starts_with("rename-")
        && phase != "active"
    {
        require("new")?;
        let (tabs, saved) = observe(1, 2, 1)?;
        sibling = tabs[1]["id"].clone();
        if tabs[0] != first[0] || sibling == initial || !sibling.is_string() || saved != history {
            return Err(());
        }
    }
    let attempts = match phase.as_str() {
        "exercise" => {
            require("rename")?;
            let (before, saved) = observe(1, 2, 1)?;
            if before[1]["id"] != sibling || before[1]["label"] != "Custom" || saved != history {
                return Err(());
            }
            require("switch")?;
            require("force")?;
            require("complete")?;
            let (both, interleaved) = observe(4, 2, 4)?;
            if before != both {
                return Err(());
            }
            let turns = &interleaved["turns"];
            for (i, (owner, status)) in [
                (&initial, "interrupted"),
                (&sibling, "interrupted"),
                (&initial, "interrupted"),
                (&initial, "completed"),
            ]
            .into_iter()
            .enumerate()
            {
                if turns[i]["contextId"] != *owner
                    || turns[i]["status"] != status
                    || turns[i]["idx"] != i
                {
                    return Err(());
                }
            }
            let feed = state.chat_feed("main").ok_or(())?;
            app.get_webview_window("main")
                .ok_or(())?
                .eval("window.location.reload()")
                .map_err(|_| ())?;
            require("reloaded")?;
            if state.require_chat_feed("main", feed).is_ok()
                || observe(4, 2, 4)? != (both, interleaved.clone())
            {
                return Err(());
            }
            require("detach")?;
            let (one, visible) = observe(4, 1, 1)?;
            if one[0] != before[1] || visible["turns"][0] != turns[1] {
                return Err(());
            }
            require("next")?;
            let (_, final_read) = observe(5, 1, 2)?;
            if final_read["turns"][1]["idx"] != 4 || final_read["turns"][1]["contextId"] != sibling
            {
                return Err(());
            }
            return Ok(0);
        }
        "active" | "background" => {
            require("active")?;
            let replacement = observe(2, 1, 0)?.0;
            if replacement[0]["id"] == initial
                || phase == "background" && replacement[0]["id"] != sibling
            {
                return Err(());
            }
            return Ok(0);
        }
        "shutdown" => {
            require("shutdown")?;
            if state.stream_count.load(Ordering::Acquire) != 2 || state.chat_idle() {
                return Err(());
            }
            return Ok(0);
        }
        "resume" => {
            require("second")?;
            observe(2, 2, 2)?;
            3
        }
        "post-frame" => {
            BREAK_AFTER_FRAME.set(root.clone()).map_err(|_| ())?;
            2
        }
        "send" | "active-terminal" => 2,
        "create-before" | "create-after" | "rename-before" | "rename-after" | "close-before"
        | "close-after" | "last-before" | "last-detached" | "last-after" => 1,
        _ => return Err(()),
    };
    require("fault")?;
    let restarted = phase == "post-frame";
    if state.snapshot()["running"] != restarted
        || state.stream_count.load(Ordering::Acquire) != attempts
        || state.snapshot()["restartCount"] != usize::from(restarted)
    {
        return Err(());
    }
    if phase != "post-frame" {
        copy_tabs_barrier(&root)?;
    }
    require("recover")?;
    let replaced = matches!(phase.as_str(), "close-after" | "last-after");
    let two = matches!(
        phase.as_str(),
        "create-after" | "close-before" | "send" | "resume" | "active-terminal" | "post-frame"
    );
    let (list, saved) = observe(
        attempts,
        if two { 2 } else { 1 },
        if replaced { 0 } else { attempts },
    )?;
    if state.snapshot()["running"] != true
        || state.snapshot()["restartCount"] != 1
        || (list[0]["id"] == initial) == replaced
        || (!replaced && saved["turns"][0] != history["turns"][0])
        || (!sibling.is_null() && list[usize::from(two)]["id"] != sibling)
    {
        return Err(());
    }
    Ok(1)
}

// This hook is installed only in the instrumented copy. Arm it after the
// second tab is visible. Wait for the real renderer's post-stream list,
// then stop its first sidecar before acquiring a ticket for that list.
static BREAK_AFTER_FRAME: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
pub(crate) fn tabs_before_list(state: &ManagedDevShell) -> Result<(), ()> {
    let Some(root) = BREAK_AFTER_FRAME.get() else {
        return Ok(());
    };
    if state.snapshot()["restartCount"] != 0 {
        return Ok(());
    }
    if !state.chat_idle()
        || state.chat_frame_counts() != [2, 2, 2, 2]
        || !state.force_crash_for_smoke()
    {
        return Err(());
    }
    let deadline = Instant::now() + Duration::from_secs(3);
    while state.snapshot()["running"] != false {
        if Instant::now() > deadline {
            return Err(());
        }
        thread::sleep(Duration::from_millis(5));
    }
    copy_tabs_barrier(root)
}

fn copy_tabs_barrier(root: &std::path::Path) -> Check<()> {
    let control = root.join("control");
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
        if !meta.is_file() || !owned(&meta) || meta.nlink() != 1 || meta.len() > 32 * 1024 * 1024 {
            return Err(());
        }
        fs::copy(source, checkpoint.join(name)).map_err(|_| ())?;
    }
    Ok(())
}
