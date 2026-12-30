// Reuse the native example, claim and capture flow before attempting a mixed pair.
mod mixed_tests {
    use super::*;

    fn ready(handle: bool) -> (Ledger, Value) {
        let mut ledger = launch_child();
        let mut h = executed(handle);
        h["ordinaryRevision"] = json!(2);
        let result = refresh(&mut ledger, SCOPE, spent(), h).unwrap();
        assert_eq!(result["turns"][1]["sessionId"], Value::Null);
        assert_eq!(result["ordinarySendTokens"][0]["contextId"], TAB);
        (ledger, result)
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

    fn child(ledger: &mut Ledger, read: &Value) -> bool {
        let key = read["ordinaryChildTokens"][0]["token"].as_str().unwrap();
        ledger
            .consume_child_if(SCOPE, CHILD, None, key, "continued", || true)
            .is_some()
    }

    #[test]
    fn ordinary_can_join_a_verified_child() {
        let (mut ledger, read) = ready(true);
        assert!(child(&mut ledger, &read));
        assert!(ordinary(&mut ledger, &read));
        assert!(ledger.multi());
    }

    #[test]
    fn verified_child_can_join_ordinary() {
        let (mut ledger, read) = ready(true);
        assert!(ordinary(&mut ledger, &read));
        assert!(child(&mut ledger, &read));
        assert!(ledger.multi());
    }

    #[test]
    fn missing_handle_reconstruction_remains_exclusive() {
        let (mut ledger, read) = ready(false);
        assert!(read["ordinaryChildTokens"][0].get("paired").is_none());
        assert!(child(&mut ledger, &read));
        assert!(!ordinary(&mut ledger, &read));
        let (mut ledger, read) = ready(false);
        assert!(ordinary(&mut ledger, &read));
        assert!(!child(&mut ledger, &read));
    }

    fn stream(idx: u64, context: &str) -> Value {
        let mut t = turn(idx, context);
        t["status"] = json!("streaming");
        t["endedAt"] = Value::Null;
        if context == CHILD {
            t["harness"] = json!("codex");
            t["model"] = json!(EXAMPLE_MODEL);
            t["events"][0]["event"]["text"] = json!("continued");
        } else {
            t["events"][0]["event"]["text"] = json!("ordinary");
        }
        t
    }

    fn mixed_read(ledger: &mut Ledger, rows: &[Value], revision: u64) -> Option<Value> {
        let mut h = executed(true);
        h["ordinaryChildRevision"] = json!(revision);
        h["ordinaryRevision"] = json!(revision);
        let mut tabs = spent();
        for t in rows {
            if t["contextId"] == CHILD {
                h["ordinaryChildWitnesses"]
                    .as_array_mut()?
                    .push(ChildTurn::from_turn(t)?.witness());
            } else {
                tabs[0]["label"] = json!("ordinary");
            }
            h["turns"].as_array_mut()?.push(t.clone());
        }
        refresh(ledger, SCOPE, tabs, h)
    }

    #[test]
    fn only_the_observed_child_can_start_after_an_early_history_read() {
        for forged in [false, true] {
            let (mut ledger, read) = ready(true);
            assert!(child(&mut ledger, &read));
            ledger.bind_run(CHILD, "child").unwrap();
            ledger.begin_work("child");
            let t = stream(2, CHILD);
            let response =
                mixed_read(&mut ledger, std::slice::from_ref(&t), 4).expect("pre-capture history");
            assert_eq!(response["ordinarySendTokens"][0]["contextId"], TAB);
            assert!(response.get("ordinaryChildTokens").is_none());
            let frame = json!({"kind":"started","turnId":if forged {turn(7,CHILD)["id"].clone()} else {t["id"].clone()}});
            assert_eq!(ledger.observe(CHILD, &frame), !forged);
            assert!(!ledger.observe(CHILD, &frame));
        }
    }

    #[test]
    fn mixed_capture_is_one_way_even_when_the_child_is_not_last() {
        for first in [CHILD, TAB] {
            let (mut ledger, read) = ready(true);
            assert_eq!(read["ordinaryChildTokens"][0]["paired"], true);
            let second = if first == CHILD { TAB } else { CHILD };
            let mut rows = [stream(2, first), stream(3, second)];
            for context in [first, second] {
                if context == CHILD {
                    assert!(child(&mut ledger, &read));
                } else {
                    assert!(ordinary(&mut ledger, &read));
                }
                ledger.bind_run(context, context).unwrap();
            }
            let child_idx = usize::from(first == TAB);
            let ordinary_idx = 1 - child_idx;
            assert!(ledger.observe(
                TAB,
                &json!({"kind":"started","turnId":rows[ordinary_idx]["id"]})
            ));
            let live = mixed_read(&mut ledger, &rows, 4).expect("read during capture");
            assert_eq!(live["ordinarySendTokens"], json!([]));
            assert!(live.get("ordinaryChildTokens").is_none());
            rows[child_idx]["sessionId"] = json!(child_marker(CHILD));
            let captured = mixed_read(&mut ledger, &rows, 6).expect("exact capture");
            for field in ["harness", "model", "sessionId"] {
                assert_eq!(captured["turns"][child_idx + 2][field], Value::Null);
            }
            assert!(ledger.observe(
                CHILD,
                &json!({"kind":"started","turnId":rows[child_idx]["id"]})
            ));
            assert!(!ledger.can_finish_status(TAB));
            assert!(!ledger.can_finish_status(CHILD));
            let mut rollback = rows.clone();
            rollback[child_idx]["sessionId"] = Value::Null;
            assert!(mixed_read(&mut ledger, &rollback, 8).is_none());
            let end = json!({"kind":"event","event":{"kind":"turn_end"}});
            assert!(ledger.observe(CHILD, &end));
            assert!(!ledger.observe(CHILD, &end));
            ledger.release(SCOPE.1, CHILD);
            rows[child_idx]["status"] = json!("interrupted");
            rows[child_idx]["endedAt"] = json!(2);
            let settled = mixed_read(&mut ledger, &rows, 10).expect("ordinary still streaming");
            assert!(ledger.can_finish_status(TAB));
            assert_eq!(settled["ordinaryCloseTokens"][0]["contextId"], CHILD);
            assert_eq!(settled["ordinaryChildTokens"][1]["intent"], "resume");
            assert_eq!(settled["ordinaryChildTokens"][1]["paired"], true);
            assert!(settled.get("ordinaryEditToken").is_none());
        }
    }
}
