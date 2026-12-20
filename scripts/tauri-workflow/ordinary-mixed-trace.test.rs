// Compiled with the real private trace verifier, using one synthetic launch.
#[test]
fn verify_mixed_order() {
    let mut invalid = vec![];
    for (phase, a, b, first, last) in [
        ("ab", "a", "b", "a", "b"),
        ("ba", "b", "a", "a", "b"),
        ("siblings", "b", "a", "a", "b"),
        ("source", "a", "b", "a", "b"),
        ("reverse", "a", "b", "b", "a"),
        ("together", "a", "b", "a", "b"),
        ("together", "a", "b", "b", "a"),
        ("stop-a", "a", "b", "a", "b"),
        ("stop-b", "a", "b", "b", "a"),
        ("close-a", "a", "b", "a", "b"),
        ("close-b", "a", "b", "b", "a"),
        ("force-a", "a", "b", "a", "b"),
        ("force-b", "a", "b", "b", "a"),
        ("late", "a", "b", "a", "b"),
        ("pending", "a", "b", "a", "b"),
        ("stream", "a", "b", "a", "b"),
    ] {
        let mut rows = vec![(a, 1), (a, 2), (a, 3), (b, 2), (b, 3)];
        let submit = |events: &[(&str, u8)]| {
            CHAT_TRACE.lock().unwrap().clear();
            for &(id, code) in events {
                mixed_event(id, code);
            }
        };
        submit(&rows);
        assert!(overlap().is_ok());
        let sequential = [(a, 1), (a, 2), (a, 3), (a, 4), (b, 2), (b, 3)];
        submit(&sequential);
        assert!(overlap().is_err());
        let mut crossed = rows.clone();
        crossed[4].0 = a;
        submit(&crossed);
        assert!(overlap().is_err());
        if !phase.contains('-') {
            rows.extend([(first, 3); 3]);
        }
        rows.push((first, 4));
        if phase.starts_with("stop-") {
            rows.push(("resume", 2));
            rows.extend([("resume", 3); 4]);
            rows.push(("resume", 4));
        }
        rows.extend([(last, 3); 3]);
        let commit = rows.len();
        rows.extend([(last, 5), (last, 4), ("read", 6)]);
        submit(&rows);
        assert!(check_mixed_status(phase).is_ok(), "valid {phase}");
        for i in 0..rows.len() {
            let mut change = rows.clone();
            change.remove(i);
            submit(&change);
            assert!(check_mixed_status(phase).is_err(), "missing {phase} {i}");
            let mut change = rows.clone();
            change.insert(i, rows[i]);
            submit(&change);
            assert!(check_mixed_status(phase).is_err(), "duplicate {phase} {i}");
            if i != commit {
                let mut change = rows.clone();
                let attention = change.remove(commit);
                change.insert(i, attention);
                submit(&change);
                assert!(
                    check_mixed_status(phase).is_err(),
                    "misplaced attention {phase} {i}"
                );
            }
        }
        if phase.starts_with("stop-") {
            let mut premature = rows.clone();
            premature.swap(5, 6);
            submit(&premature);
            if check_mixed_status(phase).is_ok() {
                invalid.push(phase);
            }
        }
    }
    assert!(
        invalid.is_empty(),
        "credited Resume before Stop committed in {invalid:?}"
    );
}

// At a crash fence SQLite may be ahead of dispatch. In particular, the
// second job has a dispatch but no public start at either capture fence.
#[test]
fn verify_crash_prefix() {
    let a = "req-a";
    let b = "req-b";
    let timeline = [
        (a, 1),
        (a, 2),
        (a, 3),
        (b, 2),
        (b, 3),
        (a, 3),
        (a, 3),
        (a, 3),
        (a, 4),
        (b, 3),
        (b, 3),
        (b, 3),
        (b, 5),
    ];
    for (phase, len) in [
        ("admit1-before", 0),
        ("admit1-after", 1),
        ("admit2-before", 3),
        ("admit2-after", 3),
        ("capture-during", 3),
        ("capture-after", 3),
        ("stream", 5),
        ("finish1-before", 8),
        ("finish1-after", 8),
        ("finish2-before", 12),
        ("finish2-after", 13),
    ] {
        let rows = &timeline[..len];
        let dispatches = [(a, "ctx-a"), (b, "ctx-b")];
        let expected = &dispatches[..if phase.starts_with("admit1") { 1 } else { 2 }];
        let accepts = |dispatch: &[(&str, &str)], events: &[(&str, u8)]| {
            CHAT_TRACE.lock().unwrap().clear();
            DISPATCHES.lock().unwrap().clear();
            for &(request, context) in dispatch {
                mixed_dispatch(request, context);
            }
            for &(request, code) in events {
                mixed_event(request, code);
            }
            check_crash_prefix(phase, "ctx-a", "ctx-b").is_ok()
        };
        assert!(accepts(expected, rows), "valid {phase}");
        assert!(
            !accepts(&expected[1..], rows),
            "missing dispatch in {phase}"
        );
        let mut extra = expected.to_vec();
        extra.push(("req-c", "ctx-c"));
        assert!(!accepts(&extra, rows), "third dispatch in {phase}");
        for i in 0..expected.len() {
            let mut wrong = expected.to_vec();
            wrong[i].1 = "ctx-c";
            assert!(!accepts(&wrong, rows), "wrong context {i} in {phase}");
        }
        if expected.len() == 2 {
            for wrong in [
                [(b, "ctx-b"), (a, "ctx-a")],
                [(a, "ctx-b"), (b, "ctx-a")],
                [(a, "ctx-a"), (a, "ctx-b")],
                [(a, "ctx-a"), (b, "ctx-a")],
            ] {
                assert!(!accepts(&wrong, rows), "bad bindings {wrong:?} in {phase}");
            }
        }
        for i in 0..len {
            let mut events = rows.to_vec();
            events.remove(i);
            assert!(!accepts(expected, &events), "missing {i} in {phase}");
            let mut events = rows.to_vec();
            events.insert(i, rows[i]);
            assert!(!accepts(expected, &events), "repeated {i} in {phase}");
            let mut events = rows.to_vec();
            events[i].0 = if events[i].0 == a { b } else { a };
            assert!(!accepts(expected, &events), "crossed {i} in {phase}");
            events[i].0 = "stale";
            assert!(!accepts(expected, &events), "foreign {i} in {phase}");
            events[i] = (rows[i].0, 6);
            assert!(!accepts(expected, &events), "idle at {i} in {phase}");
        }
        for extra in [
            (a, 1),
            (a, 2),
            (a, 3),
            (a, 4),
            (b, 2),
            (b, 3),
            (b, 4),
            ("read", 6),
            (a, 5),
            (b, 5),
        ] {
            let mut events = rows.to_vec();
            events.push(extra);
            assert!(
                !accepts(expected, &events),
                "premature {extra:?} in {phase}"
            );
        }
    }
}
