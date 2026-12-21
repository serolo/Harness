// Invoke only the exported adapter, like the string boundary used by the app proof.
use super::replay;
use serde_json::{Value, json};

const LEFT: &str = "child49-009ae96b812b4f7d64168de74b782d2367129a41f1a55fe26d777342d9049e0a";
const RIGHT: &str = "child49-2520a7e656e382319ad49d6491a7e454916b45267635cf265e30178c014e8610";

fn input(changes: Value) -> String {
    let mut record = json!({
        "first":"right", "mode":"second", "lineage":"pending", "peer":"captured",
        "grant":"narrow", "generation":1, "feed":1, "revision":2,
        "crossed":false, "retained":0, "padding":0, "pending":false
    });
    record
        .as_object_mut()
        .unwrap()
        .extend(changes.as_object().unwrap().clone());
    record.to_string()
}

fn decision(changes: Value) -> Value {
    let result = replay(input(changes));
    let record: Value = serde_json::from_str(&result).expect("expected a decision");
    assert_eq!(record.as_array().unwrap().len(), 10);
    record
}

#[test]
fn each_child_gets_its_own_winner_and_handle() {
    for grant in ["narrow", "combined"] {
        for (first, own, peer) in [("right", LEFT, RIGHT), ("left", RIGHT, LEFT)] {
            let row = decision(json!({"grant":grant,"first":first}));
            assert_eq!(
                row[2],
                json!([1, "codex", "offline-example-v1", own, "established", false])
            );
            assert_eq!(row[7], json!([2]));
            assert_eq!(row[9], peer);
            assert_eq!(row[8]["rows"][0][0], first);
            assert_eq!(row[8]["edges"], json!(["working", "needs_attention"]));
        }
    }
}

#[test]
fn deny_unproved_pairs_without_a_turn() {
    for change in [
        json!({"grant":"substituted"}),
        json!({"grant":"legacy"}),
        json!({"grant":"unilateral"}),
        json!({"peer":"same"}),
        json!({"peer":"settling"}),
        json!({"peer":"unverified"}),
        json!({"peer":"full"}),
        json!({"peer":"stale"}),
        json!({"lineage":"exchanged"}),
        json!({"lineage":"spent"}),
        json!({"lineage":"sourceCleared"}),
        json!({"lineage":"revoked"}),
        json!({"revision":3}),
        json!({"feed":2}),
    ] {
        let row = decision(change.clone());
        assert!(row[2].is_null(), "{change}");
        assert_eq!(row[7], json!([]), "{change}");
    }
}

#[test]
fn an_irreversible_claim_alone_has_no_turn_or_working_edge() {
    for peer in ["reserved", "claimed"] {
        let row = decision(json!({"peer":peer,"lineage":"afterClaim"}));
        assert_eq!(
            row[2],
            json!([1, "codex", "offline-example-v1", null, "spent", false])
        );
        assert_eq!(row[7], json!([]));
        assert_eq!(row[5], "idle");
        assert!(row[9].is_null());
    }
    let before = decision(json!({"peer":"claimed","lineage":"beforeClaim"}));
    assert!(before[2].is_null());
    assert_eq!(before[5], "idle");
    for peer in ["uncaptured", "captured"] {
        let row = decision(json!({"peer":peer,"lineage":"afterClaim"}));
        assert_eq!(row[5], "working");
        assert_eq!(row[7], json!([]));
    }
    for lineage in ["beforeCapture", "alias"] {
        let row = decision(json!({"peer":"claimed","lineage":lineage}));
        assert_eq!(
            row[2],
            json!([1, "codex", "offline-example-v1", null, "missing", false])
        );
        assert_eq!(row[7], json!([1]));
        assert_eq!(row[5], "needs_attention");
    }
}

#[test]
fn reserve_both_handles_and_prompts_before_claim() {
    for (peer, pending, max) in [
        ("uncaptured", true, 56531),
        ("uncaptured", false, 59097),
        ("captured", true, 58398),
        ("captured", false, 60964),
    ] {
        for (n, allowed) in [(max, true), (max + 1, false)] {
            let row = decision(json!({"peer":peer,"pending":pending,"padding":n}));
            assert_eq!(row[6], allowed);
            assert_eq!(row[2].is_array(), allowed);
        }
    }
}

#[test]
fn invalid_private_inputs_are_not_denial_receipts() {
    for raw in [
        "null".to_owned(),
        "[".to_owned(),
        " ".repeat(2049) + &input(json!({})),
        input(json!({"firstWithFirst":true})),
        input(json!({"sessionId":LEFT})),
        input(json!({"revision":1.25})),
        input(json!({"peer":"idle"})),
        input(json!({"grant":"firstWithFirst"})),
        input(json!({"feed":false})),
    ] {
        assert_eq!(replay(raw), "");
    }
}
