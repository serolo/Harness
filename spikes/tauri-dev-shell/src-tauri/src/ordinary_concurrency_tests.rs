// Included from ordinary_chat::tests, using its actual ticket and tab helpers.
mod concurrency_tests {
    use super::*;

    fn ready_pair() -> (Ledger, Value, Value) {
        let mut ledger = Ledger::default();
        let mut interrupted = interruption();
        interrupted["ordinaryRevision"] = json!(2);
        let initial = refresh(&mut ledger, SCOPE, tabs(), interrupted.clone()).unwrap();
        let ticket = ledger
            .admit(
                SCOPE,
                chat_edit::CREATE,
                &json!({"workspaceId":chat::PRIMARY}),
                initial["ordinaryEditToken"].as_str(),
            )
            .unwrap();
        let mut rows = tabs();
        let mut second = rows[0].clone();
        second["id"] = json!(SECOND);
        second["position"] = json!(1);
        ledger.finish(ticket, Some(second.clone())).unwrap();
        rows.as_array_mut().unwrap().push(second);
        interrupted["ordinaryRevision"] = json!(4);
        let pair = refresh(&mut ledger, SCOPE, rows.clone(), interrupted).unwrap();
        assert!(pair.get("ordinaryRevision").is_none());
        (ledger, rows, pair)
    }

    fn send_token<'a>(response: &'a Value, context: &str) -> &'a str {
        let bindings = response["ordinarySendTokens"].as_array().unwrap();
        assert_eq!(bindings.len(), 2);
        bindings
            .iter()
            .find(|item| item["contextId"] == context)
            .unwrap()["token"]
            .as_str()
            .unwrap()
    }

    #[test]
    fn sibling_send_and_resume_spend_separate_authority_in_either_order() {
        for resume_first in [false, true] {
            let (mut ledger, _, pair) = ready_pair();
            let a = send_token(&pair, TAB);
            let b = send_token(&pair, SECOND);
            let resume = pair["ordinaryResumeTokens"][0]["token"].as_str().unwrap();
            assert_ne!(a, b);
            assert_ne!(a, resume);
            assert_ne!(b, resume);
            let prompt = crate::chat_resume::PROMPT;
            for (ctx, source, key) in [
                (TAB, None, b),
                (SECOND, None, a),
                (TAB, Some(SOURCE), a),
                (TAB, None, resume),
                (SECOND, Some(SOURCE), resume),
            ] {
                assert!(!ledger.consume_if(SCOPE, ctx, source, Some(key), prompt, || panic!()));
            }
            let mut requests = [
                (TAB, Some(SOURCE), resume, prompt),
                (SECOND, None, b, "second"),
            ];
            if !resume_first {
                requests.reverse();
            }
            for (ctx, source, key, text) in requests {
                assert!(!ledger.consume_if(SCOPE, ctx, source, Some(key), text, || false));
                assert!(ledger.consume_if(SCOPE, ctx, source, Some(key), text, || true));
                assert!(!ledger.consume_if(SCOPE, ctx, source, Some(key), text, || panic!()));
                assert!(!ledger.consume_if(SCOPE, ctx, None, None, text, || panic!()));
                assert!(ledger
                    .admit(
                        SCOPE,
                        chat_edit::CLOSE,
                        &json!({"contextId":ctx}),
                        pair["ordinaryEditToken"].as_str(),
                    )
                    .is_none());
            }
            assert!(!ledger.consume_if(SCOPE, TAB, None, Some(a), "late", || panic!()));
        }
    }

    #[test]
    fn revision_replay_and_scope_substitution_cannot_regrant_the_target() {
        let (mut ledger, rows, pair) = ready_pair();
        let stale = send_token(&pair, SECOND);
        for scope in [(1, 2), (2, 1)] {
            assert!(!ledger.consume_if(scope, SECOND, None, Some(stale), "second", || panic!()));
        }
        let mut before = interruption();
        before["ordinaryRevision"] = json!(4);
        assert!(refresh(&mut ledger, SCOPE, rows.clone(), before.clone()).is_none());
        assert!(!ledger.consume_if(SCOPE, SECOND, None, Some(stale), "second", || panic!()));
        before["ordinaryRevision"] = json!(6);
        let current = refresh(&mut ledger, SCOPE, rows, before).unwrap();
        let fresh = send_token(&current, SECOND);
        assert_ne!(fresh, stale);
        assert!(!ledger.consume_if(SCOPE, SECOND, None, Some(stale), "second", || panic!()));
        ledger.retire(|scope| scope == SCOPE);
        assert!(!ledger.consume_if(SCOPE, SECOND, None, Some(fresh), "second", || panic!()));
    }

    fn delta(ledger: &mut Ledger, turn: &mut Value) {
        let context = turn["contextId"].as_str().unwrap();
        let i = turn["events"].as_array().unwrap().len();
        let payload = json!({"kind":"text","delta":SCRIPT[i - 1]});
        assert!(ledger.observe(context, &json!({"kind":"event","event":payload})));
        let idx = turn["idx"].as_u64().unwrap();
        let event = json!({
            "id":format!("00000000-0000-7000-8200-{idx:010}{i:02}"),
            "turnId":turn["id"],"ts":i+1,"kind":"text","event":payload
        });
        turn["events"].as_array_mut().unwrap().push(event);
    }

    fn overlap() -> (Ledger, Value, Value) {
        let (mut ledger, mut tabs, pair) = ready_pair();
        let mut h = interruption();
        tabs[1]["label"] = json!("second");
        for (idx, ctx, request, prompt) in
            [(1, TAB, "run-a", "first"), (2, SECOND, "run-b", "second")]
        {
            assert!(ledger.consume_if(
                SCOPE,
                ctx,
                None,
                Some(send_token(&pair, ctx)),
                prompt,
                || true
            ));
            let binding = ledger.bind_run(ctx, request).unwrap();
            assert_eq!(binding["contextId"], ctx);
            assert_eq!(binding["revision"], 4);
            assert_eq!(binding["intent"], "send");
            let mut t = turn(idx, ctx);
            t["events"][0]["event"]["text"] = json!(prompt);
            t["status"] = json!("streaming");
            t["endedAt"] = Value::Null;
            assert!(ledger.observe(ctx, &json!({"kind":"started","turnId":t["id"]})));
            delta(&mut ledger, &mut t);
            h["turns"].as_array_mut().unwrap().push(t);
        }
        assert!(!ledger.can_finish_status("run-a"));
        assert!(!ledger.can_finish_status("run-b"));
        h["ordinaryRevision"] = json!(6);
        let live = refresh(&mut ledger, SCOPE, tabs.clone(), h.clone()).unwrap();
        assert_eq!(live["ordinarySendTokens"], json!([]));
        assert_eq!(live["ordinaryResumeTokens"], json!([]));
        assert!(live.get("ordinaryEditToken").is_none());
        assert_eq!(live["ordinaryClearTokens"], json!([]));
        (ledger, tabs, h)
    }

    #[test]
    fn verified_sibling_deltas_cannot_rewrite_an_earlier_event_or_recycle_an_id() {
        let (mut ledger, tabs, mut h) = overlap();
        delta(&mut ledger, &mut h["turns"][1]);
        h["ordinaryRevision"] = json!(8);
        refresh(&mut ledger, SCOPE, tabs.clone(), h.clone()).unwrap();
        delta(&mut ledger, &mut h["turns"][2]);
        for (i, path) in [
            "/turns/1/events/1/id",
            "/turns/1/events/2/id",
            "/turns/2/events/0/id",
        ]
        .iter()
        .enumerate()
        {
            let mut forged = h.clone();
            forged["ordinaryRevision"] = json!(10 + 2 * i);
            *forged.pointer_mut(path).unwrap() = json!("00000000-0000-7000-8800-000000000020");
            assert!(refresh(&mut ledger, SCOPE, tabs.clone(), forged).is_none());
        }
        let mut recycled = h.clone();
        recycled["ordinaryRevision"] = json!(16);
        recycled["turns"][2]["events"][2]["id"] = h["turns"][1]["events"][2]["id"].clone();
        assert!(refresh(&mut ledger, SCOPE, tabs.clone(), recycled).is_none());
        h["ordinaryRevision"] = json!(18);
        refresh(&mut ledger, SCOPE, tabs, h).unwrap();
    }

    #[test]
    fn interrupted_non_tail_turn_can_resume_or_detach_only_itself() {
        for close in [false, true] {
            let (mut ledger, tabs, mut h) = overlap();
            assert!(ledger.observe(TAB, &json!({"kind":"event","event":{"kind":"turn_end"}})));
            ledger.release(SCOPE.1, "run-a");
            assert!(ledger.can_finish_status("run-b"));
            assert!(!ledger.observe(TAB, &json!({"kind":"event","event":{"kind":"turn_end"}})));
            delta(&mut ledger, &mut h["turns"][2]);
            h["turns"][1]["status"] = json!("interrupted");
            h["turns"][1]["endedAt"] = json!(3);
            h["ordinaryRevision"] = json!(8);
            let fresh = refresh(&mut ledger, SCOPE, tabs, h.clone()).unwrap();
            let id = h["turns"][1]["id"].as_str().unwrap();
            for key in [
                "ordinarySendTokens",
                "ordinaryResumeTokens",
                "ordinaryCloseTokens",
            ] {
                let values = fresh[key].as_array().unwrap();
                assert_eq!(values.len(), 1);
                assert_eq!(values[0]["contextId"], TAB);
            }
            assert_eq!(fresh["ordinaryCloseTokens"][0]["turnId"], id);
            assert_eq!(fresh["ordinaryResumeTokens"][0]["sourceTurnId"], id);
            let key = fresh["ordinaryCloseTokens"][0]["token"].as_str();
            assert!(ledger
                .admit(SCOPE, chat_edit::CLOSE, &json!({"contextId":SECOND}), key)
                .is_none());
            if close {
                let ticket = ledger
                    .admit(SCOPE, chat_edit::CLOSE, &json!({"contextId":TAB}), key)
                    .unwrap();
                assert_eq!(ledger.pending_close(ticket), Some(id));
            } else {
                let resume = fresh["ordinaryResumeTokens"][0]["token"].as_str();
                assert!(!ledger.consume_if(
                    SCOPE,
                    TAB,
                    Some(SOURCE),
                    resume,
                    crate::chat_resume::PROMPT,
                    || panic!()
                ));
                assert!(ledger.consume_if(
                    SCOPE,
                    TAB,
                    Some(id),
                    resume,
                    crate::chat_resume::PROMPT,
                    || true
                ));
                let binding = ledger.bind_run(TAB, "resume-a").unwrap();
                assert_eq!(binding["expectedLatestTurnId"], id);
                assert_eq!(binding["intent"], "resume");
                assert_eq!(binding["revision"], 8);
            }
        }
    }
}
