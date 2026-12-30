// One previously interrupted child with a captured session and its still
// pending sibling. Every action crosses the real list/history grant boundary.
mod ordinary_fork_first_established {
    use super::*;

    const PENDING: &str = "00000000-0000-7000-8000-000000000009";
    const EXTRA: &str = "00000000-0000-7000-8000-000000000010";

    fn request(id: &str) -> &'static str {
        match id {
            CHILD => "established",
            PENDING => "first",
            EXTRA => "second",
            _ => panic!("unexpected owner"),
        }
    }

    fn sibling(id: &str, position: u64, claimed: bool) -> Value {
        let mut tab = if claimed {
            spent()[2].clone()
        } else {
            example_tabs(true)[2].clone()
        };
        tab["id"] = json!(id);
        tab["position"] = json!(position);
        tab
    }

    fn tabs(claimed: bool) -> Value {
        let mut all = spent();
        all.as_array_mut()
            .unwrap()
            .push(sibling(PENDING, 3, claimed));
        all
    }

    fn history(rev: u64, handle: bool, rows: &[Value]) -> Value {
        let mut h = executed(handle);
        h["ordinaryChildRevision"] = json!(rev);
        h["ordinaryRevision"] = json!(rev);
        for row in rows {
            h["ordinaryChildWitnesses"]
                .as_array_mut()
                .unwrap()
                .push(ChildTurn::from_turn(row).unwrap().witness());
            h["turns"].as_array_mut().unwrap().push(row.clone());
        }
        h
    }

    fn setup(handle: bool) -> (Ledger, Value) {
        let mut ledger = launch_child();
        let read = refresh(&mut ledger, SCOPE, spent(), executed(handle)).unwrap();
        let add = request_fork(&mut ledger, &read).unwrap();
        ledger
            .finish(add, Some(sibling(PENDING, 3, false)))
            .unwrap();
        let pair = refresh(&mut ledger, SCOPE, tabs(false), history(3, handle, &[])).unwrap();
        (ledger, pair)
    }

    fn action<'a>(read: &'a Value, id: &str, intent: &str) -> &'a Value {
        read["ordinaryChildTokens"]
            .as_array()
            .expect("child actions")
            .iter()
            .find(|a| a["intent"] == intent && a["contextId"] == id)
            .expect("eligible sibling action")
    }

    fn key<'a>(read: &'a Value, id: &str, intent: &str) -> &'a str {
        action(read, id, intent)["token"].as_str().unwrap()
    }

    fn reserve(ledger: &mut Ledger, read: &Value, id: &str, resume: bool) {
        let (intent, source, prompt) = if id != CHILD {
            ("first", None, "new branch")
        } else if resume {
            (
                "resume",
                read["turns"][1]["id"].as_str(),
                crate::chat_resume::PROMPT,
            )
        } else {
            ("send", None, "continue")
        };
        let proof = ledger
            .consume_child_if(SCOPE, id, source, key(read, id, intent), prompt, || true)
            .unwrap_or_else(|| panic!("missing {intent} reservation for {id}"));
        assert_eq!(proof["intent"], intent);
        assert_eq!(
            proof["expectedLatestTurnId"],
            if id == CHILD {
                read["turns"][1]["id"].clone()
            } else {
                Value::Null
            }
        );
        assert_eq!(
            proof["sourceTurnId"],
            json!((id != CHILD).then_some(EXAMPLE_ID))
        );
        ledger
            .bind_stream_run(id, request(id))
            .expect("one exact request");
    }

    fn pair(order: [&str; 2], resume: bool) -> Ledger {
        let (mut ledger, read) = setup(true);
        for id in order {
            reserve(&mut ledger, &read, id, resume);
        }
        assert!(ledger.multi());
        assert!(!ledger.consume_if(
            SCOPE,
            TAB,
            None,
            read["ordinarySendTokens"][0]["token"].as_str(),
            "third",
            || panic!()
        ));
        ledger
    }

    #[test]
    fn same_source_grants_are_positive_and_mutually_exclusive() {
        let (_, read) = setup(true);
        let first = action(&read, PENDING, "first");
        assert_eq!(first["firstWithEstablished"], true);
        assert!(first.get("ordinaryOnly").is_none() && first.get("paired").is_none());
        for intent in ["send", "resume"] {
            let child = action(&read, CHILD, intent);
            assert_eq!(child["paired"], true);
            assert!(
                child.get("ordinaryOnly").is_none() && child.get("firstWithEstablished").is_none()
            );
            assert_ne!(first["token"], child["token"]);
        }
    }

    #[test]
    fn established_then_first_on_one_read() {
        pair([CHILD, PENDING], false);
    }

    #[test]
    fn first_then_established_on_one_read() {
        pair([PENDING, CHILD], false);
    }

    #[test]
    fn interrupted_established_resume_and_first_use_different_grants_in_either_order() {
        pair([PENDING, CHILD], true);
        pair([CHILD, PENDING], true);
    }

    #[test]
    fn missing_session_recovery_never_shares_in_either_order() {
        for [a, b] in [[CHILD, PENDING], [PENDING, CHILD]] {
            let (mut ledger, read) = setup(false);
            let f = action(&read, PENDING, "first");
            assert_eq!(f["ordinaryOnly"], true);
            assert!(f.get("firstWithEstablished").is_none());
            let intent = |id: &str| if id == CHILD { "send" } else { "first" };
            assert!(ledger
                .consume_child_if(SCOPE, a, None, key(&read, a, intent(a)), "one", || true)
                .is_some());
            assert!(ledger
                .consume_child_if(
                    SCOPE,
                    b,
                    None,
                    key(&read, b, intent(b)),
                    "other",
                    || panic!()
                )
                .is_none());
        }
    }

    fn streaming(index: u64, id: &str) -> Value {
        let mut t = turn(index, id);
        t["status"] = json!("streaming");
        t["endedAt"] = Value::Null;
        t["harness"] = json!("codex");
        t["model"] = json!(EXAMPLE_MODEL);
        t["events"][0]["event"]["text"] = json!(if id == CHILD {
            "continue"
        } else {
            "new branch"
        });
        t
    }

    fn commit(ledger: &mut Ledger, row: &Value, start: bool) {
        let c = row["contextId"].as_str().unwrap();
        assert!(ledger.commit(SCOPE, request(c), c, row["id"].as_str().unwrap(), start));
    }

    fn capture(ledger: &mut Ledger, row: &mut Value) {
        let id = row["contextId"].as_str().unwrap();
        let receipt = ledger.capture_child(SCOPE, request(id), id, row["id"].as_str().unwrap());
        assert_eq!(receipt, id != CHILD);
        row["sessionId"] = json!(child_marker(id));
    }

    #[test]
    fn busy_reads_identify_the_available_peer_even_before_capture() {
        for (first, second) in [(CHILD, PENDING), (PENDING, CHILD)] {
            for captured in [false, true] {
                let (mut ledger, read) = setup(true);
                reserve(&mut ledger, &read, first, false);
                let claimed = first == PENDING;
                if claimed {
                    assert!(ledger.claim(SCOPE, request(PENDING), PENDING, EXAMPLE_ID));
                }
                let mut row = streaming(2, first);
                commit(&mut ledger, &row, true);
                if captured {
                    capture(&mut ledger, &mut row);
                }
                let live =
                    refresh(&mut ledger, SCOPE, tabs(claimed), history(4, true, &[row])).unwrap();
                assert!(live.get("ordinaryEditToken").is_none());
                let intent = if claimed { "resume" } else { "first" };
                let field = if claimed {
                    "paired"
                } else {
                    "firstWithEstablished"
                };
                assert_eq!(action(&live, second, intent)[field], true);
                assert!(ledger
                    .consume_child_if(
                        SCOPE,
                        second,
                        None,
                        key(&read, second, intent),
                        "stale",
                        || panic!()
                    )
                    .is_none());
                reserve(&mut ledger, &live, second, claimed);
            }
        }
    }

    #[test]
    fn first_stays_first_even_with_a_captured_handle_and_a_free_slot() {
        let (mut ledger, initial) = setup(true);
        let ticket = request_fork(&mut ledger, &initial).unwrap();
        let extra = sibling(EXTRA, 4, false);
        ledger.finish(ticket, Some(extra.clone())).unwrap();
        let with_extra = |claimed| {
            let mut all = tabs(claimed);
            all.as_array_mut().unwrap().push(extra.clone());
            all
        };
        let read = refresh(&mut ledger, SCOPE, with_extra(false), history(4, true, &[])).unwrap();
        // The original T54 grant does not include EXTRA. Even with a
        // matching token and revision, a refresh cannot widen that grant.
        let (mut old, _) = setup(true);
        let mut legacy = old
            .ready
            .take()
            .unwrap()
            .children
            .into_iter()
            .find(|g| g.context == PENDING)
            .unwrap();
        assert_eq!(legacy.wire()["firstWithEstablished"], true);
        let grant = ledger
            .ready
            .as_mut()
            .unwrap()
            .children
            .iter_mut()
            .find(|g| g.context == PENDING)
            .unwrap();
        legacy.key.clone_from(&grant.key);
        legacy.revision = grant.revision;
        *grant = legacy;
        reserve(&mut ledger, &read, PENDING, false);
        let stale = key(&read, EXTRA, "first");
        assert!(ledger
            .consume_child_if(SCOPE, EXTRA, None, stale, "second", || panic!())
            .is_none());
        assert!(ledger.claim(SCOPE, request(PENDING), PENDING, EXAMPLE_ID));
        let mut row = streaming(2, PENDING);
        commit(&mut ledger, &row, true);
        capture(&mut ledger, &mut row);
        let live = refresh(
            &mut ledger,
            SCOPE,
            with_extra(true),
            history(5, true, &[row]),
        )
        .unwrap();
        assert!(live["ordinaryChildTokens"]
            .as_array()
            .unwrap()
            .iter()
            .all(|g| g["contextId"] == CHILD));
        assert!(ledger
            .consume_child_if(SCOPE, EXTRA, None, stale, "second", || panic!())
            .is_none());
        reserve(&mut ledger, &live, CHILD, false);
    }

    #[test]
    fn interleaved_inserts_captures_and_terminal_commits_preserve_both_owners() {
        for jobs in [[CHILD, PENDING], [PENDING, CHILD]] {
            for (a, b) in [(CHILD, PENDING), (PENDING, CHILD)] {
                for [i, j] in [[0, 1], [1, 0]] {
                    let mut ledger = pair(jobs, false);
                    assert!(!ledger.claim(SCOPE, request(CHILD), CHILD, EXAMPLE_ID));
                    assert!(!ledger.claim(SCOPE, request(CHILD), PENDING, EXAMPLE_ID));
                    assert!(!ledger.claim(SCOPE, request(PENDING), CHILD, EXAMPLE_ID));
                    assert!(!ledger.claim(SCOPE, request(PENDING), PENDING, SECOND));
                    assert!(ledger.claim(SCOPE, request(PENDING), PENDING, EXAMPLE_ID));
                    assert!(!ledger.claim(SCOPE, request(PENDING), PENDING, EXAMPLE_ID));
                    let mut rows = [streaming(2, a), streaming(3, b)];
                    for row in &rows {
                        commit(&mut ledger, row, true);
                    }
                    let live =
                        refresh(&mut ledger, SCOPE, tabs(true), history(4, true, &rows)).unwrap();
                    assert!(live.get("ordinaryChildTokens").is_none());
                    assert_eq!(live["ordinarySendTokens"], json!([]));
                    for (rev, idx) in [(5, i), (6, j)] {
                        let rollback = history(rev + 1, true, &rows);
                        capture(&mut ledger, &mut rows[idx]);
                        let current =
                            refresh(&mut ledger, SCOPE, tabs(true), history(rev, true, &rows))
                                .unwrap();
                        for turn in &current["turns"].as_array().unwrap()[1..] {
                            for field in ["sessionId", "model", "harness"] {
                                assert_eq!(turn.get(field), Some(&Value::Null));
                            }
                        }
                        assert!(refresh(&mut ledger, SCOPE, tabs(true), rollback).is_none());
                    }
                    let mut swapped = history(7, true, &rows);
                    swapped["turns"][2]["sessionId"] = rows[1]["sessionId"].clone();
                    swapped["turns"][3]["sessionId"] = rows[0]["sessionId"].clone();
                    assert!(refresh(&mut ledger, SCOPE, tabs(true), swapped).is_none());
                    let mut crossed = history(7, true, &rows);
                    crossed["ordinaryChildWitnesses"]
                        .as_array_mut()
                        .unwrap()
                        .swap(1, 2);
                    assert!(refresh(&mut ledger, SCOPE, tabs(true), crossed).is_none());
                    assert!(
                        refresh(&mut ledger, SCOPE, tabs(true), history(7, true, &rows)).is_some()
                    );
                    commit(&mut ledger, &rows[i], false);
                    assert!(
                        !ledger.can_finish_status(request(rows[i]["contextId"].as_str().unwrap()))
                    );
                    commit(&mut ledger, &rows[j], false);
                    assert!(
                        ledger.can_finish_status(request(rows[j]["contextId"].as_str().unwrap()))
                    );
                }
            }
        }
    }

    fn interrupt(row: &mut Value) {
        row["status"] = json!("interrupted");
        row["endedAt"] = json!(2);
    }

    #[test]
    fn claim_across_a_split_read_requires_a_fresh_membership_snapshot() {
        let mut ledger = pair([CHILD, PENDING], false);
        let established = streaming(2, CHILD);
        commit(&mut ledger, &established, true);
        let arg = json!({"workspaceId":chat::PRIMARY});
        let list = ledger.begin(SCOPE, chat::TABS, &arg).unwrap();
        ledger.finish(list, Some(tabs(false))).unwrap();
        assert!(ledger.claim(SCOPE, request(PENDING), PENDING, EXAMPLE_ID));
        let ticket = ledger.begin(SCOPE, chat::HISTORY, &arg).unwrap();
        let history_before_b = history(5, true, std::slice::from_ref(&established));
        assert!(ledger
            .finish(ticket, Some(history_before_b.clone()))
            .is_none());
        let spent = refresh(&mut ledger, SCOPE, tabs(true), history_before_b).unwrap();
        assert!(spent.get("ordinaryChildTokens").is_none());
        assert_eq!(spent["ordinarySendTokens"], json!([]));
        let row = streaming(3, PENDING);
        commit(&mut ledger, &row, true);
        let h = history(7, true, &[established, row]);
        assert!(refresh(&mut ledger, SCOPE, tabs(false), h.clone()).is_none());
        assert!(refresh(&mut ledger, SCOPE, tabs(true), h).is_some());
    }

    // A confirmation dialog can outlive its target. Normal completion and
    // interruption both deliver turn_end. Only the committed status separates them.
    fn natural_completion(id: &str, peer: &str) {
        let mut ledger = pair([id, peer], false);
        assert!(ledger.claim(SCOPE, request(PENDING), PENDING, EXAMPLE_ID));
        let mut rows = [streaming(2, id), streaming(3, peer)];
        for row in &mut rows {
            commit(&mut ledger, row, true);
            capture(&mut ledger, row);
        }
        let job = request(id);
        let row = &mut rows[0];
        let turn_id = row["id"].clone();
        assert!(ledger.observe_bound(job, id, &json!({"kind":"started","turnId":turn_id})));
        for (index, delta) in SCRIPT.iter().enumerate() {
            let event = json!({"kind":"text","delta":delta});
            assert!(ledger.observe_bound(job, id, &json!({"kind":"event","event":event})));
            row["events"].as_array_mut().unwrap().push(json!({
                "id":format!("00000000-0000-7000-8004-{index:012}"),
                "ts":1,"turnId":turn_id,"kind":"text","event":event
            }));
        }
        row["status"] = json!("completed");
        row["endedAt"] = json!(2);
        commit(&mut ledger, row, false);
        assert!(!ledger.can_finish_status(job));
        assert!(ledger.observe_bound(
            job,
            id,
            &json!({"kind":"event","event":{"kind":"turn_end"}})
        ));
        ledger.release(SCOPE.1, job);
        let read = refresh(&mut ledger, SCOPE, tabs(true), history(5, true, &rows))
            .expect("verified completion");
        assert_eq!(read["turns"][2]["status"], "completed");
        assert_eq!(read["turns"][3]["status"], "streaming");
        assert!(read.get("ordinaryEditToken").is_none());
        assert!(
            read.get("ordinaryCloseTokens").is_none(),
            "natural completion must not grant active close"
        );
    }

    #[test]
    fn natural_completion_of_established_child_cannot_authorize_close_during_first() {
        natural_completion(CHILD, PENDING);
    }

    #[test]
    fn natural_completion_of_first_cannot_authorize_close_during_established_reply() {
        natural_completion(PENDING, CHILD);
    }

    #[test]
    fn release_checks_the_actual_interrupted_owner_before_offering_resume_or_close() {
        for target in [0, 1] {
            let mut ledger = pair([PENDING, CHILD], false);
            let mut rows = [streaming(2, PENDING), streaming(3, CHILD)];
            assert!(ledger.claim(SCOPE, request(PENDING), PENDING, EXAMPLE_ID));
            for row in &mut rows {
                commit(&mut ledger, row, true);
                capture(&mut ledger, row);
            }
            let id = [PENDING, CHILD][target];
            let peer = [CHILD, PENDING][target];
            let row = &mut rows[target];
            let started = json!({"kind":"started","turnId":row["id"]});
            assert!(!ledger.observe_bound(request(id), peer, &started));
            assert!(ledger.observe_bound(request(id), id, &started));
            commit(&mut ledger, row, false);
            assert!(ledger.observe_bound(
                request(id),
                id,
                &json!({"kind":"event","event":{"kind":"turn_end"}})
            ));
            ledger.release(SCOPE.1, request(id));
            interrupt(row);
            let read = refresh(&mut ledger, SCOPE, tabs(true), history(5, true, &rows)).unwrap();
            assert!(read.get("ordinaryEditToken").is_none());
            let close = &read["ordinaryCloseTokens"][0];
            assert_eq!(close["contextId"], id);
            assert_eq!(close["turnId"], rows[target]["id"]);
            assert!(ledger
                .admit(
                    SCOPE,
                    chat_edit::CLOSE,
                    &json!({"contextId":peer}),
                    close["token"].as_str()
                )
                .is_none());
            let resume = action(&read, id, "resume");
            assert_eq!(resume["paired"], true);
            assert_eq!(resume["expectedLatestTurnId"], rows[target]["id"]);
            let token = resume["token"].as_str().unwrap();
            for index in [1 - target, target] {
                let source = rows[index]["id"].as_str();
                let bound = ledger.consume_child_if(
                    SCOPE,
                    id,
                    source,
                    token,
                    crate::chat_resume::PROMPT,
                    || true,
                );
                assert_eq!(bound.is_some(), index == target);
            }
            assert!(ledger.multi());
        }
    }

    #[test]
    fn retired_receipts_prove_only_reachable_session_and_seed_progress() {
        for phase in 0..=4 {
            let mut ledger = pair([CHILD, PENDING], false);
            let mut established = streaming(2, CHILD);
            let mut first = streaming(3, PENDING);
            commit(&mut ledger, &established, true);
            capture(&mut ledger, &mut established);
            if phase >= 1 {
                assert!(ledger.claim(SCOPE, request(PENDING), PENDING, EXAMPLE_ID));
            }
            if phase >= 2 {
                commit(&mut ledger, &first, true);
            }
            if phase >= 3 {
                capture(&mut ledger, &mut first);
            }
            if phase >= 4 {
                commit(&mut ledger, &first, false);
                interrupt(&mut first);
            }
            let mut rows = vec![established];
            if phase >= 2 {
                rows.push(first);
            }
            refresh(
                &mut ledger,
                SCOPE,
                tabs(phase >= 1),
                history(4, true, &rows),
            )
            .unwrap();
            ledger.retire(|_| true);
            for row in &mut rows {
                interrupt(row);
            }
            let next = (2, 2);
            let mut rolled = rows.clone();
            rolled[0]["sessionId"] = Value::Null;
            assert!(refresh(
                &mut ledger,
                next,
                tabs(phase >= 1),
                history(1, true, &rolled)
            )
            .is_none());
            if phase >= 1 {
                assert!(
                    refresh(&mut ledger, next, tabs(false), history(1, true, &rows[..1])).is_none()
                );
            }
            if phase >= 2 {
                assert!(
                    refresh(&mut ledger, next, tabs(true), history(1, true, &rows[..1])).is_none()
                );
            }
            let recovered =
                refresh(&mut ledger, next, tabs(phase >= 1), history(1, true, &rows)).unwrap();
            assert_eq!(action(&recovered, CHILD, "resume")["paired"], true);
            match phase {
                0 => assert_eq!(
                    action(&recovered, PENDING, "first")["firstWithEstablished"],
                    true
                ),
                1 => assert!(recovered["ordinarySendTokens"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|g| g["contextId"] == PENDING)),
                _ => assert_eq!(
                    action(&recovered, PENDING, "resume")
                        .get("paired")
                        .is_some(),
                    phase >= 3
                ),
            }
            let replay =
                refresh(&mut ledger, next, tabs(phase >= 1), history(2, true, &rows)).unwrap();
            assert_eq!(recovered["turns"], replay["turns"]);
            assert!(!ledger.claim(SCOPE, request(PENDING), PENDING, EXAMPLE_ID));
        }
    }

    #[test]
    fn checkout_revocation_allows_only_bound_private_settlement() {
        let mut ledger = pair([CHILD, PENDING], false);
        assert!(ledger.claim(SCOPE, request(PENDING), PENDING, EXAMPLE_ID));
        let rows = [streaming(2, CHILD), streaming(3, PENDING)];
        for row in &rows {
            commit(&mut ledger, row, true);
        }
        ledger.revoke_grants(|_| true);
        for (idx, id) in [CHILD, PENDING].into_iter().enumerate() {
            let own = rows[idx]["id"].as_str().unwrap();
            let other = rows[1 - idx]["id"].as_str().unwrap();
            assert!(!ledger.can_release(SCOPE, request(id)));
            assert!(!ledger.commit(SCOPE, request(id), id, other, false));
            assert!(!ledger.commit((1, 2), request(id), id, own, false));
            commit(&mut ledger, &rows[idx], false);
            assert!(!ledger.commit(SCOPE, request(id), id, own, false));
            assert!(ledger.can_release(SCOPE, request(id)));
            assert_eq!(ledger.can_finish_status(request(id)), idx == 1);
        }
    }

    #[test]
    fn unrelated_or_stale_permissions_cannot_claim_a_sibling_slot() {
        for (initiator, other, intent) in [(CHILD, PENDING, "first"), (PENDING, CHILD, "send")] {
            let (mut ledger, old) = setup(true);
            let current = refresh(&mut ledger, SCOPE, tabs(false), history(4, true, &[])).unwrap();
            reserve(&mut ledger, &current, initiator, false);
            let fresh = key(&current, other, intent);
            let used = key(
                &current,
                initiator,
                if initiator == CHILD { "send" } else { "first" },
            );
            for (scope, target, token) in [
                ((1, 2), other, fresh),
                ((2, 1), other, fresh),
                (SCOPE, other, key(&old, other, intent)),
                (SCOPE, other, used),
                (SCOPE, initiator, used),
                (SCOPE, initiator, fresh),
                (SCOPE, TAB, fresh),
            ] {
                assert!(ledger
                    .consume_child_if(scope, target, None, token, "bad", || panic!())
                    .is_none());
            }
            reserve(&mut ledger, &current, other, false);
        }
    }

    #[test]
    fn replacement_first_needs_a_new_read_while_the_established_child_continues() {
        let (mut ledger, initial) = setup(true);
        let ticket = request_fork(&mut ledger, &initial).unwrap();
        let extra = sibling(EXTRA, 4, false);
        ledger.finish(ticket, Some(extra.clone())).unwrap();
        let mut all = tabs(false);
        all.as_array_mut().unwrap().push(extra);
        let read = refresh(&mut ledger, SCOPE, all.clone(), history(4, true, &[])).unwrap();
        reserve(&mut ledger, &read, CHILD, false);
        reserve(&mut ledger, &read, PENDING, false);
        let mut rows = vec![streaming(2, CHILD), streaming(3, PENDING)];
        commit(&mut ledger, &rows[0], true);
        assert!(ledger.claim(SCOPE, request(PENDING), PENDING, EXAMPLE_ID));
        commit(&mut ledger, &rows[1], true);
        capture(&mut ledger, &mut rows[1]);
        commit(&mut ledger, &rows[1], false);
        ledger.release(SCOPE.1, request(PENDING));
        interrupt(&mut rows[1]);
        all[3] = sibling(PENDING, 3, true);
        let old = key(&read, EXTRA, "first");
        assert!(ledger
            .consume_child_if(SCOPE, EXTRA, None, old, "second", || panic!())
            .is_none());
        let renewed = refresh(&mut ledger, SCOPE, all.clone(), history(5, true, &rows)).unwrap();
        assert_eq!(
            action(&renewed, EXTRA, "first")["firstWithEstablished"],
            true
        );
        assert!(ledger
            .consume_child_if(SCOPE, EXTRA, None, old, "second", || panic!())
            .is_none());
        reserve(&mut ledger, &renewed, EXTRA, false);
        assert!(!ledger.claim(SCOPE, request(PENDING), EXTRA, EXAMPLE_ID));
        assert!(ledger.claim(SCOPE, request(EXTRA), EXTRA, EXAMPLE_ID));
        rows.push(streaming(4, EXTRA));
        commit(&mut ledger, &rows[2], true);
        capture(&mut ledger, &mut rows[2]);
        // Deliberately capture the original E only after F2 overtakes it.
        capture(&mut ledger, &mut rows[0]);
        all[4] = sibling(EXTRA, 4, true);
        let live = refresh(&mut ledger, SCOPE, all, history(6, true, &rows)).unwrap();
        assert!(live.get("ordinaryChildTokens").is_none());
        assert_eq!(live["turns"].as_array().unwrap().len(), 5);
    }
}
