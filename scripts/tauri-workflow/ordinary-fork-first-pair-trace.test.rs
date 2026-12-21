// Real authenticated event validators, exercised without a WebView. The
// shared example must appear twice, but each job owns a different turn.
const SCOPE: (usize, u64) = (3, 1);
const SOURCE: &str = "example";
fn sequence(parts: &[(&str, &str, &str)]) -> Vec<FirstEvent> {
    let mut rows = Vec::new();
    for &(request, context, codes) in parts {
        for token in codes.chars() {
            let code = token.to_digit(16).unwrap() as u8;
            rows.push(FirstEvent {
                code,
                scope: SCOPE,
                request: request.into(),
                context: if matches!(code, 1 | 5 | 6 | 12) {
                    ""
                } else {
                    context
                }
                .into(),
                turn: match code {
                    9 => SOURCE.to_owned(),
                    2 | 7 | 8 | 10 => format!("turn-{request}"),
                    _ => String::new(),
                },
            });
        }
    }
    rows
}
fn exercise(rows: &[FirstEvent], phase: &str, live: bool, owners: &[&str]) {
    let ok =
        |trace: &[FirstEvent]| validate_first(trace, SCOPE, owners, phase, live, SOURCE).is_ok();
    assert!(ok(rows), "expected {phase} live={live}");
    assert!(validate_first(rows, (3, 2), owners, phase, live, SOURCE).is_err());
    assert!(validate_first(rows, (4, 1), owners, phase, live, SOURCE).is_err());
    assert!(validate_first(rows, SCOPE, owners, phase, live, "").is_err());
    if rows.iter().any(|r| r.code == 9) {
        assert!(validate_first(rows, SCOPE, owners, phase, live, "another").is_err());
    }
    let mut swapped = owners.to_vec();
    swapped.swap(0, 1);
    assert!(validate_first(rows, SCOPE, &swapped, phase, live, SOURCE).is_err());
    for (i, r) in rows.iter().enumerate() {
        let mut lost = rows.to_vec();
        lost.remove(i);
        assert!(!ok(&lost), "missing {phase} {i}");
        let mut duplicate = rows.to_vec();
        duplicate.insert(i, r.clone());
        assert!(!ok(&duplicate), "duplicate {phase} {i}");
        for fault in 0..7 {
            let mut bad = rows.to_vec();
            let row = &mut bad[i];
            match fault {
                0 => row.scope.0 += 1,
                1 => row.scope.1 += 1,
                2 => row.request = if r.request == "x" { "y" } else { "x" }.into(),
                3 => row.context = if r.context == "b" { "a" } else { "b" }.into(),
                4 => row.turn = if r.turn == SOURCE { "turn-x" } else { SOURCE }.into(),
                5 => row.request.clear(),
                _ => row.code = 255,
            }
            assert!(!ok(&bad), "fault {fault} at {phase} {i}");
        }
    }
}

#[test]
fn crash_windows() {
    // Lose either owner at every durable boundary while its sibling is live.
    // A missing post-claim receipt looks like a pending claim to Rust. Only
    // the independent database probe can distinguish those durable states.
    for (peer, target) in [("a", "b"), ("b", "a")] {
        let owners = &[peer, target];
        let steps = sequence(&[("x", peer, "0971a23"), ("y", target, "097a233338")]);
        for (point, n) in [
            ("claim-before", 1),
            ("claim-during", 1),
            ("lost", 1),
            ("claim-after", 2),
            ("admit-before", 2),
            ("admit-during", 2),
            ("admit-after", 3),
            ("capture-before", 3),
            ("capture-during", 3),
            ("capture-after", 4),
            ("finish-before", 9),
            ("finish-during", 9),
            ("finish-after", 10),
        ] {
            let phase = format!("{target}-{point}");
            exercise(&steps[..7 + n], &phase, false, owners);
            if point.starts_with("finish-") {
                exercise(&steps[..13], &phase, true, owners);
            } else {
                assert!(
                    validate_first(&steps[..7 + n], SCOPE, owners, &phase, true, SOURCE).is_err()
                );
            }
        }
    }
    let steps = sequence(&[("x", "a", "0971a23"), ("y", "b", "097a23")]);
    let mut overtake = steps[..9].to_vec();
    overtake.extend(sequence(&[("x", "a", "333854")]));
    exercise(&overtake, "overtake", false, &["a", "b"]);
    let claims = sequence(&[("x", "a", "09"), ("y", "b", "09")]);
    exercise(&claims, "double-claim", false, &["a", "b"]);
    for phase in ["stream", "shutdown", "reload"] {
        exercise(&steps, phase, true, &["a", "b"]);
    }
    for wrong in ["079a23", "07a923", "09723a", "09723", "097a239"] {
        let trace = sequence(&[("x", "a", "0971a23"), ("y", "b", wrong)]);
        assert!(validate_first(&trace, SCOPE, &["a", "b"], "ab", true, SOURCE).is_err());
    }
    let serial = sequence(&[
        ("x", "a", "0971a23333854"),
        ("y", "b", "0971a23333854"),
        ("h", "", "6"),
    ]);
    assert!(validate_first(&serial, SCOPE, &["a", "b"], "ab", false, SOURCE).is_err());
}

#[test]
fn revoke_allows_accounting_but_no_publication() {
    let mut trace = sequence(&[("x", "a", "0971a23"), ("y", "b", "097a23")]);
    let owners = &["a", "b"];
    exercise(&trace, "revoke", true, owners);
    trace.extend(sequence(&[("x", "a", "b8"), ("y", "b", "b8c")]));
    exercise(&trace, "revoke", false, owners);
    for code in [3, 4, 5, 6] {
        let mut leak = trace.clone();
        leak.push(FirstEvent {
            code,
            ..leak[0].clone()
        });
        assert!(validate_first(&leak, SCOPE, owners, "revoke", false, SOURCE).is_err());
    }
}

#[test]
fn concurrent_and_replacement() {
    for phase in [
        "ab",
        "ba",
        "reverse",
        "reordered",
        "crossed",
        "replace",
        "delayed",
        "stop-a",
        "stop-b",
        "force-a",
        "force-b",
        "close-a",
        "close-b",
        "late",
        "together",
        "resumed",
    ] {
        let mut owners = if matches!(phase, "ba" | "reordered") {
            vec!["b", "a"]
        } else {
            vec!["a", "b"]
        };
        let mut trace = match phase {
            "ba" => sequence(&[("x", "b", "0971a23"), ("y", "a", "097a23")]),
            "delayed" => sequence(&[("x", "a", "0971"), ("y", "b", "097a23"), ("x", "a", "a23")]),
            "reordered" => sequence(&[("x", "b", "0971"), ("y", "a", "097a23"), ("x", "b", "a23")]),
            "crossed" => sequence(&[("x", "a", "09"), ("y", "b", "0971a23"), ("x", "a", "7a23")]),
            "resumed" => sequence(&[("x", "a", "07123"), ("y", "b", "0723")]),
            _ => sequence(&[("x", "a", "0971a23"), ("y", "b", "097a23")]),
        };
        exercise(&trace, phase, true, &owners);
        let (first, last) = if matches!(
            phase,
            "ba" | "replace" | "reverse" | "stop-b" | "close-b" | "force-b"
        ) {
            (("y", owners[1]), ("x", owners[0]))
        } else {
            (("x", owners[0]), ("y", owners[1]))
        };
        let finish = if phase.starts_with("stop")
            || phase.starts_with("force")
            || phase.starts_with("close")
        {
            "84"
        } else {
            "33384"
        };
        trace.extend(sequence(&[(first.0, first.1, finish)]));
        if matches!(phase, "replace" | "stop-a" | "stop-b") {
            let again = if phase == "replace" { "c" } else { first.1 };
            owners.push(again);
            if phase == "replace" {
                // The third child consumes its own distinct pending grant,
                // even with the same source and a previously captured peer.
                trace.extend(sequence(&[("z", again, "097a2333384")]));
            } else {
                trace.extend(sequence(&[("z", again, "072333384")]));
            }
        }
        trace.extend(sequence(&[(last.0, last.1, "333854"), ("h", "", "6")]));
        exercise(&trace, phase, false, &owners);
        if phase == "replace" {
            let mut concurrent = trace.clone();
            let i = trace.iter().position(|r| r.request == "z").unwrap();
            concurrent.swap(i - 1, i);
            assert!(validate_first(&concurrent, SCOPE, &owners, phase, false, SOURCE).is_err());
            // Replaying F1 under its original request cannot release F2.
            for f in ["x", "y"] {
                let mut alias = trace.clone();
                for e in &mut alias {
                    if e.request == "z" {
                        e.request = f.into();
                    }
                }
                assert!(validate_first(&alias, SCOPE, &owners, phase, false, SOURCE).is_err());
            }
        }
        let mut reused = trace.clone();
        for row in &mut reused {
            if row.turn == "turn-y" {
                row.turn = "turn-x".into()
            }
        }
        assert!(validate_first(&reused, SCOPE, &owners, phase, false, SOURCE).is_err());
        let mut attention = trace.clone();
        let end = attention.iter().position(|r| r.code == 5).unwrap();
        let status = attention.remove(end);
        attention.insert(end - 1, status);
        assert!(validate_first(&attention, SCOPE, &owners, phase, false, SOURCE).is_err());
    }
    let simultaneous = sequence(&[
        ("x", "a", "0971a23"),
        ("y", "b", "097a23"),
        ("x", "a", "3338"),
        ("y", "b", "333854"),
        ("x", "a", "4"),
        ("h", "", "6"),
    ]);
    exercise(&simultaneous, "together", false, &["a", "b"]);
}
