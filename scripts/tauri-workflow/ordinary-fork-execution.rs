// Private verifier. Only the real renderer initiates successful commands.
fn ordinary_execution(app: &AppHandle, state: &ManagedDevShell, token: &Admission) -> Check<usize> {
    let root = token.root()?;
    let phase = fs::read_to_string(root.join("control/child.phase")).map_err(|_| ())?;
    let require = |step: &str| {
        if probe(app, &format!("proof:{step}:{phase}"))? != 1 {
            return Err(());
        }
        Ok(())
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
    observe(0, 1, 0)?;
    require("example")?;
    if phase == "exercise" {
        require("draft")?;
    }
    require("fork")?;
    let (initial, original) = observe(0, 3, 1)?;
    if initial[2]["forkSession"] != true
        || initial[2]["initialSessionId"] != original[0]["sessionId"]
        || !original[0]["sessionId"].is_string()
    {
        return Err(());
    }
    match phase.as_str() {
        "exercise" => {
            for step in [
                "name", "second", "extra5", "extra6", "extra7", "extra8", "firsttab",
            ] {
                require(step)?;
            }
            let (siblings, h) = observe(0, 8, 1)?;
            if siblings[2]["id"] == siblings[3]["id"]
                || siblings[2]["id"] != initial[2]["id"]
                || h != original
            {
                return Err(());
            }
            for step in ["run", "busy", "halt", "force", "resume-complete", "more"] {
                require(step)?;
            }
            let (first, thread) = observe(4, 8, 5)?;
            if first[2]["forkSession"] != false
                || first[3] != siblings[3]
                || thread[0] != original[0]
                || thread.as_array().ok_or(())?[1..]
                    .iter()
                    .any(|t| t["contextId"] != first[2]["id"])
            {
                return Err(());
            }
            require("run-second")?;
            let pair = observe(5, 8, 6)?;
            if pair.0[3]["forkSession"] != false
                || pair.1[5]["contextId"] != first[3]["id"]
                || !pair
                    .1
                    .as_array()
                    .ok_or(())?
                    .starts_with(thread.as_array().ok_or(())?)
            {
                return Err(());
            }
            reload()?;
            if observe(5, 8, 6)? != pair {
                return Err(());
            }
            require("parent-clear")?;
            require("after-parent")?;
            observe(6, 8, 6)?;
            require("child-clear")?;
            observe(6, 8, 4)?;
            require("start-fresh")?;
            observe(7, 8, 5)?;
            require("all")?;
            observe(7, 8, 0)?;
        }
        "missing" | "echo" => {
            for step in ["run", "halt", "resume-complete", "more"] {
                require(step)?;
            }
            observe(3, 3, 4)?;
        }
        "close" => {
            for step in ["run", "cancel-close", "close-active"] {
                require(step)?;
            }
            if observe(1, 2, 1)?.1 != original {
                return Err(());
            }
        }
        "failure" => {
            require("failure")?;
            observe(1, 3, 2)?;
        }
        "shutdown" => {
            require("run")?;
            if count() != 1 || state.chat_idle() {
                return Err(());
            }
        }
        "cancel-before" | "cancel-after" => {
            require("fire")?;
            let until = Instant::now() + Duration::from_secs(5);
            while !root.join("control/held").exists() {
                if Instant::now() > until {
                    return Err(());
                }
                thread::sleep(Duration::from_millis(10));
            }
            reload()?;
            let after = observe(1, 3, 1)?;
            if after.1 != original || after.0[2]["forkSession"] != (phase == "cancel-before") {
                return Err(());
            }
        }
        _ => {
            require("fault")?;
            let crash = !matches!(phase.as_str(), "wrong" | "lost" | "ack");
            if crash {
                if state.snapshot()["running"] != false || state.snapshot()["restartCount"] != 0 {
                    return Err(());
                }
                copy_fork_barrier(&root)?;
            }
            require("recover")?;
            let starts = usize::from(phase != "wrong");
            let pending = matches!(
                phase.as_str(),
                "wrong" | "child-before-claim" | "child-during-claim"
            );
            let spent = matches!(phase.as_str(), "lost" | "child-after-claim" | "before");
            let n = if pending || spent { 1 } else { 2 };
            let after = observe(starts, 3, n)?;
            if after.0[2]["forkSession"] != pending
                || after.1[0] != original[0]
                || after.0[2]["id"] != initial[2]["id"]
                || state.snapshot()["running"] != true
                || state.snapshot()["restartCount"] != usize::from(crash)
            {
                return Err(());
            }
            reload()?;
            if observe(starts, 3, n)? != after {
                return Err(());
            }
            if phase == "child-after-claim" {
                require("start-fresh")?;
                observe(2, 3, 2)?;
            }
            return Ok(usize::from(crash));
        }
    }
    Ok(0)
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
