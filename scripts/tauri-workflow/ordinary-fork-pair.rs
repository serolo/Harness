// Compiled only in a temporary workflow package. Exact, post-authentication
// traces distinguish provisional SQLite owners from public stream starts.
#[derive(Clone, Debug)]
struct PairEvent {
    scope: (usize, u64),
    request: String,
    context: String,
    turn: String,
    code: u8,
}
static PAIR: std::sync::Mutex<Vec<PairEvent>> = std::sync::Mutex::new(Vec::new());
pub(crate) fn pair_event(scope: (usize, u64), request: &str, context: &str, turn: &str, code: u8) {
    if let Ok(mut log) = PAIR.lock() {
        // Overflow must invalidate the trace, never truncate to a valid one.
        if log.len() <= 96 {
            log.push(PairEvent {
                scope,
                request: request.to_owned(),
                context: context.to_owned(),
                turn: turn.to_owned(),
                code,
            });
        }
    }
}

fn validate_pair(
    trace: &[PairEvent],
    scope: (usize, u64),
    owners: &[&str],
    phase: &str,
    live: bool,
) -> Check<()> {
    if live
        && !matches!(
            phase,
            "ab" | "ba"
                | "reverse"
                | "together"
                | "reordered"
                | "late"
                | "replace"
                | "close-a"
                | "close-b"
                | "stop-a"
                | "stop-b"
                | "force-a"
                | "force-b"
                | "stream"
                | "reload"
                | "shutdown"
                | "finish1-before"
                | "finish1-during"
                | "finish1-after"
                | "finish2-before"
                | "finish2-during"
                | "finish2-after"
        )
    {
        return Err(());
    }
    let starts = trace.iter().filter(|e| e.code == 0).collect::<Vec<_>>();
    if starts.len() != owners.len()
        || owners.is_empty()
        || owners.len() > 3
        || owners.len() > 1 && owners[0] == owners[1]
        || starts.iter().enumerate().any(|(i, e)| {
            owners[i].is_empty()
                || e.context != owners[i]
                || starts[..i].iter().any(|s| s.request == e.request)
        })
    {
        return Err(());
    }
    // dispatch 0, post-insert 7, working 1, started 2, delta 3,
    // post-settle 8, attention 5, terminal 4, history idle 6.
    let mut actual = Vec::new();
    let mut turns = vec![None; starts.len()];
    for e in trace {
        if e.scope != scope || e.request.is_empty() {
            return Err(());
        }
        let index = starts.iter().position(|s| s.request == e.request);
        let id = if e.code == 6 {
            if index.is_some() {
                return Err(());
            }
            9
        } else {
            index.ok_or(())?
        };
        if matches!(e.code, 1 | 5 | 6) {
            if !e.context.is_empty() {
                return Err(());
            }
        } else if e.context != owners[id] {
            return Err(());
        }
        match e.code {
            7 => {
                if e.turn.is_empty()
                    || turns[id].is_some()
                    || turns.contains(&Some(e.turn.as_str()))
                {
                    return Err(());
                }
                turns[id] = Some(e.turn.as_str());
            }
            2 if phase == "rebuild"
                && id == 1
                && !e.turn.is_empty()
                && turns[0] != Some(e.turn.as_str()) => {}
            2 | 8 if turns[id] != Some(e.turn.as_str()) => return Err(()),
            2 | 8 => {}
            _ if !e.turn.is_empty() => return Err(()),
            _ => {}
        }
        actual.push((id, e.code));
    }
    let mut expected = Vec::new();
    let push = |out: &mut Vec<_>, id, codes: &[u8]| out.extend(codes.iter().map(|&c| (id, c)));
    let exact = |expected: Vec<_>| if actual == expected { Ok(()) } else { Err(()) };
    if phase == "rebuild" {
        // Reconstruction remains exclusive and has no paired commit receipts.
        push(&mut expected, 0, &[0, 7, 1, 2, 3, 3, 3, 3, 8, 5, 4]);
        expected.push((9, 6));
        push(&mut expected, 1, &[0, 1, 2, 3, 3, 3, 3, 5, 4]);
        expected.push((9, 6));
        return exact(expected);
    }
    for i in 0..2 {
        let n = i + 1;
        expected.push((i, 0));
        if phase == format!("admit{n}-before") || phase == format!("admit{n}-during") {
            return exact(expected);
        }
        expected.push((i, 7));
        if i == 0 {
            expected.push((0, 1));
        }
        if phase == format!("admit{n}-after")
            || phase == format!("capture{n}-during")
            || phase == format!("capture{n}-after")
        {
            return exact(expected);
        }
        if phase == "provisional" || phase == "reordered" {
            continue;
        }
        if phase == "overtake" && i == 1 {
            push(&mut expected, 0, &[3, 3, 3, 8, 4]);
            return exact(expected);
        }
        push(&mut expected, i, &[2, 3]);
    }
    if phase == "reordered" {
        push(&mut expected, 1, &[2, 3]);
        push(&mut expected, 0, &[2, 3]);
    }
    if live || phase == "provisional" {
        return exact(expected);
    }
    let reverse = matches!(phase, "ba" | "reverse" | "stop-b" | "force-b" | "close-b");
    let first = usize::from(reverse);
    let last = 1 - first;
    if phase == "together" {
        if !actual.starts_with(&expected) || actual.len() != expected.len() + 12 {
            return Err(());
        }
        let suffix = &actual[expected.len()..];
        for i in 0..2 {
            if suffix
                .iter()
                .filter(|e| e.0 == i && e.1 != 5)
                .map(|e| e.1)
                .ne([3, 3, 3, 8, 4])
            {
                return Err(());
            }
        }
        let end = suffix.iter().rposition(|e| e.1 == 8).ok_or(())?;
        if suffix.get(end + 1) != Some(&(suffix[end].0, 5)) || suffix.last() != Some(&(9, 6)) {
            return Err(());
        }
        return Ok(());
    }
    if !matches!(
        phase,
        "ab" | "ba"
            | "reverse"
            | "reordered"
            | "late"
            | "stream"
            | "replace"
            | "stop-a"
            | "stop-b"
            | "force-a"
            | "force-b"
            | "close-a"
            | "close-b"
            | "finish1-before"
            | "finish1-during"
            | "finish1-after"
            | "finish2-before"
            | "finish2-during"
            | "finish2-after"
    ) {
        return Err(());
    }
    if !phase.starts_with("stop-") && !phase.starts_with("force-") && !phase.starts_with("close-") {
        push(&mut expected, first, &[3, 3, 3]);
    }
    if matches!(phase, "finish1-before" | "finish1-during") {
        return exact(expected);
    }
    expected.push((first, 8));
    if phase == "finish1-after" {
        return exact(expected);
    }
    expected.push((first, 4));
    if phase.starts_with("stop-") || phase == "replace" {
        if owners.len() != 3
            || (phase == "replace") == (owners[2] == owners[first])
            || owners[2] == owners[last]
        {
            return Err(());
        }
        push(&mut expected, 2, &[0, 7, 2, 3, 3, 3, 3, 8, 4]);
    }
    push(&mut expected, last, &[3, 3, 3]);
    if matches!(phase, "finish2-before" | "finish2-during") {
        return exact(expected);
    }
    push(&mut expected, last, &[8, 5]);
    if phase == "finish2-after" {
        return exact(expected);
    }
    expected.push((last, 4));
    expected.push((9, 6));
    exact(expected)
}

// WebView steps name the original owners. Release files instead address
// authenticated dispatch slots, which are reversed in the ba schedule.
fn release_order(
    phase: &str,
    owners: &[&str],
    a: &str,
    b: &str,
) -> Check<[(usize, &'static str); 2]> {
    if a.is_empty() || b.is_empty() || a == b {
        return Err(());
    }
    let slots = match phase {
        "ba" if owners == [b, a] => [1, 0],
        "ab" | "reverse" | "reordered" | "stream" | "replace" if owners == [a, b] => [0, 1],
        _ => return Err(()),
    };
    let mut actions = [(slots[0], "completed-a"), (slots[1], "completed-b")];
    if phase == "reverse" {
        actions.reverse();
    }
    Ok(actions)
}

fn ordinary_fork_pair(app: &AppHandle, state: &ManagedDevShell, token: &Admission) -> Check<usize> {
    let root = token.root()?;
    let control = root.join("control");
    let phase = fs::read_to_string(control.join("fork-pair.phase")).map_err(|_| ())?;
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

    require("sibling")?;
    let (tabs, history) = observe(2, 4, 3)?;
    // Establish each context from its own committed first turn and match
    // those identities to the native dispatches, not the tabs' labels.
    let a = history[1]["contextId"].as_str().ok_or(())?;
    let b = history[2]["contextId"].as_str().ok_or(())?;
    let c = tabs[0]["id"].as_str().ok_or(())?;
    let scope = || {
        Ok::<_, ()>((
            state.chat_feed("main").ok_or(())?,
            state.edit_generation().ok_or(())?,
        ))
    };
    let mut owner = scope()?;
    let trace = || PAIR.lock().map_err(|_| ());
    let digest = |value: Value| {
        use sha2::{Digest, Sha256};
        format!("{:x}", Sha256::digest(value.to_string().as_bytes()))
    };
    let ticket = |e: &PairEvent| digest(json!([e.scope.1, e.context, e.request]));
    let save = |name: &str, contents: &str| {
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(control.join(name))
            .and_then(|mut file| file.write_all(contents.as_bytes()))
            .map_err(|_| ())
    };
    if a == b
        || a == c
        || b == c
        || tabs[2]["id"] != a
        || tabs[3]["id"] != b
        || initial[2]["id"] != a
        || history[0] != source[0]
        || [1, 2].iter().any(|&i: &usize| {
            history[i]["status"] != "completed" || tabs[i + 1]["forkSession"] != false
        })
    {
        return Err(());
    }
    {
        let mut t = trace()?;
        if t.iter()
            .filter(|e| e.code == 0)
            .map(|e| e.context.as_str())
            .ne([a, b])
            || t.iter()
                .filter(|e| e.code == 2)
                .map(|e| e.turn.as_str())
                .ne([
                    history[1]["id"].as_str().ok_or(())?,
                    history[2]["id"].as_str().ok_or(())?,
                ])
            || t.iter().any(|e| e.scope != owner || e.code == 255)
        {
            return Err(());
        }
        t.clear();
    }
    // The launcher reserves owner-* for runtime locks checked at shutdown.
    save("pair-context-a", &digest(json!([a])))?;
    save("pair-context-b", &digest(json!([b])))?;
    pair_snapshot(&root, "seed")?;
    release("armed")?;
    let wait = |code: u8, n: usize| {
        let until = Instant::now() + Duration::from_secs(6);
        while Instant::now() < until {
            if trace()?.iter().filter(|e| e.code == code).count() >= n {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(10));
        }
        Err(())
    };
    let advance = |prefix: &str, i: usize| {
        let id = ticket(trace()?.iter().filter(|e| e.code == 0).nth(i).ok_or(())?);
        release(&format!("{prefix}-{id}"))
    };
    let resume = |i| advance("release", i);
    let verify = |scope, owners: &[&str], case: &str, live: bool, seal: bool| {
        let t = trace()?.clone();
        validate_pair(&t, scope, owners, case, live).map_err(|_| {
            // Only the bounded frame count leaves the private verifier.
            eprintln!("T52-proof:trace-rejected:{phase}:{}", t.len());
        })?;
        if seal {
            let mut lines = String::new();
            for d in t.iter().filter(|e| e.code == 0) {
                let turn = t
                    .iter()
                    .find(|e| e.request == d.request && matches!(e.code, 2 | 7))
                    .map(|e| &e.turn);
                lines.push_str(&format!("{} {}\n", ticket(d), digest(json!([turn]))));
            }
            save(&format!("pair.{}", scope.1), &lines)?;
        }
        Ok::<_, ()>(())
    };
    let reversed = phase == "ba";
    let mut order = if reversed { vec![b, a] } else { vec![a, b] };
    let single = phase.starts_with("admit1") || phase.starts_with("capture1");
    let admission = phase.starts_with("admit")
        || phase.starts_with("capture")
        || matches!(phase.as_str(), "overtake" | "provisional");
    require(if reversed { "bravo" } else { "alpha" })?;
    if single {
        order.truncate(1);
    } else {
        if phase == "provisional" || phase == "reordered" {
            wait(7, 1)?;
        }
        require(if reversed { "alpha" } else { "bravo" })?;
    }
    if phase == "reordered" {
        wait(7, 2)?;
        // A checkpoint before either capture rules out a merely reordered UI.
        if trace()?.iter().map(|e| e.code).ne([0, 7, 1, 0, 7]) {
            return Err(());
        }
        pair_snapshot(&root, "provisional")?;
        advance("capture", 1)?;
        wait(3, 1)?;
        advance("capture", 0)?;
    }
    if phase == "overtake" {
        wait(7, 2)?;
        resume(0)?;
        wait(4, 1)?;
        advance("capture", 1)?;
    }
    if !admission {
        require("both")?;
        require("third")?;
        require("back")?;
        if count() != 4 || state.chat_idle() {
            return Err(());
        }
        verify(
            owner,
            &order,
            &phase,
            true,
            matches!(phase.as_str(), "shutdown" | "reload"),
        )?;
        pair_snapshot(&root, "live")?;
    }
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
        if state.require_chat_feed("main", owner.0).is_ok() {
            return Err(());
        }
        observe(4, 4, 5)?;
        return Ok(0);
    }
    let mut restarts = 0;
    if admission || phase.starts_with("finish") || phase == "stream" {
        if phase == "stream" && !state.force_crash_for_smoke() {
            return Err(());
        }
        if phase.starts_with("finish") {
            resume(0)?;
            if phase.starts_with("finish2") {
                require("completed-a")?;
                resume(1)?;
            }
        }
        require("fault")?;
        let attempts = order.len() + 2;
        if state.snapshot()["running"] != false
            || state.snapshot()["restartCount"] != 0
            || count() != attempts
        {
            return Err(());
        }
        verify(owner, &order, &phase, phase == "stream", true)?;
        pair_snapshot(&root, "barrier")?;
        trace()?.clear();
        require("recover")?;
        require("after-a")?;
        require("after-b")?;
        let next = scope()?;
        if next.1 != owner.1 + 1
            || state.snapshot()["running"] != true
            || state.snapshot()["restartCount"] != 1
            || count() != attempts
            || !state.chat_idle()
            || trace()?.iter().any(|e| e.code != 6 || e.scope != next)
        {
            return Err(());
        }
        pair_snapshot(&root, "reconciled")?;
        trace()?.clear();
        owner = next;
        if phase == "capture2-during" {
            require("again")?;
            require("missing")?;
            if count() != 5 {
                return Err(());
            }
            resume(0)?;
            wait(6, 1)?;
            require("rebuild")?;
            resume(1)?;
            require("rebuilt")?;
            verify(owner, &order, "rebuild", false, true)?;
            observe(6, 4, 7)?;
        }
        if phase != "stream" {
            return Ok(1);
        }
        restarts = 1;
        require("resume-a")?;
        require("resume-b")?;
        require("resume-back")?;
        verify(owner, &order, &phase, true, false)?;
        pair_snapshot(&root, "resumed")?;
    }
    let mut closed = None;
    match phase.as_str() {
        "ab" | "ba" | "reverse" | "reordered" | "stream" | "replace" => {
            let [first, last] = release_order(&phase, &order, a, b)?;
            resume(first.0)?;
            require(first.1)?;
            if state.chat_idle() {
                return Err(());
            }
            if phase == "replace" {
                require("replace")?;
                order.push(c);
                resume(2)?;
                require("replaced")?;
                if state.chat_idle() {
                    return Err(());
                }
            }
            resume(last.0)?;
            require(last.1)?;
        }
        "together" => {
            release("release-both")?;
            require("completed-a")?;
            require("completed-b")?;
        }
        "stop-a" | "stop-b" | "force-a" | "force-b" => {
            let target = phase.ends_with("-b");
            let again = phase.starts_with("stop-");
            require(if again { "stop" } else { "force" })?;
            if again {
                require(if target { "resume-b" } else { "resume-a" })?;
                order.push(if target { b } else { a });
                resume(2)?;
                require(if target { "completed-b" } else { "completed-a" })?;
            }
            if state.chat_idle() {
                return Err(());
            }
            resume(usize::from(!target))?;
            require(if target { "completed-a" } else { "completed-b" })?;
        }
        "close-a" | "close-b" | "late" => {
            require("cancel")?;
            verify(owner, &order, &phase, true, false)?;
            require("open-close")?;
            let target = phase != "close-a";
            closed = Some(2 + usize::from(target));
            if phase == "late" {
                resume(0)?;
                wait(4, 1)?;
                resume(1)?;
                wait(6, 1)?;
            }
            require("confirm")?;
            if phase != "late" {
                if state.chat_idle() {
                    return Err(());
                }
                resume(usize::from(!target))?;
            }
            require(if target { "completed-a" } else { "completed-b" })?;
        }
        _ => return Err(()),
    }
    if phase != "replace" {
        require("draft")?;
    }
    verify(owner, &order, &phase, false, true)?;
    let starts = 2 + order.len() + 2 * restarts;
    let removed = usize::from(closed.is_some());
    let (after, turns) = observe(starts, 4 - removed, starts + 1 - 2 * removed)?;
    if turns[0] != source[0] {
        return Err(());
    }
    for (new, old) in (0..4).filter(|&i| Some(i) != closed).enumerate() {
        if after[new]["id"] != tabs[old]["id"] {
            return Err(());
        }
    }
    Ok(restarts)
}
fn pair_snapshot(root: &std::path::Path, name: &str) -> Check<()> {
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
