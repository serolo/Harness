// Compiled only in a temporary workflow package. Exact, post-authentication
// traces distinguish provisional SQLite owners from public stream starts.
#[derive(Clone, Debug)]
struct FirstEvent {
    scope: (usize, u64),
    request: String,
    context: String,
    turn: String,
    code: u8,
}
static FIRST: std::sync::Mutex<Vec<FirstEvent>> = std::sync::Mutex::new(Vec::new());

// Diagnostics never participate in validation. Retain the last visible
// predicate separately in case the page subsequently stops responding.
#[derive(Default)]
struct FirstPoll {
    kind: u8,
    predicate: u8,
}
impl FirstPoll {
    fn observe(&mut self, result: &Result<Option<u8>, std::sync::mpsc::RecvTimeoutError>) {
        self.kind = match result {
            Ok(Some(code @ 100..=117)) => {
                self.predicate = *code;
                1
            }
            Ok(Some(250)) => 2,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => 3,
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => 4,
            Ok(None) => 5,
            Ok(Some(_)) => 0,
        };
    }

    fn timeout(&self) {
        // No extra WebView eval, blocking lock or raw trace on timeout.
        let (frames, last, terminals) = FIRST
            .try_lock()
            .map(|trace| {
                (
                    trace.len(),
                    trace.last().map_or(255, |e| e.code),
                    trace.iter().filter(|e| e.code == 4).count(),
                )
            })
            .unwrap_or((255, 255, 255));
        eprintln!(
            "T55-timeout:{}:{}:{frames}:{last}:{terminals}",
            self.kind, self.predicate
        );
    }
}

pub(crate) fn first_event(scope: (usize, u64), request: &str, context: &str, turn: &str, code: u8) {
    if let Ok(mut log) = FIRST.lock() {
        // Overflow must invalidate the trace, never truncate to a valid one.
        if log.len() <= 96 {
            log.push(FirstEvent {
                scope,
                request: request.to_owned(),
                context: context.to_owned(),
                turn: turn.to_owned(),
                code,
            });
        }
    }
}

fn validate_first(
    trace: &[FirstEvent],
    scope: (usize, u64),
    owners: &[&str],
    phase: &str,
    live: bool,
    source_id: &str,
) -> Check<()> {
    // Fault the second reservation, varying which pending child is first.
    let fault = phase
        .strip_prefix("a-")
        .or_else(|| phase.strip_prefix("b-"));
    if let Some(name) = fault {
        if name != "lost"
            && !["claim-", "admit-", "capture-", "finish-"]
                .iter()
                .any(|p| name.starts_with(p))
        {
            return Err(());
        }
    } else if ["claim-", "admit-", "capture-", "finish-"]
        .iter()
        .any(|p| phase.starts_with(p))
        || phase == "lost"
    {
        return Err(());
    }
    let phase = fault.unwrap_or(phase);
    let early = matches!(
        phase,
        "claim-before"
            | "claim-during"
            | "claim-after"
            | "admit-before"
            | "admit-during"
            | "admit-after"
            | "capture-before"
            | "capture-during"
            | "capture-after"
            | "overtake"
            | "lost"
            | "double-claim"
    );
    if source_id.is_empty()
        || (live && early)
        || !(early
            || matches!(
                phase,
                "ab" | "ba"
                    | "crossed"
                    | "revoke"
                    | "reverse"
                    | "together"
                    | "replace"
                    | "reordered"
                    | "delayed"
                    | "stop-a"
                    | "stop-b"
                    | "force-a"
                    | "force-b"
                    | "close-a"
                    | "close-b"
                    | "late"
                    | "reload"
                    | "shutdown"
                    | "stream"
                    | "finish-before"
                    | "finish-during"
                    | "finish-after"
                    | "resumed"
            ))
    {
        return Err(());
    }
    let starts = trace.iter().filter(|e| e.code == 0).collect::<Vec<_>>();
    if starts.len() != owners.len()
        || owners.len() < 2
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
        if matches!(e.code, 1 | 5 | 6 | 12) {
            if !e.context.is_empty() {
                return Err(());
            }
        } else if e.context != owners[id] {
            return Err(());
        }
        match e.code {
            7 => {
                if e.turn.is_empty()
                    || e.turn == source_id
                    || turns[id].is_some()
                    || turns.contains(&Some(e.turn.as_str()))
                {
                    return Err(());
                }
                turns[id] = Some(e.turn.as_str());
            }
            9 if e.turn == source_id => {}
            2 | 8 | 10 if turns[id] == Some(e.turn.as_str()) => {}
            9 | 2 | 8 | 10 => return Err(()),
            _ if !e.turn.is_empty() => return Err(()),
            _ => {}
        }
        actual.push((id, e.code));
    }
    let mut expected = Vec::new();
    let push = |out: &mut Vec<_>, id, codes: &[u8]| out.extend(codes.iter().map(|&c| (id, c)));
    let exact = |expected: Vec<_>| if actual == expected { Ok(()) } else { Err(()) };
    // The claim is private and points to the original example. It must
    // precede the insertion, and capture must authenticate that insertion.
    let extra = matches!(phase, "replace" | "stop-a" | "stop-b") && !live;
    if owners.len() != 2 + usize::from(extra)
        || (extra
            && match phase {
                "replace" => owners[..2].contains(&owners[2]),
                "stop-a" => owners[2] != owners[0],
                "stop-b" => owners[2] != owners[1],
                _ => true,
            })
    {
        return Err(());
    }
    if phase == "crossed" {
        push(&mut expected, 0, &[0, 9]);
        push(&mut expected, 1, &[0, 9, 7, 1, 10, 2, 3]);
        push(&mut expected, 0, &[7, 10, 2, 3]);
    } else {
        for i in 0..2 {
            expected.push((i, 0));
            if phase != "resumed" {
                if i == 1 && matches!(phase, "claim-before" | "claim-during" | "lost") {
                    return exact(expected);
                }
                expected.push((i, 9));
                if phase == "double-claim" {
                    if i == 1 {
                        return exact(expected);
                    }
                    continue;
                }
                if i == 1 {
                    if phase == "overtake" {
                        push(&mut expected, 0, &[3, 3, 3, 8, 5, 4]);
                        return exact(expected);
                    }
                    if matches!(phase, "claim-after" | "admit-before" | "admit-during") {
                        return exact(expected);
                    }
                }
            }
            expected.push((i, 7));
            if i == 0 {
                expected.push((i, 1));
                if matches!(phase, "reordered" | "delayed") {
                    continue;
                }
            }
            if phase != "resumed" {
                if i == 1 && matches!(phase, "admit-after" | "capture-before" | "capture-during") {
                    return exact(expected);
                }
                expected.push((i, 10));
                if i == 1 && phase == "capture-after" {
                    return exact(expected);
                }
            }
            push(&mut expected, i, &[2, 3]);
        }
        if matches!(phase, "reordered" | "delayed") {
            push(&mut expected, 0, &[10, 2, 3]);
        }
    }
    if live {
        return exact(expected);
    }
    if phase == "revoke" {
        push(&mut expected, 0, &[11, 8]);
        push(&mut expected, 1, &[11, 8, 12]);
        return exact(expected);
    }
    if matches!(phase, "stream" | "shutdown" | "reload") {
        return Err(());
    }
    let first = usize::from(matches!(
        phase,
        "reverse"
            | "replace"
            | "stop-b"
            | "force-b"
            | "close-b"
            | "ba"
            | "finish-before"
            | "finish-during"
            | "finish-after"
    ));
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
    if !phase.starts_with("stop-") && !phase.starts_with("force-") && !phase.starts_with("close-") {
        push(&mut expected, first, &[3, 3, 3]);
    }
    if matches!(phase, "finish-before" | "finish-during") {
        return exact(expected);
    }
    expected.push((first, 8));
    if phase == "finish-after" {
        return exact(expected);
    }
    expected.push((first, 4));
    if phase == "replace" {
        push(&mut expected, 2, &[0, 9, 7, 10, 2, 3, 3, 3, 3, 8, 4]);
    } else if extra {
        push(&mut expected, 2, &[0, 7, 2, 3, 3, 3, 3, 8, 4]);
    }
    push(&mut expected, last, &[3, 3, 3, 8, 5, 4]);
    expected.push((9, 6));
    exact(expected)
}

pub(crate) static DUPLICATES: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);

fn ordinary_fork_first(
    app: &AppHandle,
    state: &ManagedDevShell,
    token: &Admission,
) -> Check<usize> {
    let root = token.root()?;
    let control = root.join("control");
    let phase = fs::read_to_string(control.join("fork-first-pair.phase")).map_err(|_| ())?;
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
    require("extra")?;
    require("extra2")?;
    require("extra3")?;
    require("seed")?;
    let (tabs, history) = observe(1, 6, 2)?;
    let branch = tabs[5]["id"].as_str().ok_or(())?;
    let a = tabs[2]["id"].as_str().ok_or(())?;
    let b = tabs[3]["id"].as_str().ok_or(())?;
    let c = tabs[4]["id"].as_str().ok_or(())?;
    let source_id = source[0]["id"].as_str().ok_or(())?;
    let scope = || {
        Ok::<_, ()>((
            state.chat_feed("main").ok_or(())?,
            state.edit_generation().ok_or(())?,
        ))
    };
    let mut owner = scope()?;
    let trace = || FIRST.lock().map_err(|_| ());
    let digest = |value: Value| {
        use sha2::{Digest, Sha256};
        format!("{:x}", Sha256::digest(value.to_string().as_bytes()))
    };
    let ticket = |e: &FirstEvent| digest(json!([e.scope.1, e.context, e.request]));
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
        || history[0] != source[0]
        || history[1]["contextId"] != branch
        || history[1]["status"] != "completed"
        || initial[2]["id"] != a
        || tabs[5]["forkSession"] != false
        || [2, 3, 4].iter().any(|&i: &usize| {
            tabs[i]["forkSession"] != true || tabs[i]["initialSessionId"] != source[0]["sessionId"]
        })
    {
        return Err(());
    }
    {
        // Prove the prior child was established in this same profile.
        // Its first claim is distinct from the one under test.
        let mut setup = trace()?;
        if setup
            .iter()
            .map(|e| e.code)
            .ne([0, 9, 7, 1, 10, 2, 3, 3, 3, 3, 8, 5, 4, 6])
            || setup.iter().any(|e| {
                e.scope != owner
                    || e.request.is_empty()
                    || (e.code != 6 && e.request != setup[0].request)
                    || (e.code == 6 && e.request == setup[0].request)
                    || e.context
                        != if matches!(e.code, 1 | 5 | 6 | 12) {
                            ""
                        } else {
                            branch
                        }
                    || match e.code {
                        9 => e.turn != source_id,
                        2 | 7 | 8 | 10 => history[1]["id"] != e.turn,
                        _ => !e.turn.is_empty(),
                    }
            })
        {
            return Err(());
        }
        setup.clear();
    }
    save("first-context-a", &digest(json!([a])))?;
    save("first-context-b", &digest(json!([b])))?;
    first_snapshot(&root, "seed")?;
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
        validate_first(&t, scope, owners, case, live, source_id).map_err(|_| {
            // Only the bounded frame count leaves the private verifier.
            eprintln!("T55-proof:trace-rejected:{phase}:{}", t.len());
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
            save(&format!("first.{}", scope.1), &lines)?;
        }
        Ok::<_, ()>(())
    };
    let fault = phase
        .strip_prefix("a-")
        .or_else(|| phase.strip_prefix("b-"))
        .unwrap_or(&phase);
    let reversed = phase.starts_with("a-") || matches!(phase.as_str(), "ba" | "reordered");
    let delayed = matches!(phase.as_str(), "reordered" | "delayed");
    let mut order = if reversed { vec![b, a] } else { vec![a, b] };
    let admission = fault.starts_with("claim-")
        || fault.starts_with("admit-")
        || fault.starts_with("capture-")
        || matches!(fault, "lost" | "overtake" | "double-claim");
    require(if reversed { "bravo" } else { "alpha" })?;
    if delayed {
        wait(7, 1)?;
    }
    if matches!(phase.as_str(), "crossed" | "double-claim") {
        wait(9, 1)?;
    }
    require(if reversed { "alpha" } else { "bravo" })?;
    if DUPLICATES.load(Ordering::Acquire) != 3 {
        return Err(());
    }
    if delayed || phase == "crossed" {
        wait(3, 1)?;
        let expected = if delayed {
            vec![0, 9, 7, 1, 0, 9, 7, 10, 2, 3]
        } else {
            vec![0, 9, 0, 9, 7, 1, 10, 2, 3]
        };
        if trace()?.iter().map(|e| e.code).ne(expected) {
            return Err(());
        }
        first_snapshot(&root, "provisional")?;
        advance(if delayed { "capture" } else { "insert" }, 0)?;
    }
    if phase == "overtake" {
        wait(9, 2)?;
        resume(0)?;
        wait(4, 1)?;
        advance("insert", 1)?;
    }
    if !admission {
        require("both")?;
        require("third")?;
        require("back")?;
        if count() != 3 || state.chat_idle() {
            return Err(());
        }
        verify(
            owner,
            &order,
            &phase,
            true,
            matches!(phase.as_str(), "shutdown" | "reload"),
        )?;
        first_snapshot(&root, "live")?;
    }
    if phase == "revoke" {
        let requests = trace()?
            .iter()
            .filter(|e| e.code == 0)
            .map(|e| e.request.clone())
            .collect::<Vec<_>>();
        if !state.first_revoke(owner, &requests[0], &requests[1]) {
            return Err(());
        }
        resume(0)?;
        wait(8, 1)?;
        resume(1)?;
        wait(12, 1)?;
        verify(owner, &order, &phase, false, true)?;
        if !state.chat_idle() || count() != 3 {
            return Err(());
        }
        return Ok(0);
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
        observe(3, 6, 4)?;
        return Ok(0);
    }
    let mut restarts = 0;
    if admission || fault.starts_with("finish") || phase == "stream" {
        if phase == "stream" && !state.force_crash_for_smoke() {
            return Err(());
        }
        if fault.starts_with("finish") {
            resume(1)?;
        }
        require("fault")?;
        let attempts = order.len() + 1;
        if state.snapshot()["running"] != false
            || state.snapshot()["restartCount"] != 0
            || count() != attempts
        {
            return Err(());
        }
        verify(owner, &order, &phase, phase == "stream", true)?;
        first_snapshot(&root, "barrier")?;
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
        first_snapshot(&root, "reconciled")?;
        trace()?.clear();
        owner = next;
        if phase != "stream" {
            return Ok(1);
        }
        restarts = 1;
        require("resume-a")?;
        require("resume-b")?;
        require("resume-back")?;
        verify(owner, &order, "resumed", true, false)?;
        first_snapshot(&root, "resumed")?;
    }
    let mut closed = None;
    match phase.as_str() {
        "ab" | "ba" | "crossed" | "reverse" | "reordered" | "stream" | "replace" | "delayed" => {
            let child_first = matches!(phase.as_str(), "reverse" | "reordered" | "replace");
            let slot = usize::from(child_first != reversed);
            let first = (
                slot,
                if child_first {
                    "completed-b"
                } else {
                    "completed-a"
                },
            );
            let last = (
                1 - slot,
                if child_first {
                    "completed-a"
                } else {
                    "completed-b"
                },
            );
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
            // Finish switching to the held stream before releasing it. Its
            // first partial and sole busy indicator must survive peer readback.
            require(if child_first {
                "survivor-a"
            } else {
                "survivor-b"
            })?;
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
            closed = Some(if target { 3 } else { 2 });
            if phase == "late" {
                closed = None;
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
    verify(
        owner,
        &order,
        if phase == "stream" { "resumed" } else { &phase },
        false,
        true,
    )?;
    let starts = 1 + order.len() + 2 * restarts;
    let removed = usize::from(closed.is_some());
    let hidden = removed;
    let (after, turns) = observe(starts, 6 - removed, starts + 1 - hidden)?;
    if turns[0] != source[0] {
        return Err(());
    }
    for (new, old) in (0..6).filter(|&i| Some(i) != closed).enumerate() {
        if after[new]["id"] != tabs[old]["id"] {
            return Err(());
        }
    }
    Ok(restarts)
}
fn first_snapshot(root: &std::path::Path, name: &str) -> Check<()> {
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
