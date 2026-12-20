// Included in the private, single-launch verifier only. Observe authenticated
// frames after the real feed/ownership checks and before renderer dispatch.
static CHAT_TRACE: std::sync::Mutex<Vec<(String, u8)>> = std::sync::Mutex::new(Vec::new());
pub(crate) fn mixed_event(request: &str, event: u8) {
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

fn check_mixed_status(phase: &str) -> Check<()> {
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
    if owners.len() != if phase.starts_with("stop-") { 3 } else { 2 }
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
    if owners
        .iter()
        .enumerate()
        .any(|(i, id)| owners[..i].contains(id))
    {
        return Err(());
    }
    let order = match phase {
        "ab" | "pending" | "source" | "late" | "close-a" | "force-a" | "stream" => {
            vec![owners[0], owners[1]]
        }
        "ba" | "siblings" | "reverse" | "close-b" | "force-b" => vec![owners[1], owners[0]],
        "stop-a" => vec![owners[0], owners[2], owners[1]],
        "stop-b" => vec![owners[1], owners[2], owners[0]],
        "together" if terminals[0] == owners[1] => vec![owners[1], owners[0]],
        "together" => vec![owners[0], owners[1]],
        _ => return Err(()),
    };
    // A manual Resume needs a committed interruption. The surviving
    // sibling remains at its first fragment while the follow-up runs.
    if phase.starts_with("stop-")
        && !(trace
            .get(5)
            .is_some_and(|(id, event)| *event == 4 && id == order[0])
            && trace
                .get(6)
                .is_some_and(|(id, event)| *event == 2 && id == owners[2]))
    {
        return Err(());
    }
    if terminals != order
        || trace
            .get(0..5)
            .map(|items| items.iter().map(|x| x.1).collect::<Vec<_>>())
            != Some(vec![1, 2, 3, 2, 3])
        || trace[2].0 != owners[0]
        || trace[4].0 != owners[1]
    {
        return Err(());
    }
    for (i, owner) in owners.iter().enumerate() {
        let job = trace
            .iter()
            .filter(|(id, kind)| id == owner && (2..=4).contains(kind))
            .map(|x| x.1)
            .collect::<Vec<_>>();
        if matches!(
            (phase, i),
            ("stop-a" | "close-a" | "force-a", 0) | ("force-b" | "close-b" | "stop-b", 1)
        ) {
            if job != [2, 3, 4] {
                return Err(());
            }
        } else if job != [2, 3, 3, 3, 3, 4] {
            return Err(());
        }
    }
    Ok(())
}

// A committed admission can publish working, then crash before started.
// Bind even those requests to the context authorized at native dispatch.
static DISPATCHES: std::sync::Mutex<Vec<(String, String)>> = std::sync::Mutex::new(Vec::new());
pub(crate) fn mixed_dispatch(id: &str, context: &str) {
    if let Ok(mut dispatched) = DISPATCHES.lock() {
        if dispatched.len() < 16 {
            dispatched.push((id.to_owned(), context.to_owned()));
        }
    }
}

fn check_crash_prefix(phase: &str, a: &str, b: &str) -> Check<()> {
    let dispatched = DISPATCHES.lock().map_err(|_| ())?;
    let trace = CHAT_TRACE.lock().map_err(|_| ())?;
    let owners = [a, b];
    let count = if phase.starts_with("admit1") { 1 } else { 2 };
    if a == b
        || a.is_empty()
        || b.is_empty()
        || dispatched.len() != count
        || dispatched.iter().enumerate().any(|(index, (id, context))| {
            id.is_empty() || context != owners[index] || (index > 0 && id == &dispatched[0].0)
        })
    {
        return Err(());
    }
    // Only the last terminal commit publishes attention. The terminal
    // barrier itself is still before delivery of that owner's turn_end.
    let expected = match phase {
        "admit1-before" => 0,
        "admit1-after" => 1,
        "admit2-before" | "admit2-after" | "capture-during" | "capture-after" => 3,
        "stream" => 5,
        "finish1-before" | "finish1-after" => 8,
        "finish2-before" => 12,
        "finish2-after" => 13,
        _ => return Err(()),
    };
    let timeline = [
        (0, 1),
        (0, 2),
        (0, 3),
        (1, 2),
        (1, 3),
        (0, 3),
        (0, 3),
        (0, 3),
        (0, 4),
        (1, 3),
        (1, 3),
        (1, 3),
        (1, 5),
    ];
    if trace.len() != expected
        || trace
            .iter()
            .zip(timeline)
            .any(|((id, event), (owner, code))| *event != code || id != &dispatched[owner].0)
    {
        return Err(());
    }
    Ok(())
}

fn ordinary_mixed(app: &AppHandle, state: &ManagedDevShell, token: &Admission) -> Check<usize> {
    let root = token.root()?;
    let control = root.join("control");
    let phase = fs::read_to_string(control.join("mixed.phase")).map_err(|_| ())?;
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
            .map_err(|_| ())
            .map(|_| ())
    };
    let count = || state.stream_count.load(Ordering::Acquire);
    let observe = |starts: usize, n: usize, turns: usize| {
        let feed = state.chat_feed("main").ok_or(())?;
        let (tabs, h) = state.ordinary_chat_proof(app, feed).map_err(|_| ())?;
        if !state.chat_idle()
            || count() != starts
            || tabs.as_array().ok_or(())?.len() != n
            || h.as_object().ok_or(())?.len() != 1
            || h["turns"].as_array().ok_or(())?.len() != turns
            || h["turns"]
                .as_array()
                .ok_or(())?
                .iter()
                .filter(|t| t["idx"] != 0)
                .any(|t| {
                    ["harness", "sessionId", "model"]
                        .iter()
                        .any(|key| !t.get(key).is_some_and(Value::is_null))
                })
        {
            return Err(());
        }
        Ok((tabs, h["turns"].clone()))
    };
    if probe(app, "workspace")? != 1 {
        return Err(());
    }
    require("empty")?;
    observe(0, 1, 0)?;
    require("example")?;
    require("fork")?;
    let (initial, source) = observe(0, 3, 1)?;
    if initial[2]["forkSession"] != true
        || initial[2]["initialSessionId"] != source[0]["sessionId"]
        || !source[0]["sessionId"].is_string()
    {
        return Err(());
    }
    require("seed")?;
    require("extra")?;
    let setup = if phase == "siblings" {
        require("sibling")?;
        2
    } else {
        1
    };
    let (tabs, history) = observe(setup, 4, setup + 1)?;
    if history[0] != source[0]
        || history[1]["status"] != "completed"
        || tabs[2]["id"] != initial[2]["id"]
        || tabs[2]["forkSession"] != false
        || tabs[3]["forkSession"] != (phase == "pending")
    {
        return Err(());
    }
    let a = tabs[0]["id"].as_str().ok_or(())?;
    let b = tabs[2]["id"].as_str().ok_or(())?;
    if a == b {
        return Err(());
    }
    if phase == "siblings" {
        let other = tabs[3]["id"].as_str().ok_or(())?;
        if other == b || history[2]["status"] != "completed" {
            return Err(());
        }
        check_contexts(&[b, other])?;
    } else {
        check_contexts(&[b])?;
    }
    copy_mixed_snapshot(&root, "seed")?;
    if phase == "source" {
        require("clear-source")?;
        let (_, cleared) = observe(1, 4, 1)?;
        if cleared[0] != history[1] {
            return Err(());
        }
    }
    reset_interval()?;
    release("armed")?;
    let feed = state.chat_feed("main").ok_or(())?;
    let reversed = phase == "ba" || phase == "siblings";
    let order = if reversed { [b, a] } else { [a, b] };
    require(if reversed { "bravo" } else { "alpha" })?;
    if phase == "pending" || phase == "siblings" {
        require(if phase == "siblings" {
            "offered"
        } else {
            "first-offered"
        })?;
        if count() != setup + 1 {
            return Err(());
        }
    }
    let attempts = if phase.starts_with("admit1") {
        1
    } else {
        require(if reversed { "alpha" } else { "bravo" })?;
        2
    };
    let admission = phase.starts_with("admit") || phase.starts_with("capture");
    if !admission {
        require("both")?;
        require("third")?;
        require("back")?;
        if count() != setup + 2 || state.chat_idle() {
            return Err(());
        }
        check_contexts(&order)?;
        overlap()?;
        copy_mixed_snapshot(&root, "live")?;
    }
    let mut restarts = 0;
    let mut resumed = false;
    if phase == "shutdown" {
        return Ok(0);
    }
    if phase == "reload" {
        app.get_webview_window("main")
            .ok_or(())?
            .eval("window.location.reload()")
            .map_err(|_| ())?;
        require("reloaded")?;
        require("after-a")?;
        require("after-b")?;
        if state.require_chat_feed("main", feed).is_ok() {
            return Err(());
        }
        observe(3, 4, 4)?;
        return Ok(0);
    }
    if admission || phase.starts_with("finish") || phase == "stream" {
        if phase == "stream" && !state.force_crash_for_smoke() {
            return Err(());
        }
        if phase.starts_with("finish") {
            release("release-a")?;
            if phase.starts_with("finish2") {
                require("completed-a")?;
                release("release-b")?;
            }
        }
        require("fault")?;
        if state.snapshot()["running"] != false
            || state.snapshot()["restartCount"] != 0
            || count() != 1 + attempts
        {
            return Err(());
        }
        check_crash_prefix(&phase, a, b)?;
        copy_mixed_snapshot(&root, "barrier")?;
        require("recover")?;
        require("after-a")?;
        require("after-b")?;
        if state.snapshot()["running"] != true
            || state.snapshot()["restartCount"] != 1
            || count() != 1 + attempts
            || !state.chat_idle()
        {
            return Err(());
        }
        if phase == "capture-during" {
            // The admission committed but the handle update rolled back.
            // Offer recovery only after the ordinary owner has settled.
            observe(3, 4, 4)?;
            copy_mixed_snapshot(&root, "reconciled")?;
            reset_interval()?;
            require("again")?;
            require("missing")?;
            check_contexts(&[a])?;
            release("release-a")?;
            wait_for_trace(6)?;
            require("rebuild")?;
            check_contexts(&[a, b])?;
            release("release-b")?;
            require("rebuilt")?;
            observe(5, 4, 6)?;
            check_exclusive_recovery()?;
        }
        if phase != "stream" {
            return Ok(1);
        }
        restarts = 1;
        reset_interval()?;
        require("resume-a")?;
        require("resume-b")?;
        check_contexts(&[a, b])?;
        overlap()?;
        copy_mixed_snapshot(&root, "resumed")?;
    }
    let mut removed = None;
    match phase.as_str() {
        "ab" | "ba" | "pending" | "stream" | "reverse" | "siblings" | "source" => {
            let reverse = phase == "reverse";
            release(if reverse { "release-b" } else { "release-a" })?;
            require(if reverse {
                "completed-b"
            } else {
                "completed-a"
            })?;
            if state.chat_idle() {
                return Err(());
            }
            release(if reverse { "release-a" } else { "release-b" })?;
            require(if reverse {
                "completed-a"
            } else {
                "completed-b"
            })?;
        }
        "together" => {
            release("release-both")?;
            require("completed-a")?;
            require("completed-b")?;
        }
        "stop-a" | "stop-b" | "force-a" | "force-b" => {
            let child = phase.ends_with("-b");
            resumed = phase.starts_with("stop-");
            require(if resumed { "stop" } else { "force" })?;
            if resumed {
                require(if child { "resume-b" } else { "resume-a" })?;
                check_contexts(&[a, b, if child { b } else { a }])?;
                release(if child { "release-b" } else { "release-a" })?;
                require(if child { "completed-b" } else { "completed-a" })?;
            }
            if state.chat_idle() {
                return Err(());
            }
            release(if child { "release-a" } else { "release-b" })?;
            require(if child { "completed-a" } else { "completed-b" })?;
        }
        "close-a" | "close-b" | "late" => {
            require("cancel")?;
            overlap()?;
            require("open-close")?;
            let ordinary = phase == "close-a";
            removed = Some(if ordinary { 0 } else { 2 });
            if phase == "late" {
                // Keep the confirmation open through both natural commits.
                release("release-a")?;
                wait_for_trace(4)?;
                release("release-b")?;
                wait_for_trace(6)?;
            }
            require("confirm")?;
            if phase != "late" {
                if state.chat_idle() {
                    return Err(());
                }
                release(if ordinary { "release-b" } else { "release-a" })?;
            }
            require(if ordinary {
                "completed-b"
            } else {
                "completed-a"
            })?;
        }
        _ => return Err(()),
    }
    require("draft")?;
    check_mixed_status(&phase)?;
    let starts = setup + 2 + usize::from(resumed) + 2 * restarts;
    let hidden = match removed {
        Some(0) => 1,
        Some(_) => 2,
        None if phase == "source" => 1,
        None => 0,
    };
    let (final_tabs, final_history) = observe(
        starts,
        4 - usize::from(removed.is_some()),
        starts + 1 - hidden,
    )?;
    if final_history[0] != history[usize::from(phase == "source")] {
        return Err(());
    }
    for (new, old) in (0..4).filter(|&i| Some(i) != removed).enumerate() {
        if final_tabs[new]["id"] != tabs[old]["id"] {
            return Err(());
        }
    }
    Ok(restarts)
}

// Per-run identities stay entirely in this private verifier. Join authenticated
// request ids to actual contexts before accepting either stream sequence.
static STARTS: std::sync::Mutex<Vec<(String, String)>> = std::sync::Mutex::new(Vec::new());
pub(crate) fn mixed_frame(id: &str, context: &str, event: u8) {
    if !DISPATCHES.lock().is_ok_and(|owners| {
        owners
            .iter()
            .any(|(request, owner)| request == id && owner == context)
    }) {
        mixed_event(id, 0);
        return;
    }
    if event == 2 {
        if let Ok(mut owners) = STARTS.lock() {
            if owners.len() < 16 {
                owners.push((id.to_owned(), context.to_owned()));
            }
        }
    }
    mixed_event(id, event);
}
fn check_contexts(expected: &[&str]) -> Check<()> {
    let owners = STARTS.lock().map_err(|_| ())?;
    let trace = CHAT_TRACE.lock().map_err(|_| ())?;
    let actual = trace
        .iter()
        .filter(|(_, event)| *event == 2)
        .map(|(id, _)| id.as_str())
        .collect::<Vec<_>>();
    if owners.len() != expected.len()
        || actual.len() != expected.len()
        || owners
            .iter()
            .enumerate()
            .any(|(i, (id, c))| c != expected[i] || id != actual[i])
    {
        return Err(());
    }
    Ok(())
}
fn reset_interval() -> Check<()> {
    DISPATCHES.lock().map_err(|_| ())?.clear();
    STARTS.lock().map_err(|_| ())?.clear();
    CHAT_TRACE.lock().map_err(|_| ())?.clear();
    Ok(())
}
fn check_exclusive_recovery() -> Check<()> {
    let trace = CHAT_TRACE.lock().map_err(|_| ())?;
    let expected = [1, 2, 3, 3, 3, 3, 5, 4, 6];
    if trace.len() != 2 * expected.len() || trace[0].0 == trace[expected.len()].0 {
        return Err(());
    }
    for interval in trace.chunks_exact(expected.len()) {
        if interval.iter().map(|(_, code)| *code).ne(expected)
            || interval[..8].iter().any(|(id, _)| *id != interval[0].0)
            || interval[8].0 == interval[0].0
        {
            return Err(());
        }
    }
    Ok(())
}
fn wait_for_trace(code: u8) -> Check<()> {
    let until = Instant::now() + Duration::from_secs(8);
    while Instant::now() < until {
        if CHAT_TRACE
            .lock()
            .map_err(|_| ())?
            .iter()
            .any(|(_, e)| *e == code)
        {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(10));
    }
    Err(())
}
fn copy_mixed_snapshot(root: &std::path::Path, name: &str) -> Check<()> {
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
