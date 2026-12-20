// Drive the same list, history, grant and frame boundary as the ordinary shell.
// Give the children identical labels and the same parent, but separate claims.
mod ordinary_fork_pair {
    use super::*;

    const OTHER: &str = "00000000-0000-7000-8000-000000000009";

    fn token<'a>(read: &'a Value, context: &str, intent: &str) -> &'a str {
        read["ordinaryChildTokens"]
            .as_array()
            .unwrap()
            .iter()
            .find(|grant| grant["contextId"] == context && grant["intent"] == intent)
            .expect("missing child action")["token"]
            .as_str()
            .unwrap()
    }

    fn pair_tabs() -> Value {
        let mut rows = spent();
        let mut sibling = rows[2].clone();
        sibling["id"] = json!(OTHER);
        sibling["position"] = json!(3);
        rows.as_array_mut().unwrap().push(sibling);
        rows
    }

    fn history(revision: u64, second_handle: bool, rows: &[Value]) -> Value {
        let mut raw = executed(true);
        raw["ordinaryChildRevision"] = json!(revision);
        raw["ordinaryRevision"] = json!(revision);
        let mut other = turn(2, OTHER);
        other["sessionId"] = json!(second_handle.then(|| child_marker(OTHER)));
        other["harness"] = json!("codex");
        other["model"] = json!(EXAMPLE_MODEL);
        for row in std::iter::once(&other).chain(rows) {
            raw["ordinaryChildWitnesses"]
                .as_array_mut()
                .unwrap()
                .push(ChildTurn::from_turn(row).unwrap().witness());
            raw["turns"].as_array_mut().unwrap().push(row.clone());
        }
        raw
    }

    fn established(second_handle: bool) -> (Ledger, Value) {
        let mut ledger = launch_child();
        let first = refresh(&mut ledger, SCOPE, spent(), executed(true)).unwrap();
        let ticket = request_fork(&mut ledger, &first).unwrap();
        let mut pending = example_tabs(true)[2].clone();
        pending["id"] = json!(OTHER);
        pending["position"] = json!(3);
        ledger.finish(ticket, Some(pending.clone())).unwrap();
        let mut tabs = spent();
        tabs.as_array_mut().unwrap().push(pending);
        let mut raw = executed(true);
        raw["ordinaryChildRevision"] = json!(3);
        raw["ordinaryRevision"] = json!(3);
        let read = refresh(&mut ledger, SCOPE, tabs, raw).unwrap();
        let start = ledger
            .consume_child_if(
                SCOPE,
                OTHER,
                None,
                token(&read, OTHER, "first"),
                "Untitled",
                || true,
            )
            .unwrap();
        assert_eq!(start["sourceTurnId"], EXAMPLE_ID);
        let read = refresh(
            &mut ledger,
            SCOPE,
            pair_tabs(),
            history(4, second_handle, &[]),
        )
        .unwrap();
        (ledger, read)
    }

    fn start(ledger: &mut Ledger, read: &Value, context: &str, resume: bool, request: &str) {
        let latest = read["turns"]
            .as_array()
            .unwrap()
            .iter()
            .rfind(|turn| turn["contextId"] == context)
            .unwrap()["id"]
            .as_str()
            .unwrap();
        let (intent, source, prompt) = if resume {
            ("resume", Some(latest), crate::chat_resume::PROMPT)
        } else {
            ("send", None, "continue")
        };
        let key = token(read, context, intent);
        let mut precondition = ledger
            .consume_child_if(SCOPE, context, source, key, prompt, || true)
            .expect("eligible child");
        assert_eq!(precondition["expectedLatestTurnId"], latest);
        assert_eq!(precondition["sourceTurnId"], Value::Null);
        assert_eq!(precondition["intent"], intent);
        precondition.as_object_mut().unwrap().remove("sourceTurnId");
        assert_eq!(ledger.bind_run(context, request).unwrap(), precondition);
    }

    #[test]
    fn two_send_or_resume_grants_are_independent_in_either_order() {
        for [a, b] in [[CHILD, OTHER], [OTHER, CHILD]] {
            for (first_resume, second_resume) in
                [(false, false), (true, false), (false, true), (true, true)]
            {
                let (mut ledger, read) = established(true);
                start(&mut ledger, &read, a, first_resume, "a");
                let b_key = token(&read, b, "send");
                for scope in [(1, 2), (2, 1)] {
                    assert!(ledger
                        .consume_child_if(scope, b, None, b_key, "continue", || panic!())
                        .is_none());
                }
                for key in [b_key, token(&read, a, "send")] {
                    assert!(ledger
                        .consume_child_if(SCOPE, a, None, key, "continue", || panic!())
                        .is_none());
                }
                start(&mut ledger, &read, b, second_resume, "b");
                assert!(ledger.multi());
                assert!(ledger
                    .consume_child_if(SCOPE, b, None, b_key, "continue", || panic!())
                    .is_none());
                assert!(!ledger.consume_if(
                    SCOPE,
                    TAB,
                    None,
                    read["ordinarySendTokens"][0]["token"].as_str(),
                    "third",
                    || panic!()
                ));
            }
        }
    }

    fn streaming(index: u64, context: &str) -> Value {
        let mut row = turn(index, context);
        row["harness"] = json!("codex");
        row["model"] = json!(EXAMPLE_MODEL);
        row["status"] = json!("streaming");
        row["endedAt"] = Value::Null;
        row["events"][0]["event"]["text"] = json!("continue");
        row
    }

    #[test]
    fn fresh_read_while_child_awaits_capture_grants_only_the_other_child() {
        let (mut ledger, read) = established(true);
        start(&mut ledger, &read, CHILD, false, "a");
        ledger.begin_work("a");
        let row = streaming(3, CHILD);
        let live = refresh(&mut ledger, SCOPE, pair_tabs(), history(6, true, &[row])).unwrap();
        assert!(live.get("ordinaryEditToken").is_none());
        assert_eq!(
            live["ordinaryChildTokens"].as_array().map(Vec::len),
            Some(2)
        );
        assert!(live["ordinaryChildTokens"]
            .as_array()
            .unwrap()
            .iter()
            .all(|g| g["contextId"] == OTHER && g["paired"] == true));
        assert!(ledger
            .consume_child_if(
                SCOPE,
                OTHER,
                None,
                token(&read, OTHER, "send"),
                "continue",
                || panic!()
            )
            .is_none());
        start(&mut ledger, &live, OTHER, true, "b");
    }

    #[test]
    fn missing_handle_recovery_cannot_use_the_free_slot_in_either_order() {
        for first in [CHILD, OTHER] {
            let (mut ledger, read) = established(false);
            let second = if first == CHILD { OTHER } else { CHILD };
            assert!(ledger
                .consume_child_if(
                    SCOPE,
                    first,
                    None,
                    token(&read, first, "send"),
                    "continue",
                    || true
                )
                .is_some());
            assert!(ledger
                .consume_child_if(
                    SCOPE,
                    second,
                    None,
                    token(&read, second, "send"),
                    "continue",
                    || panic!()
                )
                .is_none());
        }
    }

    fn reserved() -> (Ledger, [Value; 2]) {
        let (mut ledger, read) = established(true);
        start(&mut ledger, &read, CHILD, false, "a");
        start(&mut ledger, &read, OTHER, false, "b");
        (ledger, [streaming(3, CHILD), streaming(4, OTHER)])
    }

    fn started(row: &Value) -> Value {
        json!({"kind": "started", "turnId": row["id"]})
    }

    fn pair_read(ledger: &mut Ledger, revision: u64, rows: &[Value]) -> Option<Value> {
        refresh(ledger, SCOPE, pair_tabs(), history(revision, true, rows))
    }

    #[test]
    fn provisional_rows_pin_separate_identities_through_both_capture_orders() {
        for order in [[0, 1], [1, 0]] {
            let (mut ledger, mut rows) = reserved();
            ledger.begin_work("a");
            let live = pair_read(&mut ledger, 6, &rows)
                .expect("both committed before either started frame");
            assert!(live.get("ordinaryChildTokens").is_none());
            assert_eq!(live["ordinarySendTokens"], json!([]));
            assert!(!ledger.can_finish_status("a"));
            assert!(!ledger.can_finish_status("b"));
            for (step, index) in order.into_iter().enumerate() {
                let context = [CHILD, OTHER][index];
                rows[index]["sessionId"] = json!(child_marker(context));
                let read =
                    pair_read(&mut ledger, 8 + 2 * step as u64, &rows).expect("single capture");
                for visible in &read["turns"].as_array().unwrap()[1..] {
                    for key in ["sessionId", "model", "harness"] {
                        assert_eq!(visible.get(key), Some(&Value::Null));
                    }
                }
                assert!(!ledger.observe(context, &started(&rows[1 - index])));
                assert!(ledger.observe(context, &started(&rows[index])));
                assert!(!ledger.observe(context, &started(&rows[index])));
            }
            for index in [0, 1] {
                let mut rolled_back = rows.clone();
                rolled_back[index]["sessionId"] = Value::Null;
                assert!(pair_read(&mut ledger, 12, &rolled_back).is_none());
            }
        }
    }

    #[test]
    fn unchanged_prompts_do_not_authorize_swapped_handles_events_or_witnesses() {
        let (mut ledger, mut rows) = reserved();
        for (index, context) in [CHILD, OTHER].into_iter().enumerate() {
            rows[index]["sessionId"] = json!(child_marker(context));
            assert!(ledger.observe(context, &started(&rows[index])));
        }
        pair_read(&mut ledger, 6, &rows).unwrap();
        let genuine = history(8, true, &rows);
        for field in ["sessionId", "id", "contextId"] {
            let mut crossed = genuine.clone();
            crossed["turns"][3][field] = genuine["turns"][4][field].clone();
            crossed["turns"][4][field] = genuine["turns"][3][field].clone();
            assert!(refresh(&mut ledger, SCOPE, pair_tabs(), crossed).is_none());
        }
        let mut witnesses = genuine.clone();
        witnesses["ordinaryChildWitnesses"]
            .as_array_mut()
            .unwrap()
            .swap(2, 3);
        assert!(refresh(&mut ledger, SCOPE, pair_tabs(), witnesses).is_none());
        // Recompute private digests, so the prefix check must catch the rewrite.
        let mut rewritten = rows.clone();
        rewritten[0]["events"][0]["id"] = rows[1]["events"][0]["id"].clone();
        rewritten[1]["events"][0]["id"] = rows[0]["events"][0]["id"].clone();
        assert!(pair_read(&mut ledger, 8, &rewritten).is_none());
        assert!(pair_read(&mut ledger, 8, &rows).is_some());
    }

    #[test]
    fn only_fresh_target_can_rejoin_surviving_child_after_terminal_confirmation() {
        for index in [0, 1] {
            let (mut ledger, mut rows) = reserved();
            let contexts = [CHILD, OTHER];
            let requests = ["a", "b"];
            for (i, context) in contexts.into_iter().enumerate() {
                rows[i]["sessionId"] = json!(child_marker(context));
                assert!(ledger.observe(context, &started(&rows[i])));
            }
            pair_read(&mut ledger, 6, &rows).unwrap();
            let ctx = contexts[index];
            let end = json!({"kind":"event","event":{"kind":"turn_end"}});
            assert!(ledger.observe(ctx, &end));
            assert!(!ledger.observe(ctx, &end));
            ledger.release(SCOPE.1, requests[index]);
            assert!(ledger.multi());
            rows[index]["status"] = json!("interrupted");
            rows[index]["endedAt"] = json!(2);
            let read = pair_read(&mut ledger, 8, &rows).expect("one verified terminal");
            assert!(!ledger.multi());
            assert_eq!(read["ordinaryCloseTokens"][0]["turnId"], rows[index]["id"]);
            assert!(ledger
                .admit(
                    SCOPE,
                    chat_edit::CLOSE,
                    &json!({"contextId":contexts[1-index]}),
                    read["ordinaryCloseTokens"][0]["token"].as_str()
                )
                .is_none());
            let wrong = rows[1 - index]["id"].as_str();
            let key = token(&read, ctx, "resume");
            assert!(ledger
                .consume_child_if(
                    SCOPE,
                    ctx,
                    wrong,
                    key,
                    crate::chat_resume::PROMPT,
                    || panic!()
                )
                .is_none());
            start(&mut ledger, &read, ctx, true, "replacement");
            assert!(ledger.multi());
            ledger.release(SCOPE.1, requests[index]);
            let replacement = turn(5, ctx);
            assert!(ledger.observe(ctx, &started(&replacement)));
            assert!(!ledger.can_finish_status(requests[1 - index]));
        }
    }

    #[test]
    fn receipts_bind_scope_owner_turn_and_monotonic_phase() {
        let (mut ledger, rows) = reserved();
        let a = rows[0]["id"].as_str().unwrap();
        let b = rows[1]["id"].as_str().unwrap();
        let end = json!({"kind":"event","event":{"kind":"turn_end"}});
        for (scope, req, owner, id) in [
            ((1, 2), "a", CHILD, a),
            ((2, 1), "a", CHILD, a),
            (SCOPE, "", CHILD, a),
            (SCOPE, "old", CHILD, a),
            (SCOPE, "b", CHILD, a),
            (SCOPE, "a", OTHER, a),
            (SCOPE, "a", CHILD, EXAMPLE_ID),
            (SCOPE, "a", CHILD, "malformed"),
        ] {
            assert!(!ledger.commit(scope, req, owner, id, true));
        }
        assert!(!ledger.commit(SCOPE, "a", CHILD, a, false));
        assert!(!ledger.observe_bound("a", CHILD, &started(&rows[0])));
        assert!(ledger.commit(SCOPE, "a", CHILD, a, true));
        ledger.begin_work("a");
        assert!(!ledger.commit(SCOPE, "a", CHILD, a, true));
        assert!(!ledger.commit(SCOPE, "b", OTHER, a, true));
        assert!(!ledger.observe_bound("b", CHILD, &started(&rows[0])));
        assert!(!ledger.observe_bound("a", CHILD, &started(&rows[1])));
        assert!(ledger.observe_bound("a", CHILD, &started(&rows[0])));
        assert!(!ledger.observe_bound("a", CHILD, &end));
        assert!(!ledger.can_finish_status("a"));
        assert!(!ledger.commit(SCOPE, "a", CHILD, b, false));
        assert!(!ledger.commit((1, 2), "a", CHILD, a, false));
        assert!(!ledger.commit(SCOPE, "b", CHILD, a, false));
        assert!(ledger.commit(SCOPE, "a", CHILD, a, false));
        assert!(!ledger.commit(SCOPE, "a", CHILD, a, false));
        assert!(!ledger.observe_bound(
            "a",
            CHILD,
            &json!({"kind":"event","event":{"kind":"text","delta":SCRIPT[0]}})
        ));
        assert!(ledger.observe_bound("a", CHILD, &end));
        assert!(!ledger.observe_bound("a", CHILD, &end));
        ledger.release(SCOPE.1, "b");
        assert!(!ledger.commit(SCOPE, "b", OTHER, b, true));
        assert!(ledger.can_finish_status("a"));
    }

    #[test]
    fn attention_waits_for_committed_peer_even_before_its_first_frame() {
        for peer_started in [false, true] {
            let (mut ledger, rows) = reserved();
            let a = rows[0]["id"].as_str().unwrap();
            let b = rows[1]["id"].as_str().unwrap();
            assert!(ledger.commit(SCOPE, "a", CHILD, a, true));
            ledger.begin_work("a");
            assert!(ledger.observe_bound("a", CHILD, &started(&rows[0])));
            assert!(ledger.commit(SCOPE, "b", OTHER, b, true));
            if peer_started {
                assert!(ledger.observe_bound("b", OTHER, &started(&rows[1])));
            }
            assert!(ledger.commit(SCOPE, "a", CHILD, a, false));
            assert!(!ledger.can_finish_status("a"));
            assert!(!ledger.can_finish_status("b"));
            ledger.release(SCOPE.1 + 1, "b");
            assert!(!ledger.can_finish_status("a"));
            assert!(ledger.commit(SCOPE, "b", OTHER, b, false));
            assert!(ledger.can_finish_status("b"));
            assert!(!ledger.observe_bound("b", OTHER, &started(&rows[1])));
            assert!(!ledger.commit(SCOPE, "b", OTHER, b, true));
        }
    }

    #[test]
    fn authenticated_order_can_reverse_reservation_and_capture_order() {
        let (mut ledger, _) = reserved();
        let mut rows = [streaming(3, OTHER), streaming(4, CHILD)];
        for (index, request, context) in [(0, "b", OTHER), (1, "a", CHILD)] {
            let id = rows[index]["id"].as_str().unwrap();
            assert!(ledger.commit(SCOPE, request, context, id, true));
            if index == 0 {
                ledger.begin_work(request);
            }
        }
        // Reorder the valid turns while keeping their exact IDs, prompts and owners.
        let mut wrong = rows.clone();
        wrong.swap(0, 1);
        wrong[0]["idx"] = json!(3);
        wrong[1]["idx"] = json!(4);
        assert!(pair_read(&mut ledger, 6, &wrong).is_none());
        pair_read(&mut ledger, 6, &rows).expect("ordered insertions");
        for (index, request, context, revision) in [(1, "a", CHILD, 8), (0, "b", OTHER, 10)] {
            rows[index]["sessionId"] = json!(child_marker(context));
            pair_read(&mut ledger, revision, &rows).expect("authorized capture");
            assert!(ledger.observe_bound(request, context, &started(&rows[index])));
        }
    }

    #[test]
    fn a_terminal_receipt_before_read_dispatch_forbids_streaming_rollback() {
        let (mut ledger, mut rows) = reserved();
        let end = json!({"kind":"event","event":{"kind":"turn_end"}});
        for (index, request, context) in [(0, "a", CHILD), (1, "b", OTHER)] {
            rows[index]["sessionId"] = json!(child_marker(context));
            assert!(ledger.commit(
                SCOPE,
                request,
                context,
                rows[index]["id"].as_str().unwrap(),
                true
            ));
            if index == 0 {
                ledger.begin_work(request);
            }
            assert!(ledger.observe_bound(request, context, &started(&rows[index])));
        }
        let arg = json!({"workspaceId":chat::PRIMARY});
        let list = ledger.begin(SCOPE, chat::TABS, &arg).unwrap();
        ledger.finish(list, Some(pair_tabs())).unwrap();
        let before = ledger.begin(SCOPE, chat::HISTORY, &arg).unwrap();
        assert!(ledger.bind(before, "reading"));
        assert!(ledger.commit(SCOPE, "a", CHILD, rows[0]["id"].as_str().unwrap(), false));
        ledger
            .finish(before, Some(history(6, true, &rows)))
            .expect("in-flight read before settlement");
        let list = ledger.begin(SCOPE, chat::TABS, &arg).unwrap();
        ledger.finish(list, Some(pair_tabs())).unwrap();
        let after = ledger.begin(SCOPE, chat::HISTORY, &arg).unwrap();
        assert!(ledger.bind(after, "later"));
        assert!(ledger
            .finish(after, Some(history(8, true, &rows)))
            .is_none());
        assert!(ledger.observe_bound("a", CHILD, &end));
        ledger.release(SCOPE.1, "a");
        rows[0]["status"] = json!("interrupted");
        rows[0]["endedAt"] = json!(2);
        let read = pair_read(&mut ledger, 8, &rows).unwrap();
        start(&mut ledger, &read, CHILD, true, "replacement");
        let next = turn(5, CHILD);
        let id = next["id"].as_str().unwrap();
        assert!(!ledger.commit(SCOPE, "a", CHILD, id, true));
        assert!(ledger.commit(SCOPE, "replacement", CHILD, id, true));
        assert!(!ledger.observe_bound("a", CHILD, &started(&next)));
        assert!(ledger.observe_bound("replacement", CHILD, &started(&next)));
    }

    #[test]
    fn releasing_a_committed_owner_cannot_substitute_for_its_settlement() {
        let (mut ledger, rows) = reserved();
        let first = rows[0]["id"].as_str().unwrap();
        let peer = rows[1]["id"].as_str().unwrap();
        assert!(ledger.commit(SCOPE, "a", CHILD, first, true));
        ledger.begin_work("a");
        assert!(ledger.commit(SCOPE, "b", OTHER, peer, true));
        ledger.release(SCOPE.1, "b");
        assert!(ledger.commit(SCOPE, "a", CHILD, first, false));
        assert!(!ledger.can_finish_status("a"));
        assert!(!ledger.commit(SCOPE, "b", OTHER, peer, false));
        assert!(!ledger.observe_bound("b", OTHER, &started(&rows[1])));
    }
}
