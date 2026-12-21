// Ledger integration. The siblings deliberately share a source and a prompt.
// Only the admitted child, request and per-turn evidence distinguish them.
mod ordinary_fork_first_pair {
    use super::*;

    const A: &str = CHILD;
    const B: &str = "00000000-0000-7000-8000-000000000009";
    const C: &str = "00000000-0000-7000-8000-000000000010";
    const PROMPT: &str = "same draft";

    fn request(id: &str) -> &'static str {
        match id {
            A => "request-a",
            B => "request-b",
            C => "request-c",
            _ => panic!("unexpected child"),
        }
    }

    fn siblings(ids: &[&str], claims: &[&str]) -> Value {
        let mut all = example_tabs(false);
        for &id in ids {
            let mut tab = if claims.contains(&id) {
                spent()[2].clone()
            } else {
                example_tabs(true)[2].clone()
            };
            tab["id"] = json!(id);
            let list = all.as_array_mut().unwrap();
            tab["position"] = json!(list.len());
            list.push(tab);
        }
        all
    }

    fn history(revision: u64, rows: &[Value]) -> Value {
        let mut h = pending_history(revision);
        h["ordinaryRevision"] = json!(revision);
        for row in rows {
            h["ordinaryChildWitnesses"]
                .as_array_mut()
                .unwrap()
                .push(ChildTurn::from_turn(row).unwrap().witness());
            h["turns"].as_array_mut().unwrap().push(row.clone());
        }
        h
    }

    fn setup(ids: &[&str]) -> (Ledger, Value) {
        let mut ledger = Ledger::default();
        let mut read = create_example(&mut ledger);
        for i in 0..ids.len() {
            let ticket = request_fork(&mut ledger, &read).unwrap();
            let tabs = siblings(&ids[..=i], &[]);
            ledger.finish(ticket, Some(tabs[i + 2].clone())).unwrap();
            read = refresh(&mut ledger, SCOPE, tabs, history(i as u64 + 1, &[])).unwrap();
        }
        (ledger, read)
    }

    fn action<'a>(read: &'a Value, id: &str, intent: &str) -> &'a Value {
        read["ordinaryChildTokens"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["contextId"] == id && a["intent"] == intent)
            .expect("eligible action")
    }

    fn key<'a>(read: &'a Value, id: &str) -> &'a str {
        action(read, id, "first")["token"].as_str().unwrap()
    }

    fn reserve(ledger: &mut Ledger, read: &Value, id: &str, revision: u64) {
        let binding = ledger
            .consume_child_if(SCOPE, id, None, key(read, id), PROMPT, || true)
            .unwrap_or_else(|| panic!("independent first reservation for {id}"));
        assert_eq!(
            binding,
            json!({"intent":"first","contextId":id,"expectedLatestTurnId":null,
            "sourceTurnId":EXAMPLE_ID,"feed":1,"generation":1,"revision":revision})
        );
        ledger.bind_stream_run(id, request(id)).unwrap();
    }

    fn pair(order: [&str; 2]) -> Ledger {
        let (mut ledger, read) = setup(&[A, B]);
        for id in order {
            reserve(&mut ledger, &read, id, 2);
        }
        assert!(ledger.multi());
        ledger
    }

    #[test]
    fn both_siblings_reserve_on_one_read_in_either_order() {
        pair([A, B]);
        pair([B, A]);
    }

    #[test]
    fn first_actions_require_distinct_scoped_authority() {
        let (_, read) = setup(&[A, B]);
        assert_ne!(key(&read, A), key(&read, B));
        for id in [A, B] {
            assert_eq!(
                *action(&read, id, "first"),
                json!({"intent":"first","contextId":id,
                "expectedLatestTurnId":null,"token":key(&read,id),"firstWithFirst":true})
            );
        }
    }

    const IDS: [&str; 2] = [A, B];
    const ORDERS: [[&str; 2]; 2] = [IDS, [B, A]];

    fn streaming(idx: u64, id: &str) -> Value {
        let mut row = turn(idx, id);
        row["status"] = json!("streaming");
        row["endedAt"] = Value::Null;
        row["harness"] = json!("codex");
        row["model"] = json!(EXAMPLE_MODEL);
        row["events"][0]["event"]["text"] = json!(PROMPT);
        row
    }

    fn owner(row: &Value) -> &str {
        row["contextId"].as_str().unwrap()
    }
    fn turn_id(row: &Value) -> &str {
        row["id"].as_str().unwrap()
    }

    fn claim(ledger: &mut Ledger, id: &str) {
        assert!(ledger.claim(SCOPE, request(id), id, EXAMPLE_ID));
        assert!(!ledger.claim(SCOPE, request(id), id, EXAMPLE_ID));
    }

    fn commit(ledger: &mut Ledger, row: &Value, insert: bool) {
        let id = owner(row);
        assert!(ledger.commit(SCOPE, request(id), id, turn_id(row), insert));
        assert!(!ledger.commit(SCOPE, request(id), id, turn_id(row), insert));
    }

    fn capture(ledger: &mut Ledger, row: &mut Value) {
        let id = owner(row);
        assert!(ledger.capture_child(SCOPE, request(id), id, turn_id(row)));
        assert!(!ledger.capture_child(SCOPE, request(id), id, turn_id(row)));
        row["sessionId"] = json!(child_marker(id));
    }

    fn interrupt(row: &mut Value) {
        row["status"] = json!("interrupted");
        row["endedAt"] = json!(2);
    }

    fn end(ledger: &mut Ledger, row: &mut Value) {
        let id = owner(row);
        let req = request(id);
        assert!(ledger.observe_bound(req, id, &json!({"kind":"started","turnId":row["id"]})));
        commit(ledger, row, false);
        assert!(ledger.observe_bound(
            req,
            id,
            &json!({"kind":"event","event":{"kind":"turn_end"}})
        ));
        ledger.release(SCOPE.1, req);
        interrupt(row);
    }

    fn both(ledger: &mut Ledger, revision: u64, rows: &[Value]) -> Option<Value> {
        // With no pending children and no insertion yet, the Node reply
        // carries no private child witnesses. This is a claim-only state.
        let mut h = history(revision, rows);
        if rows.is_empty() {
            h.as_object_mut()?.remove("ordinaryChildRevision");
            h.as_object_mut()?.remove("ordinaryChildWitnesses");
        }
        refresh(ledger, SCOPE, siblings(&IDS, &IDS), h)
    }

    #[test]
    fn duplicate_context_request_and_third_target_never_consume_a_slot() {
        for [a, b] in ORDERS {
            let (mut l, stale) = setup(&[A, B, C]);
            let read = refresh(&mut l, SCOPE, siblings(&[A, B, C], &[]), history(4, &[])).unwrap();
            reserve(&mut l, &read, a, 4);
            for (scope, target, token) in [
                (SCOPE, a, key(&read, a)),
                (SCOPE, b, key(&read, a)),
                (SCOPE, a, key(&read, b)),
                (SCOPE, b, key(&stale, b)),
                ((1, 2), b, key(&read, b)),
                ((2, 1), b, key(&read, b)),
                (SCOPE, C, key(&read, b)),
            ] {
                assert!(l
                    .consume_child_if(scope, target, None, token, PROMPT, || panic!())
                    .is_none());
            }
            assert!(l
                .consume_child_if(SCOPE, b, None, key(&read, b), PROMPT, || false)
                .is_none());
            l.consume_child_if(SCOPE, b, None, key(&read, b), PROMPT, || true)
                .unwrap();
            assert!(l.bind_stream_run(b, request(a)).is_none());
            l.bind_stream_run(b, request(b)).unwrap();
            assert!(l
                .consume_child_if(SCOPE, C, None, key(&read, C), PROMPT, || panic!())
                .is_none());
            assert!(!l.consume_if(
                SCOPE,
                TAB,
                None,
                read["ordinarySendTokens"][0]["token"].as_str(),
                PROMPT,
                || panic!()
            ));
            assert!(request_fork(&mut l, &read).is_none());
        }
    }

    #[test]
    fn first_pair_permission_keeps_ordinary_available_in_either_order() {
        for first in [false, true] {
            let (mut l, read) = setup(&IDS);
            if first {
                reserve(&mut l, &read, A, 2);
            }
            assert!(l.consume_if(
                SCOPE,
                TAB,
                None,
                read["ordinarySendTokens"][0]["token"].as_str(),
                PROMPT,
                || true
            ));
            if !first {
                reserve(&mut l, &read, A, 2);
            }
            assert!(l
                .consume_child_if(SCOPE, B, None, key(&read, B), PROMPT, || panic!())
                .is_none());
            assert!(l.multi());
        }
    }

    #[test]
    fn busy_read_keeps_original_pending_peer_through_claim_and_capture() {
        for [a, b] in ORDERS {
            let (mut l, old) = setup(&IDS);
            reserve(&mut l, &old, a, 2);
            claim(&mut l, a);
            let mut rows = vec![];
            for rev in 3..=5 {
                if rev == 4 {
                    rows.push(streaming(1, a));
                    commit(&mut l, &rows[0], true);
                }
                if rev == 5 {
                    capture(&mut l, &mut rows[0]);
                }
                let read =
                    refresh(&mut l, SCOPE, siblings(&IDS, &[a]), history(rev, &rows)).unwrap();
                assert_eq!(action(&read, b, "first")["firstWithFirst"], true);
                assert!(read.get("ordinaryEditToken").is_none());
                assert!(l
                    .consume_child_if(SCOPE, b, None, key(&old, b), PROMPT, || panic!())
                    .is_none());
                if rev == 5 {
                    reserve(&mut l, &read, b, 5);
                }
            }
            claim(&mut l, b);
            rows.push(streaming(2, b));
            commit(&mut l, &rows[1], true);
            both(&mut l, 6, &rows).unwrap();
        }
    }

    #[test]
    fn each_claim_requires_its_own_receipt_and_consistent_list() {
        for [a, b] in ORDERS {
            let mut l = pair([a, b]);
            let proposed = streaming(1, b);
            assert!(!l.claim(SCOPE, request(a), b, EXAMPLE_ID));
            assert!(!l.claim((1, 2), request(b), b, EXAMPLE_ID));
            assert!(!l.claim(SCOPE, request(b), b, SECOND));
            claim(&mut l, a);
            assert!(!l.commit(SCOPE, request(b), b, turn_id(&proposed), true));
            assert!(refresh(&mut l, SCOPE, siblings(&IDS, &[b]), history(3, &[])).is_none());
            assert!(both(&mut l, 3, &[]).is_none());
            let arg = json!({"workspaceId":chat::PRIMARY});
            let tabs = l.begin(SCOPE, chat::TABS, &arg).unwrap();
            l.finish(tabs, Some(siblings(&IDS, &[a]))).unwrap();
            claim(&mut l, b);
            let h = l.begin(SCOPE, chat::HISTORY, &arg).unwrap();
            assert!(l.finish(h, Some(history(3, &[]))).is_none());
            let read = both(&mut l, 3, &[]).unwrap();
            assert!(read.get("ordinaryChildTokens").is_none());
            assert_eq!(read["ordinarySendTokens"], json!([]));
            assert_eq!(read["turns"].as_array().unwrap().len(), 1);
            let mut bad = siblings(&IDS, &IDS);
            bad[2]["label"] = json!(PROMPT);
            let mut h = example_history();
            h["ordinaryRevision"] = json!(4);
            assert!(refresh(&mut l, SCOPE, bad, h).is_none());
            commit(&mut l, &proposed, true);
            both(&mut l, 4, &[proposed]).unwrap();
        }
    }

    #[test]
    fn ordered_receipts_pin_both_turns_even_before_started() {
        for order in ORDERS {
            for [a, b] in ORDERS {
                for first in [0, 1] {
                    let mut l = pair(order);
                    for id in [b, a] {
                        claim(&mut l, id);
                    }
                    let mut rows = [streaming(1, a), streaming(2, b)];
                    commit(&mut l, &rows[0], true);
                    assert!(!l.commit(SCOPE, request(b), b, turn_id(&rows[0]), true));
                    commit(&mut l, &rows[1], true);
                    let mut reversed = rows.clone();
                    reversed[0]["idx"] = json!(2);
                    reversed[1]["idx"] = json!(1);
                    reversed.reverse();
                    assert!(both(&mut l, 3, &reversed).is_none());
                    both(&mut l, 3, &rows).unwrap();
                    for i in [first, 1 - first] {
                        let id = owner(&rows[i]);
                        let peer = &rows[1 - i];
                        assert!(!l.capture_child(SCOPE, request(id), id, turn_id(peer)));
                        assert!(!l.capture_child(
                            SCOPE,
                            request(owner(peer)),
                            id,
                            turn_id(&rows[i])
                        ));
                        let frame = json!({"kind":"started","turnId":rows[i]["id"]});
                        assert!(!l.observe_bound(request(id), owner(peer), &frame));
                        assert!(l.observe_bound(request(id), id, &frame));
                        assert!(!l.observe_bound(request(id), id, &frame));
                        let rollback = rows.clone();
                        capture(&mut l, &mut rows[i]);
                        assert!(both(&mut l, 4, &rollback).is_none());
                    }
                    let mut crossed = history(4, &rows);
                    crossed["ordinaryChildWitnesses"]
                        .as_array_mut()
                        .unwrap()
                        .swap(0, 1);
                    assert!(refresh(&mut l, SCOPE, siblings(&IDS, &IDS), crossed).is_none());
                    for alias in [json!(SESSION), rows[1]["sessionId"].clone()] {
                        let mut bad = history(4, &rows);
                        bad["turns"][1]["sessionId"] = alias;
                        assert!(refresh(&mut l, SCOPE, siblings(&IDS, &IDS), bad).is_none());
                    }
                    let read = both(&mut l, 4, &rows).unwrap();
                    assert!(read.get("ordinaryChildWitnesses").is_none());
                    for t in &read["turns"].as_array().unwrap()[1..] {
                        for field in ["sessionId", "harness", "model"] {
                            assert_eq!(t.get(field), Some(&Value::Null));
                        }
                    }
                    for i in [1 - first, first] {
                        commit(&mut l, &rows[i], false);
                        assert_eq!(l.can_finish_status(request(owner(&rows[i]))), i == first);
                    }
                }
            }
        }
    }

    // A released first owner must remain attached until its reserved peer
    // commits the insertion that still depends on that owner's identity.
    fn close_barrier([target, survivor]: [&str; 2], claimed: bool) {
        let mut l = pair([target, survivor]);
        let mut rows = [streaming(1, target), streaming(2, survivor)];
        claim(&mut l, target);
        commit(&mut l, &rows[0], true);
        capture(&mut l, &mut rows[0]);
        let mut claims = vec![target];
        if claimed {
            claim(&mut l, survivor);
            claims.push(survivor);
        }
        end(&mut l, &mut rows[0]);
        let early = refresh(
            &mut l,
            SCOPE,
            siblings(&IDS, &claims),
            history(3, &rows[..1]),
        )
        .expect("interrupted owner with a reserved peer");
        assert_eq!(early["turns"][1]["status"], "interrupted");
        assert!(early.get("ordinaryEditToken").is_none());
        if !claimed {
            claim(&mut l, survivor);
        }
        commit(&mut l, &rows[1], true);
        let fresh = both(&mut l, 4, &rows).expect("surviving insertion verified");
        assert_eq!(fresh["turns"][2]["contextId"], survivor);
        assert_eq!(fresh["turns"][2]["status"], "streaming");
        assert!(
            early.get("ordinaryCloseTokens").is_none(),
            "premature close while the peer still depends on the interrupted owner"
        );
        // The early close confirmation has expired. A subsequent insertion
        // cannot replay it, and a normal idle edit requires a new read.
        assert!(fresh.get("ordinaryCloseTokens").is_none());
        assert!(fresh.get("ordinaryEditToken").is_none());
        end(&mut l, &mut rows[1]);
        let idle = both(&mut l, 5, &rows).expect("both jobs released");
        assert!(idle["ordinaryEditToken"].is_string());
    }

    #[test]
    fn close_barrier_a_then_pending_b() {
        close_barrier([A, B], false);
    }

    #[test]
    fn close_barrier_b_then_pending_a() {
        close_barrier([B, A], false);
    }

    #[test]
    fn close_barrier_a_then_claimed_b() {
        close_barrier([A, B], true);
    }

    #[test]
    fn close_barrier_b_then_claimed_a() {
        close_barrier([B, A], true);
    }

    #[test]
    fn close_only_interrupted_owner_and_retain_its_exact_detached_witness() {
        for target in 0..2 {
            for captured in [false, true] {
                let mut l = pair(IDS);
                let mut rows = [streaming(1, A), streaming(2, B)];
                for row in &mut rows {
                    claim(&mut l, owner(row));
                    commit(&mut l, row, true);
                    if captured || owner(row) != IDS[target] {
                        capture(&mut l, row);
                    }
                }
                end(&mut l, &mut rows[target]);
                let read = both(&mut l, 3, &rows).unwrap();
                // firstWithFirst cannot become firstWithEstablished by refresh.
                assert!(read.get("ordinaryChildTokens").is_none());
                let closes = read["ordinaryCloseTokens"].as_array().unwrap();
                assert_eq!(closes.len(), 1);
                let id = IDS[target];
                assert_eq!(closes[0]["contextId"], id);
                assert_eq!(closes[0]["turnId"], rows[target]["id"]);
                let key = closes[0]["token"].as_str();
                let wrong = json!({"contextId":IDS[1-target]});
                assert!(l.admit(SCOPE, chat_edit::CLOSE, &wrong, key).is_none());
                let arg = json!({"contextId":id});
                let ticket = l.admit(SCOPE, chat_edit::CLOSE, &arg, key).unwrap();
                assert_eq!(l.pending_close(ticket), Some(turn_id(&rows[target])));
                l.finish(ticket, Some(Value::Null)).unwrap();
                let mut tabs = siblings(&IDS, &IDS);
                tabs.as_array_mut().unwrap().remove(2 + target);
                let mut detached = history(4, &rows);
                detached["turns"].as_array_mut().unwrap().remove(1 + target);
                detached["ordinaryDetached"] = json!(true);
                detached["ordinaryChildWitnesses"][target]["owner"] = Value::Null;
                let mut switched = detached.clone();
                switched["ordinaryChildWitnesses"][target]["digest"] =
                    detached["ordinaryChildWitnesses"][1 - target]["digest"].clone();
                assert!(refresh(&mut l, SCOPE, tabs.clone(), switched).is_none());
                let live = refresh(&mut l, SCOPE, tabs, detached).unwrap();
                assert_eq!(live["turns"][1]["contextId"], IDS[1 - target]);
                assert_eq!(live["turns"][1]["status"], "streaming");
                assert!(l.admit(SCOPE, chat_edit::CLOSE, &arg, key).is_none());
            }
        }
    }

    fn with_established() -> (Ledger, Value, Value) {
        let mut l = launch_child();
        let prior = executed(true)["turns"][1].clone();
        let mut read = refresh(
            &mut l,
            SCOPE,
            spent(),
            history(2, std::slice::from_ref(&prior)),
        )
        .unwrap();
        for n in 2..=3 {
            let ticket = request_fork(&mut l, &read).unwrap();
            let tabs = siblings(&[A, B, C][..n], &[A]);
            l.finish(ticket, Some(tabs[n + 1].clone())).unwrap();
            read = refresh(
                &mut l,
                SCOPE,
                tabs,
                history(n as u64 + 1, std::slice::from_ref(&prior)),
            )
            .unwrap();
        }
        for id in [B, C] {
            assert_eq!(
                *action(&read, id, "first"),
                json!({"contextId":id,"intent":"first",
                "expectedLatestTurnId":null,"token":key(&read,id),"firstWithFirstAndEstablished":true})
            );
        }
        (l, read, prior)
    }

    #[test]
    fn combined_permission_allows_explicit_resume_after_verified_release_only() {
        for [a, b] in [[B, C], [C, B]] {
            let (mut l, read, prior) = with_established();
            let mut rows = [prior, streaming(2, a), streaming(3, b)];
            for row in &mut rows[1..] {
                let id = owner(row);
                reserve(&mut l, &read, id, 4);
                claim(&mut l, id);
                commit(&mut l, row, true);
                capture(&mut l, row);
            }
            end(&mut l, &mut rows[1]);
            let old = key(&read, a);
            assert!(l
                .consume_child_if(SCOPE, a, None, old, PROMPT, || panic!())
                .is_none());
            let tabs = siblings(&[A, B, C], &[A, B, C]);
            let fresh = refresh(&mut l, SCOPE, tabs, history(5, &rows)).unwrap();
            let resume = action(&fresh, a, "resume");
            assert_eq!(resume["paired"], true);
            let token = resume["token"].as_str().unwrap();
            for i in [0, 2, 1] {
                let grant = l.consume_child_if(
                    SCOPE,
                    a,
                    Some(turn_id(&rows[i])),
                    token,
                    crate::chat_resume::PROMPT,
                    || true,
                );
                assert_eq!(grant.is_some(), i == 1);
            }
            assert!(l.multi());
            assert!(!l.claim(SCOPE, request(a), a, EXAMPLE_ID));
            assert!(l
                .admit(
                    SCOPE,
                    chat_edit::CLOSE,
                    &json!({"contextId":a}),
                    fresh["ordinaryCloseTokens"][0]["token"].as_str()
                )
                .is_none());
        }
    }

    #[test]
    fn long_lived_first_outlasts_two_distinct_claims_without_reusing_grants() {
        let ids = [A, B, C];
        let (mut l, read) = setup(&ids);
        let mut rows = [streaming(1, A), streaming(2, B), streaming(3, C)];
        for row in &rows[..2] {
            reserve(&mut l, &read, owner(row), 3);
            claim(&mut l, owner(row));
            commit(&mut l, row, true);
        }
        capture(&mut l, &mut rows[1]);
        end(&mut l, &mut rows[1]);
        let stale = key(&read, C);
        assert!(l
            .consume_child_if(SCOPE, C, None, stale, PROMPT, || panic!())
            .is_none());
        let fresh = refresh(&mut l, SCOPE, siblings(&ids, &IDS), history(4, &rows[..2])).unwrap();
        assert!(l
            .consume_child_if(SCOPE, C, None, stale, PROMPT, || panic!())
            .is_none());
        reserve(&mut l, &fresh, C, 4);
        assert!(!l.claim(SCOPE, request(B), C, EXAMPLE_ID));
        claim(&mut l, C);
        commit(&mut l, &rows[2], true);
        capture(&mut l, &mut rows[2]);
        capture(&mut l, &mut rows[0]);
        let mut changed = rows.clone();
        changed[1]["events"][0]["event"]["text"] = json!("rewritten");
        assert!(refresh(&mut l, SCOPE, siblings(&ids, &ids), history(5, &changed)).is_none());
        let live = refresh(&mut l, SCOPE, siblings(&ids, &ids), history(5, &rows)).unwrap();
        assert_eq!(live["turns"][2]["status"], "interrupted");
        assert!(live.get("ordinaryChildTokens").is_none());
    }

    #[test]
    fn revoked_checkout_drains_each_exact_terminal_once() {
        for order in ORDERS {
            let mut l = pair(order);
            let rows = [streaming(1, A), streaming(2, B)];
            for row in &rows {
                claim(&mut l, owner(row));
                commit(&mut l, row, true);
            }
            l.revoke_grants(|_| true);
            for (i, id) in order.into_iter().enumerate() {
                let own = turn_id(&rows[usize::from(id == B)]);
                let other = turn_id(&rows[usize::from(id == A)]);
                assert!(!l.can_release(SCOPE, request(id)));
                assert!(!l.commit(SCOPE, request(id), id, other, false));
                assert!(!l.commit((2, 1), request(id), id, own, false));
                assert!(l.commit(SCOPE, request(id), id, own, false));
                assert!(!l.commit(SCOPE, request(id), id, own, false));
                assert!(l.can_release(SCOPE, request(id)));
                assert_eq!(l.can_finish_status(request(id)), i == 1);
            }
        }
    }

    #[test]
    fn reconcile_independent_durable_states_once_without_granting_spent_seeds() {
        // 0 reserved, 1 claimed, 2 inserted, 3 captured, 4 settled.
        for a in 0..=4 {
            for b in 0..=4 {
                let mut l = pair(IDS);
                let mut rows = vec![];
                let mut claims = vec![];
                for (id, phase) in [(B, b), (A, a)] {
                    if phase > 0 {
                        claim(&mut l, id);
                        claims.push(id);
                    }
                    if phase >= 2 {
                        let mut row = streaming(rows.len() as u64 + 1, id);
                        commit(&mut l, &row, true);
                        if phase >= 3 {
                            capture(&mut l, &mut row);
                        }
                        if phase == 4 {
                            commit(&mut l, &row, false);
                        }
                        interrupt(&mut row);
                        rows.push(row);
                    }
                }
                l.retire(|_| true);
                let next = (2, 2);
                let tabs = siblings(&IDS, &claims);
                let raw = |revision| {
                    if claims.len() == 2 && rows.is_empty() {
                        let mut h = example_history();
                        h["ordinaryRevision"] = json!(revision);
                        h
                    } else {
                        history(revision, &rows)
                    }
                };
                if !claims.is_empty() {
                    assert!(refresh(&mut l, next, siblings(&IDS, &[]), history(1, &[])).is_none());
                }
                let read = refresh(&mut l, next, tabs.clone(), raw(1))
                    .unwrap_or_else(|| panic!("states {a} {b}"));
                for (id, phase) in [(A, a), (B, b)] {
                    let grants = read["ordinaryChildTokens"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter(|g| g["contextId"] == id)
                        .collect::<Vec<_>>();
                    assert_eq!(grants.iter().any(|g| g["intent"] == "first"), phase == 0);
                    assert_eq!(
                        read["ordinarySendTokens"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .any(|g| g["contextId"] == id),
                        phase == 1
                    );
                    if phase >= 2 {
                        assert_eq!(
                            action(&read, id, "resume").get("paired").is_some(),
                            phase >= 3
                        );
                    }
                    assert!(!l.claim(SCOPE, request(id), id, EXAMPLE_ID));
                }
                let later = refresh(&mut l, next, tabs, raw(2)).unwrap();
                assert_eq!(read["turns"], later["turns"]);
            }
        }
    }

    #[test]
    fn observed_claim_does_not_supply_a_missing_receipt_for_an_insert() {
        for [a, b] in ORDERS {
            let mut l = pair(IDS);
            claim(&mut l, a);
            l.retire(|_| true);
            let next = (2, 2);
            let tabs = siblings(&IDS, &IDS);
            let mut forged = streaming(1, b);
            interrupt(&mut forged);
            assert!(refresh(&mut l, next, tabs.clone(), history(1, &[forged])).is_none());
            assert!(!l.claim(SCOPE, request(b), b, EXAMPLE_ID));
            let mut raw = example_history();
            raw["ordinaryRevision"] = json!(1);
            let read = refresh(&mut l, next, tabs, raw).unwrap();
            assert!(read.get("ordinaryChildTokens").is_none());
            assert_eq!(read["ordinarySendTokens"].as_array().unwrap().len(), 3);
        }
    }
}
