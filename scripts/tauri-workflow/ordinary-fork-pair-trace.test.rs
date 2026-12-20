// Independent schedules for the private post-authentication verifier.
// Each digit names a wire action. Requests x and y belong to distinct
// children, z reuses a freed slot, and h represents a history read.
const SCOPE: (usize, u64) = (8, 2);
fn schedule(parts: &[(&str, &str, &str)]) -> Vec<PairEvent> {
    let mut events = vec![];
    for &(request, owner, codes) in parts {
        for c in codes.bytes() {
            let code = c - b'0';
            events.push(PairEvent {
                scope: SCOPE,
                request: request.into(),
                context: if matches!(code, 1 | 5 | 6) { "" } else { owner }.into(),
                turn: if matches!(code, 2 | 7 | 8) {
                    format!("turn-{request}")
                } else {
                    String::new()
                },
                code,
            });
        }
    }
    events
}

fn exercise(rows: &[PairEvent], phase: &str, live: bool, owners: &[&str]) {
    let accepts = |trace: &[PairEvent]| validate_pair(trace, SCOPE, owners, phase, live).is_ok();
    assert!(accepts(rows), "valid {phase} live={live}");
    assert!(validate_pair(rows, (8, 1), owners, phase, live).is_err());
    assert!(validate_pair(rows, (9, 2), owners, phase, live).is_err());
    let mut swapped = owners.to_vec();
    swapped.reverse();
    if owners != swapped {
        assert!(validate_pair(rows, SCOPE, &swapped, phase, live).is_err())
    }
    for (i, row) in rows.iter().enumerate() {
        let mut missing = rows.to_vec();
        missing.remove(i);
        assert!(!accepts(&missing), "missing {i} {phase}");
        let mut duplicated = rows.to_vec();
        duplicated.insert(i, row.clone());
        assert!(!accepts(&duplicated), "replayed {i} {phase}");
        for fault in 0..7 {
            // A single dispatch may precede every frame. Its request ID
            // is not correlated until another receipt cites that request.
            if fault == 3 && row.code == 0 && owners.len() == 1 && rows.len() == 1 {
                continue;
            }
            // A committed, pre-frame owner has a freshly allocated ID.
            // Require uniqueness here and exact identity in the DB probe.
            if fault == 4 && row.code == 7 && i == 1 && rows.len() <= 3 {
                continue;
            }
            let mut corrupt = rows.to_vec();
            let target = &mut corrupt[i];
            match fault {
                0 => target.scope.0 -= 1,
                1 => target.scope.1 -= 1,
                2 => target.context = if row.context == "b" { "a" } else { "b" }.into(),
                3 => target.request = if row.request == "x" { "y" } else { "x" }.into(),
                4 => {
                    target.turn = if row.turn == "turn-y" {
                        "turn-x"
                    } else {
                        "turn-y"
                    }
                    .into()
                }
                5 => target.request.clear(),
                _ => target.code = 255,
            }
            assert!(!accepts(&corrupt), "fault {fault} at {i} {phase}");
        }
    }
    for extra in schedule(&[
        ("x", "a", "01234785"),
        ("y", "b", "01234785"),
        ("h", "", "6"),
    ]) {
        let mut longer = rows.to_vec();
        longer.push(extra);
        assert!(!accepts(&longer), "premature extra frame in {phase}");
    }
}

#[test]
fn crash_prefixes() {
    let all = schedule(&[
        ("x", "a", "07123"),
        ("y", "b", "0723"),
        ("x", "a", "33384"),
        ("y", "b", "333854"),
        ("h", "", "6"),
    ]);
    for (phase, n) in [
        ("admit1-before", 1),
        ("admit1-during", 1),
        ("admit1-after", 3),
        ("capture1-during", 3),
        ("capture1-after", 3),
        ("admit2-before", 6),
        ("admit2-during", 6),
        ("admit2-after", 7),
        ("capture2-during", 7),
        ("capture2-after", 7),
        ("stream", 9),
        ("finish1-before", 12),
        ("finish1-during", 12),
        ("finish1-after", 13),
        ("finish2-before", 17),
        ("finish2-during", 17),
        ("finish2-after", 19),
    ] {
        exercise(
            &all[..n],
            phase,
            phase == "stream",
            if n < 6 { &["a"] } else { &["a", "b"] },
        );
    }
    exercise(
        &schedule(&[("x", "a", "071"), ("y", "b", "07")]),
        "provisional",
        false,
        &["a", "b"],
    );
    exercise(
        &schedule(&[("x", "a", "07123"), ("y", "b", "07"), ("x", "a", "33384")]),
        "overtake",
        false,
        &["a", "b"],
    );
}

#[test]
fn paired_release() {
    for phase in ["ab", "ba", "reverse", "reordered", "stream", "replace"] {
        for owners in [&["a", "a"][..], &["a", "c"], &["a"], &["a", "b", "c"], &[]] {
            assert!(release_order(phase, owners, "a", "b").is_err());
        }
        let wrong_order = if phase == "ba" {
            ["a", "b"]
        } else {
            ["b", "a"]
        };
        assert!(release_order(phase, &wrong_order, "a", "b").is_err());
        assert!(release_order(phase, &["a", "a"], "a", "a").is_err());
    }
    assert!(release_order("unknown", &["a", "b"], "a", "b").is_err());
    for (phase, left, right, finish_first, finish_second) in [
        ("ab", "a", "b", "33384", "333854"),
        ("ba", "b", "a", "33384", "333854"),
        ("reverse", "a", "b", "33384", "333854"),
        ("stream", "a", "b", "33384", "333854"),
        ("late", "a", "b", "33384", "333854"),
        ("close-a", "a", "b", "84", "333854"),
        ("close-b", "a", "b", "84", "333854"),
        ("force-a", "a", "b", "84", "333854"),
        ("force-b", "a", "b", "84", "333854"),
        ("stop-a", "a", "b", "84", "333854"),
        ("stop-b", "a", "b", "84", "333854"),
        ("replace", "a", "b", "33384", "333854"),
        ("reordered", "a", "b", "33384", "333854"),
        ("together", "a", "b", "33384", "333854"),
        ("together", "a", "b", "3338", "333854"),
    ] {
        let mut owners = vec![left, right];
        let mut rows = if phase == "reordered" {
            schedule(&[("x", "a", "071"), ("y", "b", "0723"), ("x", "a", "23")])
        } else {
            schedule(&[("x", left, "07123"), ("y", right, "0723")])
        };
        exercise(&rows, phase, true, &owners);
        let (first, last) = if matches!(phase, "ba" | "reverse" | "close-b" | "force-b" | "stop-b")
        {
            (("y", right), ("x", left))
        } else {
            (("x", left), ("y", right))
        };
        rows.extend(schedule(&[(first.0, first.1, finish_first)]));
        if phase == "replace" || phase.starts_with("stop-") {
            let third = if phase == "replace" { "c" } else { first.1 };
            owners.push(third);
            rows.extend(schedule(&[("z", third, "072333384")]));
        }
        rows.extend(schedule(&[(last.0, last.1, finish_second)]));
        if finish_first == "3338" {
            rows.extend(schedule(&[("x", "a", "4")]))
        }
        rows.extend(schedule(&[("h", "", "6")]));
        exercise(&rows, phase, false, &owners);
        for i in 0..rows.len() {
            let mut early = rows.clone();
            let at = early.iter().position(|r| r.code == 5).unwrap();
            if i == at {
                continue;
            }
            let attention = early.remove(at);
            early.insert(i, attention);
            assert!(
                validate_pair(&early, SCOPE, &owners, phase, false).is_err(),
                "attention {phase} at {i}"
            );
        }
    }
    let full = schedule(&[
        ("x", "a", "07123"),
        ("y", "b", "0723"),
        ("x", "a", "33384"),
        ("y", "b", "333854"),
        ("h", "", "6"),
    ]);
    for phase in [
        "shutdown",
        "reload",
        "finish1-before",
        "finish1-during",
        "finish1-after",
        "finish2-before",
        "finish2-during",
        "finish2-after",
    ] {
        exercise(&full[..9], phase, true, &["a", "b"]);
    }
    assert!(validate_pair(&full[..9], SCOPE, &["a", "b"], "unknown", true).is_err());
    for field in ["request", "turn", "context"] {
        let mut collided = full.clone();
        for row in collided.iter_mut().filter(|r| r.request == "y") {
            match field {
                "request" => row.request = "x".into(),
                "turn" if !row.turn.is_empty() => row.turn = "turn-x".into(),
                "context" if !row.context.is_empty() => row.context = "a".into(),
                _ => {}
            }
        }
        assert!(validate_pair(&collided, SCOPE, &["a", "b"], "ab", false).is_err());
    }
    let sequential = schedule(&[
        ("x", "a", "0712333384"),
        ("y", "b", "0723333854"),
        ("h", "", "6"),
    ]);
    assert!(validate_pair(&sequential, SCOPE, &["a", "b"], "ab", false).is_err());
    let rebuilt = schedule(&[
        ("x", "a", "07123333854"),
        ("h", "", "6"),
        ("y", "b", "012333354"),
        ("j", "", "6"),
    ]);
    exercise(&rebuilt, "rebuild", false, &["a", "b"]);
}
