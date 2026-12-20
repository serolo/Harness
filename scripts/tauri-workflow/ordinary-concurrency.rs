// Included in the private, single-launch verifier only. Observe authenticated
// frames after the real feed/ownership checks and before renderer dispatch.
static CHAT_TRACE: std::sync::Mutex<Vec<(String, u8)>> = std::sync::Mutex::new(Vec::new());
pub(crate) fn concurrent_event(request: &str, event: u8) {
    if let Ok(mut trace) = CHAT_TRACE.lock() {
        if trace.len() < 64 {
            trace.push((request.to_owned(), event));
        }
    }
}

fn overlap() -> Check<()> {
    let trace = CHAT_TRACE.lock().map_err(|_| ())?;
    // A has a partial before B starts. Neither job has a terminal receipt.
    if trace.iter().map(|x| x.1).collect::<Vec<_>>() != [1, 2, 3, 2, 3]
        || trace[0].0 != trace[1].0
        || trace[1].0 != trace[2].0
        || trace[3].0 != trace[4].0
        || trace[1].0 == trace[3].0
    {
        return Err(());
    }
    Ok(())
}

fn check_concurrent_status(phase: &str) -> Check<()> {
    let trace = CHAT_TRACE.lock().map_err(|_| ())?;
    let ids = |code| {
        trace
            .iter()
            .filter(|(_, kind)| *kind == code)
            .map(|(id, _)| id.as_str())
            .collect::<Vec<_>>()
    };
    let owners = ids(2);
    let terminals = ids(4);
    // Each public edge precedes the stream frame for the same commit.
    // Counting edges alone would credit attention during a live sibling.
    let [(working, 1), (first, 2), .., (attention, 5), (last, 4), (history, 6)] = trace.as_slice()
    else {
        return Err(());
    };
    if owners.len() != if phase == "stop" { 3 } else { 2 }
        || terminals.len() != owners.len()
        || working != first
        || attention != last
        || owners.contains(&history.as_str())
        || ids(1).len() != 1
        || ids(5).len() != 1
        || ids(6).len() != 1
        || trace.iter().any(|(id, kind)| match kind {
            1..=5 => !owners.contains(&id.as_str()),
            6 => false,
            _ => true,
        })
    {
        return Err(());
    }
    let order = match phase {
        "ab" | "close" => vec![owners[0], owners[1]],
        "ba" | "force" => vec![owners[1], owners[0]],
        "stop" => vec![owners[0], owners[2], owners[1]],
        "together" if terminals[0] == owners[1] => vec![owners[1], owners[0]],
        "together" => vec![owners[0], owners[1]],
        _ => return Err(()),
    };
    if terminals != order {
        return Err(());
    }
    for (i, owner) in owners.iter().enumerate() {
        let job = trace
            .iter()
            .filter(|(id, kind)| id == owner && (2..=4).contains(kind))
            .map(|x| x.1)
            .collect::<Vec<_>>();
        if matches!((phase, i), ("stop" | "close", 0) | ("force", 1)) {
            if job != [2, 3, 4] {
                return Err(());
            }
        } else if job != [2, 3, 3, 3, 3, 4] {
            return Err(());
        }
    }
    Ok(())
}

fn ordinary_concurrency(
    app: &AppHandle,
    state: &ManagedDevShell,
    token: &Admission,
) -> Check<usize> {
    let root = token.root()?;
    let control = root.join("control");
    let phase = fs::read_to_string(control.join("concurrency.phase")).map_err(|_| ())?;
    let require = |step: &str| {
        if probe(app, &format!("proof:{step}:{phase}"))? == 1 {
            Ok(())
        } else {
            Err(())
        }
    };
    let release = |name: &str| {
        fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(control.join(name))
            .map(|_| ())
            .map_err(|_| ())
    };
    let count = |n| state.stream_count.load(Ordering::Acquire) == n;
    if probe(app, "workspace")? != 1 {
        return Err(());
    }
    require("empty")?;
    require("add2")?;
    require("add3")?;
    let feed = state.chat_feed("main").ok_or(())?;
    let (original, history) = state.ordinary_chat_proof(app, feed).map_err(|_| ())?;
    if !state.chat_idle()
        || !count(0)
        || original.as_array().ok_or(())?.len() != 3
        || history != json!({"turns":[]})
    {
        return Err(());
    }
    require("alpha")?;
    let attempts = if phase.starts_with("admit1") {
        1
    } else {
        require("bravo")?;
        2
    };
    if !phase.starts_with("admit") {
        require("both")?;
        require("third")?;
        require("back")?;
        if !count(2) || state.chat_idle() {
            return Err(());
        }
        overlap()?;
        // Both synthetic jobs wait outside any SQLite transaction until
        // the snapshot and actual UI observations have completed.
        copy_concurrent_snapshot(&root, "live")?;
    }
    let recover = || -> Check<usize> {
        require("fault")?;
        if state.snapshot()["running"] != false
            || state.snapshot()["restartCount"] != 0
            || !count(attempts)
        {
            return Err(());
        }
        copy_concurrent_snapshot(&root, "barrier")?;
        require("recover")?;
        require("after-a")?;
        require("after-b")?;
        if state.snapshot()["running"] != true
            || state.snapshot()["restartCount"] != 1
            || !count(attempts)
            || !state.chat_idle()
        {
            return Err(());
        }
        Ok(1)
    };
    match phase.as_str() {
        "shutdown" => return Ok(0),
        "reload" => {
            app.get_webview_window("main")
                .ok_or(())?
                .eval("window.location.reload()")
                .map_err(|_| ())?;
            require("reloaded")?;
            require("after-a")?;
            require("after-b")?;
            if state.require_chat_feed("main", feed).is_ok() || !state.chat_idle() || !count(2) {
                return Err(());
            }
            return Ok(0);
        }
        "stream" => {
            if !state.force_crash_for_smoke() {
                return Err(());
            }
            return recover();
        }
        p if p.starts_with("admit") => return recover(),
        p if p.starts_with("finish") => {
            release("release-0")?;
            if p.starts_with("finish2") {
                require("completed-a")?;
                release("release-1")?;
            }
            return recover();
        }
        "ab" | "ba" => {
            let first = phase == "ab";
            release(if first { "release-0" } else { "release-1" })?;
            require(if first { "completed-a" } else { "completed-b" })?;
            if state.chat_idle() || state.chat_frame_counts() != [2, 5, 1, 1] {
                return Err(());
            }
            release(if first { "release-1" } else { "release-0" })?;
            require(if first { "completed-b" } else { "completed-a" })?;
        }
        "together" => {
            release("release-both")?;
            require("completed-a")?;
            require("completed-b")?;
        }
        "stop" => {
            require("stop")?;
            require("resume")?;
            if !count(3) || state.chat_frame_counts() != [3, 3, 1, 1] {
                return Err(());
            }
            release("release-2")?;
            require("completed-a")?;
            release("release-1")?;
            require("completed-b")?;
        }
        "force" => {
            require("force")?;
            release("release-0")?;
            require("completed-a")?;
        }
        "close" => {
            require("cancel")?;
            overlap()?;
            require("close")?;
            release("release-1")?;
            require("completed-b")?;
        }
        _ => return Err(()),
    }
    require("draft")?;
    check_concurrent_status(&phase)?;
    let (tabs, final_read) = state.ordinary_chat_proof(app, feed).map_err(|_| ())?;
    let removed = usize::from(phase == "close");
    let expected = if phase == "stop" { 3 } else { 2 };
    if !state.chat_idle()
        || !count(expected)
        || tabs.as_array().ok_or(())?.len() != 3 - removed
        || final_read["turns"].as_array().ok_or(())?.len() != expected - removed
    {
        return Err(());
    }
    for i in removed..3 {
        if tabs[i - removed]["id"] != original[i]["id"] {
            return Err(());
        }
    }
    Ok(0)
}
fn copy_concurrent_snapshot(root: &std::path::Path, name: &str) -> Check<()> {
    let control = root.join("control");
    // Copy committed bytes before a new writer can reconcile them.
    let checkpoint = control.join(name);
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
