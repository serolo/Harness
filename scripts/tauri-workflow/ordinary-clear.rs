// This unit is appended only to the private build. Count real admitted writes.
// Capture one spent binding privately for a negative admission check only.
static WRITES: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
static SPENT: std::sync::OnceLock<(String, Value, String)> = std::sync::OnceLock::new();
pub(crate) fn remember_clear(route: &str, arg: &Value, key: &str) {
    WRITES.fetch_add(1, Ordering::AcqRel);
    let _ = SPENT.set((route.into(), arg.clone(), key.into()));
}
fn ordinary_clear(app: &AppHandle, state: &ManagedDevShell, token: &Admission) -> Check<usize> {
    let root = token.root()?;
    let phase = fs::read_to_string(root.join("control/clear.phase")).map_err(|_| ())?;
    let require = |step: &str| {
        if probe(app, &format!("proof:{step}:{phase}"))? == 1 {
            Ok(())
        } else {
            Err(())
        }
    };
    let observe = |starts: usize, tabs: usize, turns: usize, writes: usize| {
        let feed = state.chat_feed("main").ok_or(())?;
        let (list, history) = state.ordinary_chat_proof(app, feed).map_err(|_| ())?;
        if !state.chat_idle()
            || state.stream_count.load(Ordering::Acquire) != starts
            || WRITES.load(Ordering::Acquire) != writes
            || list.as_array().ok_or(())?.len() != tabs
            || history.as_object().ok_or(())?.len() != 1
            || history["turns"].as_array().ok_or(())?.len() != turns
        {
            return Err(());
        }
        Ok((list, history["turns"].clone()))
    };
    let reload = || {
        let old = state.chat_feed("main").ok_or(())?;
        app.get_webview_window("main")
            .ok_or(())?
            .eval("window.location.reload()")
            .map_err(|_| ())?;
        require("reloaded")?;
        if state.require_chat_feed("main", old).is_ok() {
            return Err(());
        }
        Ok(())
    };
    if probe(app, "workspace")? != 1 {
        return Err(());
    }
    require("empty")?;
    let first = observe(0, 1, 0, 0)?.0[0]["id"].clone();
    require("seed")?;
    let (one, alpha) = observe(1, 1, 1, 0)?;
    if one[0]["id"] != first
        || alpha[0]["contextId"] != first
        || alpha[0]["status"] != "interrupted"
    {
        return Err(());
    }
    match phase.as_str() {
        "reload" => {
            require("open")?;
            reload()?;
            if observe(1, 1, 1, 0)? != (one.clone(), alpha) {
                return Err(());
            }
            require("context")?;
            if observe(1, 1, 0, 1)?.0 != one {
                return Err(());
            }
            reload()?;
            if observe(1, 1, 0, 1)?.0 != one {
                return Err(());
            }
            return Ok(0);
        }
        "detached" => {
            require("detach")?;
            let replaced = observe(1, 1, 0, 0)?.0;
            require("workspace")?;
            if replaced[0]["id"] == first || observe(1, 1, 0, 1)?.0 != replaced {
                return Err(());
            }
            return Ok(0);
        }
        "bounds" => {
            for i in 2..=8 {
                require(&format!("add{i}"))?;
                observe(1, i, 1, 0)?;
            }
            require("owner")?;
            let all = observe(1, 8, 1, 0)?.0;
            require("context")?;
            if observe(1, 8, 0, 1)?.0 != all {
                return Err(());
            }
            require("close")?;
            if observe(1, 7, 0, 1)?.0.as_array().ok_or(())?[..] != all.as_array().ok_or(())?[1..] {
                return Err(());
            }
            return Ok(0);
        }
        "shutdown" => {
            require("context")?;
            observe(1, 1, 0, 1)?;
            require("shutdown")?;
            if state.chat_idle() || state.stream_count.load(Ordering::Acquire) != 2 {
                return Err(());
            }
            return Ok(0);
        }
        _ => {}
    }
    require("add2")?;
    if phase == "exercise" {
        require("rename")?
    }
    require("second")?;
    let (tabs, both) = observe(2, 2, 2, 0)?;
    if tabs[0] != one[0]
        || both[0] != alpha[0]
        || both[1]["contextId"] != tabs[1]["id"]
        || both[1]["status"] != "interrupted"
    {
        return Err(());
    }
    require("owner")?;
    if phase == "exercise" {
        require("cancel")?;
        if observe(2, 2, 2, 0)? != (tabs.clone(), both.clone()) {
            return Err(());
        }
        require("context")?;
        let (same, survivors) = observe(2, 2, 1, 1)?;
        if same != tabs || survivors[0] != both[1] {
            return Err(());
        }
        let (route, payload, key) = SPENT.get().ok_or(())?;
        if route != "chat:clearContext"
            || payload["contextId"] != first
            || state
                .ordinary_chat_ticket("main", route, payload, Some(key))
                .is_some()
        {
            return Err(());
        }
        require("sibling")?;
        let (same, next) = observe(3, 2, 2, 1)?;
        if same != tabs
            || next[0] != both[1]
            || next[1]["idx"] != 2
            || next[1]["contextId"] != tabs[1]["id"]
        {
            return Err(());
        }
        require("add3")?;
        require("third")?;
        observe(4, 3, 3, 1)?;
        require("detach")?;
        if observe(4, 2, 2, 1)? != (tabs.clone(), next) {
            return Err(());
        }
        require("fresh")?;
        let (renamed, added) = observe(5, 2, 3, 1)?;
        if renamed[0]["id"] != first
            || renamed[0]["label"] != "Fresh"
            || added[2]["idx"] != 4
            || added[2]["contextId"] != first
        {
            return Err(());
        }
        require("resume")?;
        let (prior, latest) = observe(6, 2, 4, 1)?;
        if prior != renamed || latest[3]["idx"] != 5 || latest[3]["contextId"] != first {
            return Err(());
        }
        require("workspace")?;
        if observe(6, 2, 0, 2)?.0 != prior {
            return Err(());
        }
        reload()?;
        if observe(6, 2, 0, 2)?.0 != prior {
            return Err(());
        }
        require("final")?;
        let (same, last) = observe(7, 2, 1, 2)?;
        if same != prior || last[0]["idx"] != 6 || last[0]["contextId"] != tabs[1]["id"] {
            return Err(());
        }
        return Ok(0);
    }
    let (scope, point) = phase.split_once('-').ok_or(())?;
    let ack = point == "ack";
    let dialog = point == "dialog";
    if ack {
        BREAK_AFTER_ACK.set(root.clone()).map_err(|_| ())?
    }
    if dialog {
        require("open")?;
        kill_and_copy(state, &root)?
    }
    require("fault")?;
    if !dialog && !ack {
        copy_clear_barrier(&root)?
    }
    let writes = usize::from(!dialog);
    if state.snapshot()["running"] != ack
        || state.snapshot()["restartCount"] != usize::from(ack)
        || WRITES.load(Ordering::Acquire) != writes
    {
        return Err(());
    }
    require("recover")?;
    let committed = point == "after" || ack;
    let expected = if !committed {
        both
    } else if scope == "context" {
        json!([both[1]])
    } else {
        json!([])
    };
    let saved = observe(2, 2, expected.as_array().ok_or(())?.len(), writes)?;
    if state.snapshot()["restartCount"] != 1
        || state.snapshot()["running"] != true
        || saved != (tabs, expected)
    {
        return Err(());
    }
    Ok(1)
}

static BREAK_AFTER_ACK: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
pub(crate) fn clear_before_list(state: &ManagedDevShell) -> Check<()> {
    if let Some(root) = BREAK_AFTER_ACK.get() {
        if state.snapshot()["restartCount"] == 0 {
            if WRITES.load(Ordering::Acquire) != 1 {
                return Err(());
            }
            kill_and_copy(state, root)?;
        }
    }
    Ok(())
}
fn kill_and_copy(state: &ManagedDevShell, root: &std::path::Path) -> Check<()> {
    if !state.chat_idle() || !state.force_crash_for_smoke() {
        return Err(());
    }
    let deadline = Instant::now() + Duration::from_secs(3);
    while state.snapshot()["running"] != false {
        if Instant::now() > deadline {
            return Err(());
        }
        thread::sleep(Duration::from_millis(5));
    }
    copy_clear_barrier(root)
}

fn copy_clear_barrier(root: &std::path::Path) -> Check<()> {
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
