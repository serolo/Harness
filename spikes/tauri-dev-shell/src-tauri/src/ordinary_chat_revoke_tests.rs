mod ordinary_chat_revoke {
    use super::*;

    const SCOPE: diff::Scope = (1, 1);
    const REQUEST: &str = "chat-1";
    const TAB: &str = "00000000-0000-7000-8000-000000000001";
    const TURN: &str = "00000000-0000-7000-8000-000000000002";
    const OTHER: &str = "00000000-0000-7000-8000-000000000003";

    fn receipt(edge: &str) -> Value {
        json!({"ordinaryCommit":edge, "contextId":TAB, "turnId":TURN})
    }

    fn bound() -> ReviewLedgers {
        bind_first(false).0
    }

    fn send_token<'a>(history: &'a Value, context: &str) -> &'a str {
        let grant = history["ordinarySendTokens"]
            .as_array()
            .unwrap()
            .iter()
            .find(|grant| grant["contextId"] == context)
            .unwrap();
        grant["token"].as_str().unwrap()
    }

    fn bind_first(with_sibling: bool) -> (ReviewLedgers, Value) {
        let mut ledger = ReviewLedgers::default();
        let arg = json!({"workspaceId":chat::PRIMARY});
        let mut tabs = json!([{
            "id":TAB, "workspaceId":chat::PRIMARY, "position":0, "label":"Untitled",
            "createdAt":1, "forkSession":false, "initialSessionId":null,
            "initialHarness":null, "initialModel":null
        }]);
        let list = ledger.chat.begin(SCOPE, chat::TABS, &arg).unwrap();
        ledger.chat.finish(list, Some(tabs.clone())).unwrap();
        let read = ledger.chat.begin(SCOPE, chat::HISTORY, &arg).unwrap();
        let mut history = ledger
            .chat
            .finish(read, Some(json!({"turns":[],"ordinaryRevision":1})))
            .unwrap();
        if with_sibling {
            let ticket = ledger
                .chat
                .admit(
                    SCOPE,
                    chat_edit::CREATE,
                    &arg,
                    history["ordinaryEditToken"].as_str(),
                )
                .unwrap();
            let mut second = tabs[0].clone();
            second["id"] = json!(OTHER);
            second["position"] = json!(1);
            ledger.chat.finish(ticket, Some(second.clone())).unwrap();
            tabs.as_array_mut().unwrap().push(second);
            let list = ledger.chat.begin(SCOPE, chat::TABS, &arg).unwrap();
            ledger.chat.finish(list, Some(tabs)).unwrap();
            let read = ledger.chat.begin(SCOPE, chat::HISTORY, &arg).unwrap();
            history = ledger
                .chat
                .finish(read, Some(json!({"turns":[],"ordinaryRevision":2})))
                .unwrap();
        }
        let token = send_token(&history, TAB);
        assert!(ledger
            .chat
            .consume_if(SCOPE, TAB, None, Some(token), "first", || true));
        ledger.chat.bind_stream_run(TAB, REQUEST).unwrap();
        ledger.begin_chat_status(SCOPE, REQUEST);
        (ledger, history)
    }

    #[test]
    fn revoked_chunk_forbids_delivery_to_both_streams_even_after_restoration() {
        let (mut ledger, history) = bind_first(true);
        let other = |edge| {
            json!({
                "ordinaryCommit":edge, "contextId":OTHER,
                "turnId":"00000000-0000-7000-8000-000000000004"
            })
        };
        let token = send_token(&history, OTHER);
        assert!(ledger
            .chat
            .consume_if(SCOPE, OTHER, None, Some(token), "second", || true));
        ledger.chat.bind_stream_run(OTHER, "chat-2").unwrap();
        ledger.begin_chat_status(SCOPE, "chat-2");
        assert!(ledger.receive_chat_commit(SCOPE, REQUEST, &receipt("admit"), true));
        assert!(ledger.receive_chat_status(SCOPE, REQUEST, &json!("working"), true));
        assert!(ledger.receive_chat_commit(SCOPE, "chat-2", &other("admit"), true));
        assert!(ledger.chat_delivery_allowed(SCOPE, "chat-2", true));
        assert!(!ledger.chat_delivery_allowed(SCOPE, REQUEST, false));
        assert!(!ledger.chat_delivery_allowed(SCOPE, "chat-2", true));
        assert!(!ledger.chat_delivery_allowed(SCOPE, REQUEST, true));
        assert!(ledger.receive_chat_commit(SCOPE, REQUEST, &receipt("settle"), true));
        assert!(!ledger.chat.can_release(SCOPE, "chat-2"));
        assert!(ledger.receive_chat_commit(SCOPE, "chat-2", &other("settle"), true));
        assert!(!ledger.receive_chat_status(SCOPE, "chat-2", &json!("needs_attention"), true));
        let owner = ledger.chat_status.as_ref().unwrap();
        assert!(!owner.working && owner.expected.is_none());
        ledger.retire(|scope| scope == SCOPE);
        assert!(!ledger.chat_delivery_allowed(SCOPE, "chat-2", true));
    }

    #[test]
    fn revoked_chunk_invalidates_unspent_sibling_send_grant() {
        let (mut ledger, history) = bind_first(true);
        let token = send_token(&history, OTHER);
        assert!(ledger.receive_chat_commit(SCOPE, REQUEST, &receipt("admit"), true));
        assert!(ledger.receive_chat_status(SCOPE, REQUEST, &json!("working"), true));
        assert!(ledger.chat_delivery_allowed(SCOPE, REQUEST, true));
        assert!(!ledger.chat_delivery_allowed(SCOPE, REQUEST, false));
        assert!(ledger.chat_draining(SCOPE));
        assert!(!ledger
            .chat
            .consume_if(SCOPE, OTHER, None, Some(token), "second", || true));
    }

    #[test]
    fn stale_chunks_cannot_publish_or_revoke_the_current_owner() {
        let mut ledger = bound();
        assert!(ledger.receive_chat_commit(SCOPE, REQUEST, &receipt("admit"), true));
        assert!(ledger.receive_chat_status(SCOPE, REQUEST, &json!("working"), true));
        for (scope, id) in [((2, 1), REQUEST), ((1, 2), REQUEST), (SCOPE, "other")] {
            assert!(!ledger.chat_delivery_allowed(scope, id, true));
            assert!(!ledger.chat_delivery_allowed(scope, id, false));
        }
        assert!(ledger.chat_delivery_allowed(SCOPE, REQUEST, true));
        assert!(ledger.receive_chat_commit(SCOPE, REQUEST, &receipt("settle"), true));
        assert!(ledger.receive_chat_status(SCOPE, REQUEST, &json!("needs_attention"), true));
    }

    #[test]
    fn revoke_after_working_drains_privately_before_release() {
        let mut ledger = bound();
        assert!(ledger.receive_chat_commit(SCOPE, REQUEST, &receipt("admit"), true));
        assert!(ledger.receive_chat_status(SCOPE, REQUEST, &json!("working"), true));
        assert!(!ledger.chat.can_release(SCOPE, REQUEST));
        assert!(ledger.receive_chat_commit(SCOPE, REQUEST, &receipt("settle"), false));
        assert!(ledger.chat_status.as_ref().unwrap().expected.is_some());
        assert!(!ledger.receive_chat_status(SCOPE, REQUEST, &json!("needs_attention"), false));
        let owner = ledger.chat_status.as_ref().unwrap();
        assert!(!owner.working && owner.expected.is_none());
        assert!(ledger.chat.can_release(SCOPE, REQUEST));
    }

    #[test]
    fn revoke_before_working_never_redelivers_even_if_checkout_returns() {
        let mut ledger = bound();
        assert!(ledger.receive_chat_commit(SCOPE, REQUEST, &receipt("admit"), true));
        assert!(!ledger.receive_chat_status(SCOPE, REQUEST, &json!("working"), false));
        assert!(ledger.chat_status.as_ref().unwrap().working);
        assert!(ledger.receive_chat_commit(SCOPE, REQUEST, &receipt("settle"), true));
        assert!(!ledger.receive_chat_status(SCOPE, REQUEST, &json!("needs_attention"), true));
        let owner = ledger.chat_status.as_ref().unwrap();
        assert!(!owner.working && owner.expected.is_none());
        assert!(ledger.chat.can_release(SCOPE, REQUEST));
    }

    #[test]
    fn revoked_drain_rejects_mismatched_receipts_and_stale_status() {
        let mut ledger = bound();
        let attention = json!("needs_attention");
        assert!(ledger.receive_chat_commit(SCOPE, REQUEST, &receipt("admit"), true));
        assert!(ledger.receive_chat_status(SCOPE, REQUEST, &json!("working"), true));
        assert!(!ledger.receive_chat_status(SCOPE, REQUEST, &attention, false));
        for (field, value) in [
            ("turnId", TAB),
            ("contextId", TURN),
            ("ordinaryCommit", "admit"),
            ("extra", "invalid"),
        ] {
            let mut forged = receipt("settle");
            forged[field] = json!(value);
            assert!(!ledger.receive_chat_commit(SCOPE, REQUEST, &forged, false));
        }
        let stale = [((2, 1), REQUEST), ((1, 2), REQUEST), (SCOPE, "other")];
        for (scope, request) in stale {
            assert!(!ledger.receive_chat_commit(scope, request, &receipt("settle"), false));
        }
        assert!(!ledger.chat.can_release(SCOPE, REQUEST));
        assert!(ledger.receive_chat_commit(SCOPE, REQUEST, &receipt("settle"), false));
        for (scope, request) in stale {
            assert!(!ledger.receive_chat_status(scope, request, &attention, false));
        }
        assert!(!ledger.receive_chat_status(SCOPE, REQUEST, &json!("working"), false));
        let owner = ledger.chat_status.as_ref().unwrap();
        assert!(owner.working && owner.expected.is_some());
        assert!(!ledger.receive_chat_status(SCOPE, REQUEST, &attention, false));
        let owner = ledger.chat_status.as_ref().unwrap();
        assert!(!owner.working && owner.expected.is_none());
        assert!(!ledger.receive_chat_commit(SCOPE, REQUEST, &receipt("settle"), false));
        assert!(!ledger.receive_chat_status(SCOPE, REQUEST, &attention, true));
    }
}
