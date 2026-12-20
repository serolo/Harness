// This unit is appended only to the private build. Count real admitted writes.
// Capture one spent binding privately for a negative admission check only.
static WRITES: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
static SPENT: std::sync::Mutex<Option<(String, Value, String)>> = std::sync::Mutex::new(None);
pub(crate) fn remember_fork(route: &str, arg: &Value, key: &str) {
    WRITES.fetch_add(1, Ordering::AcqRel);
    *SPENT.lock().unwrap() = Some((route.into(), arg.clone(), key.into()));
}
fn reject_spent(state: &ManagedDevShell, turn: Option<&Value>) -> Check<()> {
    use crate::ordinary_chat::Binding;
    let guard = SPENT.lock().map_err(|_| ())?;
    let (route, arg, key) = guard.as_ref().ok_or(())?;
    let binding = if let Some(id) = turn {
        if route != "chat:contexts:fork"
            || arg != &json!({"workspaceId":"dev-workspace","turnId":id})
        {
            return Err(());
        }
        Binding::Regular(Some(key.as_str()))
    } else {
        if route != "chat:contexts:create" || arg != &json!({"workspaceId":"dev-workspace"}) {
            return Err(());
        }
        Binding::Example(key.as_str())
    };
    if state
        .ordinary_chat_ticket("main", route, arg, binding)
        .is_some()
    {
        return Err(());
    }
    Ok(())
}
fn ordinary_fork(app: &AppHandle, state: &ManagedDevShell, token: &Admission) -> Check<usize> {
    let root = token.root()?;
    let phase = fs::read_to_string(root.join("control/fork.phase")).map_err(|_| ())?;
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

    let mut initial = observe(0, 1, 0, 0)?.0;
    let starts = usize::from(phase == "exercise");
    if starts == 1 {
        require("normal")?;
        initial = observe(1, 1, 1, 0)?.0;
    }
    if phase == "bounds" {
        for i in 2..=6 {
            require(&format!("add{i}"))?;
            initial = observe(0, i, 0, 0)?.0;
        }
    }
    let n = initial.as_array().ok_or(())?.len();
    let mut before = (initial.clone(), json!([]));
    if !phase.starts_with("example-") {
        require("example")?;
        before = observe(starts, n + 1, starts + 1, 1)?;
        if !before
            .0
            .as_array()
            .ok_or(())?
            .starts_with(initial.as_array().ok_or(())?)
            || before.1[starts]["contextId"] != before.0[n]["id"]
            || before.1[starts]["sessionId"].as_str().is_none()
            || before.1[starts]["events"].as_array().ok_or(())?.len() != 5
        {
            return Err(());
        }
        reject_spent(state, None)?;
    }
    if let Some((op, point)) = phase.split_once('-') {
        let writes = if op == "example" { 1 } else { 2 };
        let ack = point == "ack";
        if ack {
            BREAK_AFTER_ACK
                .set((root.clone(), writes))
                .map_err(|_| ())?;
        }
        require("fault")?;
        if !ack {
            copy_fork_barrier(&root)?
        }
        if state.snapshot()["running"] != ack
            || state.snapshot()["restartCount"] != usize::from(ack)
            || WRITES.load(Ordering::Acquire) != writes
        {
            return Err(());
        }
        require("recover")?;
        let committed = point == "after" || ack;
        let count = writes + usize::from(committed);
        let current = observe(0, count, usize::from(count > 1), writes)?;
        if state.snapshot()["running"] != true
            || state.snapshot()["restartCount"] != 1
            || !current
                .0
                .as_array()
                .ok_or(())?
                .starts_with(before.0.as_array().ok_or(())?)
            || (!committed && current != before)
            || (op == "fork" && current.1 != before.1)
        {
            return Err(());
        }
        reject_spent(state, (op == "fork").then_some(&before.1[0]["id"]))?;
        if committed {
            require("restored")?;
        }
        if observe(0, count, usize::from(count > 1), writes)? != current {
            return Err(());
        }
        return Ok(1);
    }
    if starts > 0 {
        require("draft")?;
    }
    require("fork")?;
    let (list, history) = observe(starts, n + 2, starts + 1, 2)?;
    let source = &history[starts];
    if !list
        .as_array()
        .ok_or(())?
        .starts_with(before.0.as_array().ok_or(())?)
        || history != before.1
        || list[n + 1]["forkSession"] != true
        || list[n + 1]["initialSessionId"] != source["sessionId"]
        || list[n + 1]["initialHarness"] != source["harness"]
        || list[n + 1]["initialModel"] != source["model"]
        || list[n + 1]["id"] == list[n]["id"]
    {
        return Err(());
    }
    reject_spent(state, Some(&source["id"]))?;
    match phase.as_str() {
        "exercise" => {
            require("child")?;
            require("parent")?;
            require("rename")?;
            require("cancel")?;
            let mut renamed = list.clone();
            renamed[2]["label"] = json!("Custom");
            if observe(1, 3, 2, 2)? != (renamed, history.clone()) {
                return Err(());
            }
            require("close")?;
            if observe(1, 2, 2, 2)? != before {
                return Err(());
            }
            require("again")?;
            require("sibling")?;
            let both = observe(1, 4, 2, 4)?;
            if both.1 != history
                || both.0[2]["id"] == list[2]["id"]
                || both.0[3]["id"] == both.0[2]["id"]
            {
                return Err(());
            }
            reload()?;
            if observe(1, 4, 2, 4)? != both {
                return Err(());
            }
            reject_spent(state, Some(&source["id"]))?;
            require("clearother")?;
            if observe(1, 4, 1, 4)?.1 != json!([source]) {
                return Err(());
            }
            require("clearsource")?;
            require("orphan")?;
            if observe(1, 4, 0, 4)?.0 != both.0 {
                return Err(());
            }
            require("fresh")?;
            require("resume")?;
            let final_state = observe(3, 4, 2, 4)?;
            if final_state.0 != both.0
                || final_state.1[0]["idx"] != 2
                || final_state.1[1]["idx"] != 3
            {
                return Err(());
            }
        }
        "detached" | "replacement" => {
            require("detach")?;
            let detached = observe(0, 2, 0, 2)?;
            if detached.0 != json!([list[0], list[2]]) {
                return Err(());
            }
            if phase == "detached" {
                reload()?;
                require("whole")?;
                if observe(0, 2, 0, 2)? != detached {
                    return Err(());
                }
                reject_spent(state, Some(&source["id"]))?;
            } else {
                require("only")?;
                require("replace")?;
                let fresh = observe(0, 1, 0, 2)?.0;
                if list
                    .as_array()
                    .ok_or(())?
                    .iter()
                    .any(|t| t["id"] == fresh[0]["id"])
                {
                    return Err(());
                }
            }
        }
        "bounds" => {
            require("limit")?;
            observe(0, 8, 1, 2)?;
        }
        "shutdown" => {
            require("shutdown")?;
            if state.chat_idle() || state.stream_count.load(Ordering::Acquire) != 1 {
                return Err(());
            }
        }
        _ => return Err(()),
    }
    Ok(0)
}
static BREAK_AFTER_ACK: std::sync::OnceLock<(PathBuf, usize)> = std::sync::OnceLock::new();
pub(crate) fn fork_before_list(state: &ManagedDevShell) -> Check<()> {
    if let Some((root, count)) = BREAK_AFTER_ACK.get() {
        if state.snapshot()["restartCount"] == 0 {
            if WRITES.load(Ordering::Acquire) != *count {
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
    copy_fork_barrier(root)
}

fn copy_fork_barrier(root: &std::path::Path) -> Check<()> {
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
