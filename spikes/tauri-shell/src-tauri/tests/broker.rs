use std::sync::atomic::Ordering;

use harness_tauri_spike::broker::{
    validate_invoke, validate_stream_request, BrokerState, MAX_FRAME_BYTES, MAX_ID_BYTES,
    MAX_PAYLOAD_BYTES, MAX_STREAM_BYTES, MIN_FRAME_BYTES,
};
use serde_json::{json, Value};

fn event_name(id: &str) -> String {
    format!("harness-spike:spike:broadcast:{id}")
}

#[test]
fn command_dispatch_is_closed_typed_and_content_bounded() {
    let response = validate_invoke("spike:ping", &json!({ "value": "hello" }))
        .expect("allowlisted ping should succeed");
    assert_eq!(response, json!({ "value": "hello", "runtime": "tauri" }));

    let unknown = validate_invoke("spike:not-real", &Value::Null)
        .expect_err("unknown route must be rejected");
    assert_eq!(unknown.code, "invalid_input");
    assert_eq!(unknown.message, "unknown command route");
    assert!(unknown.details.is_none());

    let malformed = validate_invoke("spike:ping", &json!({ "value": 42 }))
        .expect_err("wrong payload type must be rejected");
    assert_eq!(malformed.code, "invalid_input");
    assert_eq!(malformed.message, "malformed command payload");
    assert!(malformed.details.is_none());

    let oversized = "x".repeat(MAX_PAYLOAD_BYTES + 1);
    let error = validate_invoke("spike:ping", &json!({ "value": oversized }))
        .expect_err("oversized payload must be rejected before dispatch");
    assert_eq!(error.message, "command payload is too large");
    assert!(error.details.is_none());
}

#[test]
fn structured_failure_keeps_only_allowlisted_safe_details() {
    let error = validate_invoke("spike:fail", &json!({ "code": "invalid_input" }))
        .expect_err("synthetic failure route always rejects");

    assert_eq!(error.code, "invalid_input");
    assert_eq!(error.message, "synthetic spike failure");
    assert_eq!(error.details, Some(json!({ "kind": "synthetic" })));
    let serialized = serde_json::to_value(error).expect("error should serialize");
    assert_eq!(serialized["__appError"], true);
    assert_eq!(serialized["code"], "invalid_input");
    assert_eq!(serialized["details"], json!({ "kind": "synthetic" }));

    let unknown_code = validate_invoke("spike:fail", &json!({ "code": "raw-secret" }))
        .expect_err("arbitrary error codes must not cross the boundary");
    assert_eq!(unknown_code.code, "invalid_input");
    assert_eq!(unknown_code.message, "unknown error code");
    assert!(unknown_code.details.is_none());
}

#[test]
fn broadcast_payload_is_renderer_input_only_and_rejects_privileged_fields() {
    let valid = validate_invoke("spike:broadcast", &json!({ "sequence": 7 }))
        .expect("renderer may provide only the broadcast sequence");
    assert_eq!(valid, Value::Null);

    for payload in [
        json!({ "sequence": 7, "source": "webview" }),
        json!({ "sequence": 7, "unknown": true }),
        json!({ "sequence": 7, "source": "rust", "token": "secret" }),
    ] {
        let error = validate_invoke("spike:broadcast", &payload)
            .expect_err("caller-provided source and unknown fields must be rejected");
        assert_eq!(error.code, "invalid_input");
        assert_eq!(error.message, "malformed command payload");
        assert!(error.details.is_none());
    }
}

#[test]
fn subscriptions_reject_invalid_and_duplicate_ownership_ids() {
    let state = BrokerState::new();
    let id = "subscription-1";

    state
        .subscribe(id, "spike:broadcast", &event_name(id))
        .expect("first subscription should succeed");
    assert_eq!(state.counts(), (1, 0));

    let duplicate = state
        .subscribe(id, "spike:broadcast", &event_name(id))
        .expect_err("duplicate live id must not replace its owner");
    assert_eq!(duplicate.code, "conflict");
    assert_eq!(state.counts(), (1, 0));

    let wrong_event = state
        .subscribe(
            "subscription-2",
            "spike:unknown",
            &event_name("subscription-2"),
        )
        .expect_err("unknown event must be rejected");
    assert_eq!(wrong_event.code, "invalid_input");

    let wrong_target = state
        .subscribe("subscription-2", "spike:broadcast", "other:event")
        .expect_err("renderer must not choose an arbitrary event target");
    assert_eq!(wrong_target.message, "invalid event target");

    assert!(state.unsubscribe(id).expect("unsubscribe should succeed"));
    assert!(!state
        .unsubscribe(id)
        .expect("duplicate unsubscribe should be idempotent"));
    assert_eq!(state.counts(), (0, 0));
}

#[test]
fn subscription_registry_has_a_hard_capacity_and_recovers_after_unsubscribe() {
    let state = BrokerState::new();
    let mut accepted = Vec::new();
    let mut capacity_error = None;

    for index in 0..4096 {
        let id = format!("subscription-{index}");
        match state.subscribe(&id, "spike:broadcast", &event_name(&id)) {
            Ok(()) => accepted.push(id),
            Err(error) => {
                capacity_error = Some(error);
                break;
            }
        }
    }

    let error = capacity_error.expect("subscription registry must reject bounded exhaustion");
    assert_eq!(error.code, "conflict");
    assert_eq!(error.message, "subscription capacity reached");
    assert!(!accepted.is_empty());
    assert!(accepted.len() < 4096);
    assert_eq!(state.counts(), (accepted.len(), 0));

    let released = accepted
        .pop()
        .expect("at least one subscription was accepted");
    assert!(state
        .unsubscribe(&released)
        .expect("releasing capacity should succeed"));
    state
        .subscribe(
            "subscription-recovered",
            "spike:broadcast",
            &event_name("subscription-recovered"),
        )
        .expect("registry should accept a new owner after capacity is released");
    assert_eq!(state.counts(), (accepted.len() + 1, 0));
}

#[test]
fn transport_ids_have_strict_length_and_character_bounds() {
    let state = BrokerState::new();
    let max_id = "a".repeat(MAX_ID_BYTES);
    state
        .subscribe(&max_id, "spike:broadcast", &event_name(&max_id))
        .expect("maximum length id should be accepted");

    for invalid in [
        String::new(),
        "a".repeat(MAX_ID_BYTES + 1),
        "contains:delimiter".to_owned(),
        "contains/slash".to_owned(),
        "contains whitespace".to_owned(),
    ] {
        let error = state
            .insert_producer(&invalid)
            .err()
            .expect("invalid id must be rejected");
        assert_eq!(error.code, "invalid_input");
        assert_eq!(error.message, "invalid transport id");
    }
}

#[test]
fn producer_cancellation_is_idempotent_and_releases_state() {
    let state = BrokerState::new();
    let cancelled = state
        .insert_producer("stream-1")
        .expect("producer should be registered");
    assert_eq!(state.counts(), (0, 1));

    let duplicate = state
        .insert_producer("stream-1")
        .err()
        .expect("duplicate stream id must be rejected");
    assert_eq!(duplicate.code, "conflict");
    assert!(!cancelled.load(Ordering::Acquire));

    assert!(state
        .cancel_producer("stream-1")
        .expect("first cancellation should find producer"));
    assert!(cancelled.load(Ordering::Acquire));
    assert!(!state
        .cancel_producer("stream-1")
        .expect("second cancellation should be idempotent"));
    assert!(state.finish_producer_generation("stream-1", cancelled.generation()));
    assert_eq!(state.counts(), (0, 0));
}

#[test]
fn old_worker_completion_cannot_remove_a_restarted_same_id_generation() {
    let state = BrokerState::new();
    let old = state
        .insert_producer("stream-reused")
        .expect("old generation should register");
    assert!(state
        .cancel_producer("stream-reused")
        .expect("old generation should be cancelled"));

    let replacement = state
        .insert_producer("stream-reused")
        .expect("same id should restart immediately under a new generation");
    assert_ne!(old.generation(), replacement.generation());
    assert_eq!(state.counts(), (0, 1));

    assert!(state.finish_producer_generation("stream-reused", old.generation()));
    assert_eq!(
        state.counts(),
        (0, 1),
        "late completion from the old worker must not remove the replacement",
    );
    assert!(!replacement.load(Ordering::Acquire));

    assert!(state.finish_producer_generation("stream-reused", replacement.generation()));
    assert_eq!(state.counts(), (0, 0));
}

#[test]
fn producer_registry_has_a_hard_capacity_and_recovers_after_cancel() {
    let state = BrokerState::new();
    let mut accepted = Vec::new();
    let mut capacity_error = None;

    for index in 0..4096 {
        let id = format!("stream-{index}");
        match state.insert_producer(&id) {
            Ok(cancelled) => accepted.push((id, cancelled)),
            Err(error) => {
                capacity_error = Some(error);
                break;
            }
        }
    }

    let error = capacity_error.expect("producer registry must reject bounded exhaustion");
    assert_eq!(error.code, "conflict");
    assert_eq!(error.message, "producer capacity reached");
    assert!(!accepted.is_empty());
    assert!(accepted.len() < 4096);
    assert_eq!(state.counts(), (0, accepted.len()));

    let (released, cancellation) = accepted.pop().expect("at least one producer was accepted");
    assert!(state
        .cancel_producer(&released)
        .expect("releasing capacity should find the producer"));
    assert!(cancellation.load(Ordering::Acquire));
    assert!(state.finish_producer_generation(&released, cancellation.generation()));
    state
        .insert_producer("stream-recovered")
        .expect("registry should accept a new producer after capacity is released");
    assert_eq!(state.counts(), (0, accepted.len() + 1));
}

#[test]
fn cancel_all_signals_every_producer_and_clears_every_registry() {
    let state = BrokerState::new();
    state
        .subscribe(
            "subscription-1",
            "spike:broadcast",
            &event_name("subscription-1"),
        )
        .expect("subscription should be registered");
    let first = state
        .insert_producer("stream-1")
        .expect("first producer should be registered");
    let second = state
        .insert_producer("stream-2")
        .expect("second producer should be registered");

    state.cancel_all();

    assert!(first.load(Ordering::Acquire));
    assert!(second.load(Ordering::Acquire));
    assert_eq!(state.counts(), (0, 0));
}

#[test]
fn stream_validation_enforces_route_size_and_frame_boundaries() {
    let minimum = validate_stream_request(
        "stream-1",
        "spike:bytes",
        MIN_FRAME_BYTES as i64,
        MIN_FRAME_BYTES as i64,
        None,
    )
    .expect("minimum valid stream should pass");
    assert_eq!(minimum.total_bytes, MIN_FRAME_BYTES);
    assert_eq!(minimum.chunk_bytes, MIN_FRAME_BYTES);

    let maximum = validate_stream_request(
        "stream-2",
        "spike:bytes",
        MAX_STREAM_BYTES as i64,
        MAX_FRAME_BYTES as i64,
        Some(0),
    )
    .expect("maximum valid stream should pass");
    assert_eq!(maximum.total_bytes, MAX_STREAM_BYTES);
    assert_eq!(maximum.chunk_bytes, MAX_FRAME_BYTES);
    assert_eq!(maximum.fail_after_chunks, Some(0));

    for (total, chunk) in [
        (0, MIN_FRAME_BYTES as i64),
        (-1, MIN_FRAME_BYTES as i64),
        (MAX_STREAM_BYTES as i64 + 1, MAX_FRAME_BYTES as i64),
        (MIN_FRAME_BYTES as i64, MIN_FRAME_BYTES as i64 - 1),
        (MAX_FRAME_BYTES as i64 + 1, MAX_FRAME_BYTES as i64 + 1),
        (MIN_FRAME_BYTES as i64, MIN_FRAME_BYTES as i64 + 1),
    ] {
        let error = validate_stream_request("stream-3", "spike:bytes", total, chunk, None)
            .expect_err("out-of-bound stream dimensions must be rejected");
        assert_eq!(error.code, "invalid_input");
        assert!(error.details.is_none());
    }

    let unknown = validate_stream_request(
        "stream-4",
        "spike:unknown",
        MIN_FRAME_BYTES as i64,
        MIN_FRAME_BYTES as i64,
        None,
    )
    .expect_err("unknown stream route must be rejected");
    assert_eq!(unknown.message, "unknown stream route");
}

#[test]
fn failure_injection_index_must_refer_to_a_real_chunk() {
    let error = validate_stream_request(
        "stream-1",
        "spike:bytes",
        (MIN_FRAME_BYTES * 2) as i64,
        MIN_FRAME_BYTES as i64,
        Some(3),
    )
    .expect_err("failure index beyond the final chunk is malformed input");

    assert_eq!(error.code, "invalid_input");
    assert_eq!(error.message, "failure index is out of bounds");
    assert!(error.details.is_none());
}
