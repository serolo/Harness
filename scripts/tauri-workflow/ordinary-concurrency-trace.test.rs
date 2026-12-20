// Compiled together with the private verifier up to fn ordinary_concurrency.
// Use one test because CHAT_TRACE belongs to one synthetic launch.
#[test]
fn verify_last_commit_status() {
    let mut bad_positions = vec![];
    for (phase, first, last) in [
        ("ab", "a", "b"),
        ("ba", "b", "a"),
        ("together", "a", "b"),
        ("together", "b", "a"),
        ("stop", "resume", "b"),
        ("close", "a", "b"),
        ("force", "b", "a"),
    ] {
        let mut trace = vec![("a", 1), ("a", 2), ("a", 3), ("b", 2), ("b", 3)];
        if phase == "stop" {
            trace.extend([("a", 4), ("resume", 2), ("resume", 3)]);
        }
        if phase != "close" && phase != "force" {
            trace.extend([(first, 3); 3]);
        }
        trace.push((first, 4));
        trace.extend([(last, 3); 3]);
        // Status is sent by the committing transaction before the final stream frame.
        let committed = trace.len();
        trace.extend([(last, 4), ("history", 6)]);
        for pos in 5..=committed + 1 {
            CHAT_TRACE.lock().unwrap().clear();
            let mut current = trace.clone();
            current.insert(pos, (last, 5));
            for (idx, (id, event)) in current.into_iter().enumerate() {
                concurrent_event(id, event);
                if idx == 4 {
                    assert!(overlap().is_ok());
                }
            }
            let accepted = check_concurrent_status(phase).is_ok();
            if pos == committed {
                assert!(accepted, "{phase}: valid last commit refused");
                for index in [0, committed] {
                    let entry = CHAT_TRACE.lock().unwrap().remove(index);
                    assert!(check_concurrent_status(phase).is_err());
                    CHAT_TRACE.lock().unwrap().insert(index, entry.clone());
                    CHAT_TRACE.lock().unwrap().insert(index, entry.clone());
                    assert!(check_concurrent_status(phase).is_err());
                    CHAT_TRACE.lock().unwrap().remove(index);
                    CHAT_TRACE.lock().unwrap()[index].0 = "other-owner".into();
                    assert!(check_concurrent_status(phase).is_err());
                    CHAT_TRACE.lock().unwrap()[index] = entry;
                }
                concurrent_event("history", 6);
                assert!(check_concurrent_status(phase).is_err());
            } else if accepted {
                bad_positions.push((phase, pos));
            }
        }
    }
    assert!(
        bad_positions.is_empty(),
        "accepted out-of-order attention {bad_positions:?}"
    );
}
