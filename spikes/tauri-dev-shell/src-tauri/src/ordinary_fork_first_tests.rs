// Use the real list/history grant boundary with a committed pending child.
// The legacy child-only read lacks ordinaryRevision and must stay exclusive.
mod ordinary_fork_first {
    use super::*;

    fn pending() -> (Ledger, Value) {
        let mut ledger = Ledger::default();
        prepare_child(&mut ledger);
        let mut raw = pending_history(2);
        raw["ordinaryRevision"] = json!(2);
        let read = refresh(&mut ledger, SCOPE, example_tabs(true), raw).unwrap();
        assert_eq!(read["ordinarySendTokens"][0]["contextId"], TAB);
        assert_eq!(read["ordinaryChildTokens"][0]["intent"], "first");
        (ledger, read)
    }

    fn ordinary(ledger: &mut Ledger, read: &Value) -> bool {
        ledger.consume_if(
            SCOPE,
            TAB,
            None,
            read["ordinarySendTokens"][0]["token"].as_str(),
            "ordinary",
            || true,
        )
    }

    fn first(ledger: &mut Ledger, read: &Value) -> bool {
        let key = read["ordinaryChildTokens"][0]["token"].as_str().unwrap();
        let action = ledger.consume_child_if(SCOPE, CHILD, None, key, "fork", || true);
        if let Some(binding) = action {
            assert_eq!(binding["sourceTurnId"], EXAMPLE_ID);
            assert_eq!(binding["contextId"], CHILD);
            assert_eq!(binding["expectedLatestTurnId"], Value::Null);
            true
        } else {
            false
        }
    }

    #[test]
    fn first_send_can_join_ordinary() {
        let (mut ledger, read) = pending();
        assert!(ordinary(&mut ledger, &read));
        assert!(first(&mut ledger, &read));
        assert!(ledger.multi());
    }

    #[test]
    fn ordinary_can_join_first_send() {
        let (mut ledger, read) = pending();
        assert!(first(&mut ledger, &read));
        assert!(ordinary(&mut ledger, &read));
        assert!(ledger.multi());
    }

    #[test]
    fn first_grant_only_allows_an_ordinary_peer() {
        let (mut ledger, read) = pending();
        let grant = &read["ordinaryChildTokens"][0];
        assert_eq!(grant["ordinaryOnly"], true);
        assert!(grant.get("paired").is_none());
        let key = grant["token"].as_str().unwrap();
        for (scope, context, source) in [
            ((1, 2), CHILD, None),
            ((2, 1), CHILD, None),
            (SCOPE, CHILD, Some(EXAMPLE_ID)),
            (SCOPE, TAB, None),
            (SCOPE, SECOND, None),
        ] {
            assert!(ledger
                .consume_child_if(scope, context, source, key, "fork", || panic!())
                .is_none());
        }
        assert!(first(&mut ledger, &read));
        assert!(!first(&mut ledger, &read));
        assert!(ordinary(&mut ledger, &read));
        assert!(!ordinary(&mut ledger, &read));
        assert!(!first(&mut ledger, &read));
    }

    #[test]
    fn pending_grants_pair_only_with_positively_authorized_child_continuations() {
        const OTHER: &str = "00000000-0000-7000-8000-000000000009";
        for established in [false, true] {
            for first_context in [CHILD, OTHER] {
                let (mut ledger, mut tabs, mut raw) = if established {
                    (launch_child(), spent(), executed(true))
                } else {
                    let mut ledger = Ledger::default();
                    prepare_child(&mut ledger);
                    (ledger, example_tabs(true), pending_history(2))
                };
                raw["ordinaryRevision"] = json!(2);
                let read = refresh(&mut ledger, SCOPE, tabs.clone(), raw.clone()).unwrap();
                let ticket = request_fork(&mut ledger, &read).unwrap();
                let mut sibling = example_tabs(true)[2].clone();
                sibling["id"] = json!(OTHER);
                sibling["position"] = json!(3);
                ledger.finish(ticket, Some(sibling.clone())).unwrap();
                tabs.as_array_mut().unwrap().push(sibling);
                raw["ordinaryRevision"] = json!(3);
                raw["ordinaryChildRevision"] = json!(3);
                let read = refresh(&mut ledger, SCOPE, tabs, raw).unwrap();
                if !established {
                    // Exercise the earlier ordinary-only authority against two
                    // eligible siblings. Restrict one side at a time so that
                    // unilateral firstWithFirst never authorizes the pair.
                    let (mut old, _) = pending();
                    let mut legacy = old.ready.take().unwrap().children.pop().unwrap();
                    assert_eq!(legacy.wire()["ordinaryOnly"], true);
                    let grant = ledger
                        .ready
                        .as_mut()
                        .unwrap()
                        .children
                        .iter_mut()
                        .find(|g| g.context == CHILD)
                        .unwrap();
                    legacy.key.clone_from(&grant.key);
                    legacy.revision = grant.revision;
                    *grant = legacy;
                }
                let key = |ctx: &str| {
                    read["ordinaryChildTokens"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .find(|g| g["contextId"] == ctx && g["intent"] != "resume")
                        .unwrap()["token"]
                        .as_str()
                        .unwrap()
                };
                let other = if first_context == CHILD { OTHER } else { CHILD };
                assert!(ledger
                    .consume_child_if(
                        SCOPE,
                        first_context,
                        None,
                        key(first_context),
                        "new",
                        || true
                    )
                    .is_some());
                if established {
                    assert!(read["ordinaryChildTokens"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .any(|g| g["contextId"] == OTHER && g["firstWithEstablished"] == true));
                    assert!(ledger
                        .consume_child_if(SCOPE, other, None, key(other), "second", || true)
                        .is_some());
                    assert!(!ordinary(&mut ledger, &read));
                } else {
                    assert!(ledger
                        .consume_child_if(SCOPE, other, None, key(other), "bad", || panic!())
                        .is_none());
                    assert!(ordinary(&mut ledger, &read));
                }
                assert!(ledger.multi());
            }
        }
    }

    fn reserve_pair(fork_first: bool) -> Ledger {
        let (mut ledger, read) = pending();
        let mut order = [CHILD, TAB];
        if !fork_first {
            order.reverse();
        }
        for context in order {
            let request = if context == CHILD {
                assert!(first(&mut ledger, &read));
                "fork-job"
            } else {
                assert!(ordinary(&mut ledger, &read));
                "ordinary-job"
            };
            let bound = ledger.bind_stream_run(context, request).expect("bind once");
            assert_eq!(bound["contextId"], context);
            assert!(ledger.bind_stream_run(context, "second-id").is_none());
        }
        ledger
    }

    fn streaming(index: u64, context: &str) -> Value {
        let mut row = turn(index, context);
        row["status"] = json!("streaming");
        row["endedAt"] = Value::Null;
        let text = if context == CHILD {
            row["harness"] = json!("codex");
            row["model"] = json!(EXAMPLE_MODEL);
            "fork"
        } else {
            "ordinary"
        };
        row["events"][0]["event"]["text"] = json!(text);
        row
    }

    fn snapshot(rows: &[Value], revision: u64) -> (Value, Value) {
        let mut tabs = spent();
        let mut raw = example_history();
        raw["ordinaryRevision"] = json!(revision);
        for row in rows {
            if row["contextId"] == CHILD {
                raw["ordinaryChildRevision"] = json!(revision);
                raw["ordinaryChildWitnesses"] =
                    json!([ChildTurn::from_turn(row).unwrap().witness()]);
            } else {
                tabs[0]["label"] = json!("ordinary");
            }
            raw["turns"].as_array_mut().unwrap().push(row.clone());
        }
        (tabs, raw)
    }

    fn read_live(ledger: &mut Ledger, rows: &[Value], revision: u64) -> Option<Value> {
        let (tabs, raw) = snapshot(rows, revision);
        refresh(ledger, SCOPE, tabs, raw)
    }

    fn interrupt(row: &mut Value) {
        row["status"] = json!("interrupted");
        row["endedAt"] = json!(2);
    }

    fn claim(ledger: &mut Ledger) {
        assert!(ledger.claim(SCOPE, "fork-job", CHILD, EXAMPLE_ID));
    }

    fn capture(ledger: &mut Ledger, row: &mut Value) {
        assert!(ledger.capture_child(SCOPE, "fork-job", CHILD, row["id"].as_str().unwrap()));
        row["sessionId"] = json!(child_marker(CHILD));
    }

    fn commit(ledger: &mut Ledger, row: &Value, admit: bool) {
        let context = row["contextId"].as_str().unwrap();
        let job = if context == CHILD {
            "fork-job"
        } else {
            "ordinary-job"
        };
        assert!(ledger.commit(SCOPE, job, context, row["id"].as_str().unwrap(), admit));
    }

    #[test]
    fn private_claim_and_capture_cannot_be_skipped_replayed_or_crossed() {
        let mut ledger = reserve_pair(true);
        let mut child = streaming(1, CHILD);
        let fork_id = child["id"].as_str().unwrap().to_owned();
        let ordinary = streaming(2, TAB);
        let ordinary_id = ordinary["id"].as_str().unwrap();
        for (scope, request, context, source) in [
            ((2, 1), "fork-job", CHILD, EXAMPLE_ID),
            ((1, 2), "fork-job", CHILD, EXAMPLE_ID),
            (SCOPE, "", CHILD, EXAMPLE_ID),
            (SCOPE, "fork-job", CHILD, SECOND),
            (SCOPE, "fork-job", TAB, EXAMPLE_ID),
            (SCOPE, "ordinary-job", CHILD, EXAMPLE_ID),
            (SCOPE, "ordinary-job", TAB, EXAMPLE_ID),
        ] {
            assert!(!ledger.claim(scope, request, context, source));
        }
        assert!(!ledger.commit(SCOPE, "fork-job", CHILD, &fork_id, true));
        assert!(!ledger.capture_child(SCOPE, "fork-job", CHILD, &fork_id));
        claim(&mut ledger);
        assert!(!ledger.claim(SCOPE, "fork-job", CHILD, EXAMPLE_ID));
        assert!(!ledger.commit(SCOPE, "fork-job", CHILD, &fork_id, false));
        assert!(!ledger.capture_child(SCOPE, "fork-job", CHILD, &fork_id));
        commit(&mut ledger, &child, true);
        commit(&mut ledger, &ordinary, true);
        for (scope, request, context, id) in [
            ((2, 1), "fork-job", CHILD, fork_id.as_str()),
            ((1, 2), "fork-job", CHILD, fork_id.as_str()),
            (SCOPE, "fork-job", CHILD, ordinary_id),
            (SCOPE, "fork-job", TAB, &fork_id),
            (SCOPE, "ordinary-job", CHILD, &fork_id),
            (SCOPE, "ordinary-job", TAB, ordinary_id),
        ] {
            assert!(!ledger.capture_child(scope, request, context, id));
        }
        capture(&mut ledger, &mut child);
        assert!(!ledger.capture_child(SCOPE, "fork-job", CHILD, &fork_id));
        commit(&mut ledger, &child, false);
        assert!(!ledger.capture_child(SCOPE, "fork-job", CHILD, &fork_id));
        assert!(!ledger.claim(SCOPE, "fork-job", CHILD, EXAMPLE_ID));
        assert!(!ledger.can_finish_status("fork-job"));
        commit(&mut ledger, &ordinary, false);
        assert!(ledger.can_finish_status("ordinary-job"));
    }

    #[test]
    fn a_claim_only_is_never_a_working_owner() {
        for phase in 0..=3 {
            let mut ledger = reserve_pair(false);
            let ordinary = streaming(1, TAB);
            let mut child = streaming(2, CHILD);
            commit(&mut ledger, &ordinary, true);
            if phase >= 1 {
                claim(&mut ledger);
            }
            if phase >= 2 {
                commit(&mut ledger, &child, true);
            }
            if phase >= 3 {
                capture(&mut ledger, &mut child);
            }
            commit(&mut ledger, &ordinary, false);
            assert_eq!(ledger.can_finish_status("ordinary-job"), phase < 2);
            if phase >= 2 {
                commit(&mut ledger, &child, false);
                assert!(ledger.can_finish_status("fork-job"));
                assert!(!ledger.capture_child(
                    SCOPE,
                    "fork-job",
                    CHILD,
                    child["id"].as_str().unwrap()
                ));
            }
        }
    }

    #[test]
    fn both_insert_orders_preserve_captured_first_turn_and_sibling_prefixes() {
        for first_reserved in [false, true] {
            for first_inserted in [false, true] {
                let mut ledger = reserve_pair(first_reserved);
                let mut rows = if first_inserted {
                    [streaming(1, CHILD), streaming(2, TAB)]
                } else {
                    [streaming(1, TAB), streaming(2, CHILD)]
                };
                let child = usize::from(!first_inserted);
                claim(&mut ledger);
                for row in &rows {
                    commit(&mut ledger, row, true);
                }
                let mut reversed = rows.clone();
                reversed.swap(0, 1);
                reversed[0]["idx"] = json!(1);
                reversed[1]["idx"] = json!(2);
                assert!(read_live(&mut ledger, &reversed, 4).is_none());
                let pre = read_live(&mut ledger, &rows, 4)
                    .expect("both committed without started frames");
                assert_eq!(pre["ordinarySendTokens"], json!([]));
                assert!(pre.get("ordinaryChildTokens").is_none());
                let provisional = rows.clone();
                capture(&mut ledger, &mut rows[child]);
                let live = read_live(&mut ledger, &rows, 6)
                    .expect("legitimate capture by older or younger row");
                for key in ["harness", "model", "sessionId"] {
                    assert_eq!(live["turns"][1 + child].get(key), Some(&Value::Null));
                }
                assert!(read_live(&mut ledger, &provisional, 8).is_none());
                for idx in 0..2 {
                    let mut changed = rows.clone();
                    changed[idx]["events"][0]["id"] = turn(9, TAB)["events"][0]["id"].clone();
                    assert!(read_live(&mut ledger, &changed, 8).is_none());
                }
                let (tabs, raw) = snapshot(&rows, 8);
                for session in [SESSION.to_owned(), child_marker(TAB)] {
                    let mut forged = raw.clone();
                    forged["turns"][child + 1]["sessionId"] = json!(session);
                    assert!(refresh(&mut ledger, SCOPE, tabs.clone(), forged).is_none());
                }
                for (ctx, job, index) in
                    [(TAB, "ordinary-job", 1 - child), (CHILD, "fork-job", child)]
                {
                    assert!(!ledger.observe_bound(
                        job,
                        ctx,
                        &json!({"kind":"started","turnId":rows[1-index]["id"]})
                    ));
                    let frame = json!({"kind":"started","turnId":rows[index]["id"]});
                    assert!(ledger.observe_bound(job, ctx, &frame));
                    assert!(!ledger.observe_bound(job, ctx, &frame));
                }
            }
        }
    }

    #[test]
    fn claim_and_sibling_title_survive_split_read_without_proving_an_insertion() {
        let mut ledger = reserve_pair(false);
        let mut ordinary = streaming(1, TAB);
        commit(&mut ledger, &ordinary, true);
        claim(&mut ledger);
        let arg = json!({"workspaceId":chat::PRIMARY});
        let list = ledger.begin(SCOPE, chat::TABS, &arg).unwrap();
        let (tabs, _) = snapshot(&[ordinary.clone()], 4);
        ledger
            .finish(list, Some(tabs))
            .expect("title and spent tab");
        let history = ledger.begin(SCOPE, chat::HISTORY, &arg).unwrap();
        assert!(ledger.finish(history, None).is_none());
        ledger.retire(|scope| scope == SCOPE);
        let next = (2, 2);
        interrupt(&mut ordinary);
        let (tabs, raw) = snapshot(&[ordinary], 1);
        let mut rollback = example_tabs(true);
        rollback[0]["label"] = json!("ordinary");
        let mut stale = raw.clone();
        stale["ordinaryChildRevision"] = json!(1);
        stale["ordinaryChildWitnesses"] = json!([]);
        assert!(refresh(&mut ledger, next, rollback, stale).is_none());
        let fresh =
            refresh(&mut ledger, next, tabs, raw).expect("spent empty, sibling interrupted");
        assert!(fresh.get("ordinaryChildTokens").is_none());
        let empty = fresh["ordinarySendTokens"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["contextId"] == CHILD)
            .unwrap();
        assert!(!ledger.consume_if(
            SCOPE,
            CHILD,
            None,
            empty["token"].as_str(),
            "fresh",
            || panic!()
        ));
        assert!(ledger.consume_if(next, CHILD, None, empty["token"].as_str(), "fresh", || true));
    }

    #[test]
    fn startup_preserves_the_last_acknowledged_floor_and_only_reachable_successors() {
        for phase in 0..=4 {
            let mut ledger = reserve_pair(true);
            let mut ordinary = streaming(1, TAB);
            let mut child = streaming(2, CHILD);
            commit(&mut ledger, &ordinary, true);
            if phase >= 1 {
                claim(&mut ledger);
            }
            if phase >= 2 {
                commit(&mut ledger, &child, true);
            }
            if phase >= 3 {
                capture(&mut ledger, &mut child);
            }
            if phase >= 4 {
                commit(&mut ledger, &child, false);
            }
            ledger.retire(|_| true);
            assert!(!ledger.claim(SCOPE, "fork-job", CHILD, EXAMPLE_ID));
            assert!(!ledger.capture_child(SCOPE, "fork-job", CHILD, child["id"].as_str().unwrap()));
            let next = (2, 2);
            interrupt(&mut ordinary);
            interrupt(&mut child);
            if phase >= 2 {
                let (tabs, raw) = snapshot(&[ordinary.clone()], 1);
                assert!(refresh(&mut ledger, next, tabs, raw).is_none());
            }
            if phase >= 3 {
                let mut rolled = child.clone();
                rolled["sessionId"] = Value::Null;
                let (tabs, raw) = snapshot(&[ordinary.clone(), rolled], 1);
                assert!(refresh(&mut ledger, next, tabs, raw).is_none());
            }
            // With A acknowledged a crash can hide B's receipt, with B it can hide C's.
            let (tabs, raw) = if phase == 0 {
                snapshot(&[ordinary], 1)
            } else {
                if phase == 2 {
                    child["sessionId"] = json!(child_marker(CHILD));
                }
                snapshot(&[ordinary, child], 1)
            };
            let read = refresh(&mut ledger, next, tabs, raw).expect("committed successor");
            assert_eq!(read["ordinaryResumeTokens"][0]["contextId"], TAB);
            if phase == 0 {
                assert!(read.get("ordinaryChildTokens").is_none());
            } else {
                let grants = read["ordinaryChildTokens"].as_array().unwrap();
                assert!(grants
                    .iter()
                    .all(|g| g["intent"] != "first" && g["contextId"] == CHILD));
                assert_eq!(grants[0].get("paired").is_some(), phase >= 2);
            }
        }
    }

    #[test]
    fn verified_interruption_authorizes_only_its_own_close_or_ordinary_resume() {
        for (target, job) in [(TAB, "ordinary-job"), (CHILD, "fork-job")] {
            let mut ledger = reserve_pair(true);
            let mut rows = [streaming(1, CHILD), streaming(2, TAB)];
            claim(&mut ledger);
            for row in &rows {
                commit(&mut ledger, row, true);
            }
            if target == TAB {
                capture(&mut ledger, &mut rows[0]);
            }
            let idx = usize::from(target == TAB);
            let id = rows[idx]["id"].as_str().unwrap().to_owned();
            assert!(ledger.observe_bound(job, target, &json!({"kind":"started","turnId":id})));
            commit(&mut ledger, &rows[idx], false);
            assert!(ledger.observe_bound(
                job,
                target,
                &json!({"kind":"event","event":{"kind":"turn_end"}})
            ));
            ledger.release(SCOPE.1, job);
            interrupt(&mut rows[idx]);
            let read = read_live(&mut ledger, &rows, 4).expect("one verified interruption");
            assert!(read.get("ordinaryEditToken").is_none());
            assert!(read.get("ordinaryChildTokens").is_none());
            let closes = read["ordinaryCloseTokens"].as_array().unwrap();
            assert_eq!(closes.len(), 1);
            assert_eq!(closes[0]["contextId"], target);
            assert_eq!(closes[0]["turnId"], id);
            let token = closes[0]["token"].as_str();
            let other = &rows[1 - idx]["contextId"];
            assert!(ledger
                .admit(SCOPE, chat_edit::CLOSE, &json!({"contextId":other}), token)
                .is_none());
            if target == TAB {
                let resume = read["ordinaryResumeTokens"][0]["token"].as_str();
                assert!(!ledger.consume_if(
                    SCOPE,
                    TAB,
                    rows[0]["id"].as_str(),
                    resume,
                    crate::chat_resume::PROMPT,
                    || panic!()
                ));
                assert!(ledger.consume_if(
                    SCOPE,
                    TAB,
                    Some(&id),
                    resume,
                    crate::chat_resume::PROMPT,
                    || true
                ));
                assert!(ledger.multi());
                assert!(ledger
                    .admit(SCOPE, chat_edit::CLOSE, &json!({"contextId":target}), token)
                    .is_none());
            } else {
                assert_eq!(read["ordinarySendTokens"], json!([]));
                let ticket = ledger
                    .admit(SCOPE, chat_edit::CLOSE, &json!({"contextId":target}), token)
                    .unwrap();
                assert_eq!(ledger.pending_close(ticket), Some(id.as_str()));
            }
        }
    }

    #[test]
    fn revoked_checkout_drops_the_free_slot_grant_and_drains_only_bound_receipts() {
        let (mut ledger, read) = pending();
        assert!(first(&mut ledger, &read));
        ledger.bind_stream_run(CHILD, "fork-job").unwrap();
        claim(&mut ledger);
        let child = streaming(1, CHILD);
        commit(&mut ledger, &child, true);
        ledger.revoke_grants(|scope| scope == SCOPE);
        assert!(!ordinary(&mut ledger, &read));
        assert!(!ledger.can_release(SCOPE, "fork-job"));
        assert!(!ledger.commit(
            (2, 1),
            "fork-job",
            CHILD,
            child["id"].as_str().unwrap(),
            false
        ));
        commit(&mut ledger, &child, false);
        assert!(ledger.can_release(SCOPE, "fork-job"));
        assert!(!ordinary(&mut ledger, &read));
    }
}
