use super::{valid_reply, valid_request, Ledger};
use crate::{analytics_projection, diff};
use serde_json::{json, Value};
use std::{process::Command, sync::LazyLock};

const OWNER: diff::Scope = (3, 1);

fn usage(start: u64, end: u64) -> Value {
    json!({"scope":{"kind":"all"}, "startAt":start, "endAt":end, "comparison":"previous_period"})
}

fn workspace() -> Value {
    json!({"scope":{"kind":"workspace","workspaceId":"dev-workspace"},
        "startAt":100, "endAt":150, "comparison":"none"})
}

#[test]
fn exact_scope_and_comparison_only_without_any_private_fields() {
    let all = usage(100, 150);
    let dev = workspace();
    assert!(valid_request(&all));
    assert!(valid_request(&dev));
    for bad in [Value::Null, json!({}), json!([all]), json!("all")] {
        assert!(!valid_request(&bad));
    }
    for request in [&all, &dev] {
        for field in [
            "feed", "nonce", "ticket", "epoch", "anchor", "path", "panel",
        ] {
            let mut bad = request.clone();
            bad[field] = json!(1);
            assert!(!valid_request(&bad), "{field}");
        }
        for field in ["scope", "startAt", "endAt", "comparison"] {
            let mut bad = request.clone();
            bad.as_object_mut().unwrap().remove(field);
            assert!(!valid_request(&bad), "{field}");
        }
        for scope in [
            json!({"kind":"project","projectId":"dev-project"}),
            json!({"kind":"workspace","workspaceId":"sibling"}),
            json!({"kind":"workspace","workspaceId":"dev-workspace","extra":false}),
            json!({"kind":"workspace"}),
            json!({"kind":"all","workspaceId":"dev-workspace"}),
            json!([{"kind":"all"}]),
        ] {
            let mut bad = request.clone();
            bad["scope"] = scope;
            assert!(!valid_request(&bad));
        }
    }
    let mut mixed = dev;
    mixed["comparison"] = json!("previous_period");
    assert!(!valid_request(&mixed));
    mixed["scope"] = all["scope"].clone();
    mixed["comparison"] = json!("none");
    assert!(!valid_request(&mixed));
}

#[test]
fn safe_half_open_ranges_allow_one_millisecond_through_366_days() {
    const LIMIT: u64 = 366 * 86_400_000;
    const MAX: u64 = 9_007_199_254_740_991;
    for q in [usage(0, 1), usage(10, 10 + LIMIT), usage(MAX - 1, MAX)] {
        assert!(valid_request(&q));
    }
    for q in [
        usage(0, 0),
        usage(2, 1),
        usage(0, LIMIT + 1),
        usage(MAX, MAX + 1),
    ] {
        assert!(!valid_request(&q));
    }
    for bad in [json!(-1), json!(1.5), json!("1"), json!(true), Value::Null] {
        for field in ["startAt", "endAt"] {
            let mut q = usage(0, 2);
            q[field] = bad.clone();
            assert!(!valid_request(&q), "{field}");
        }
    }
}

// Read the authoritative pure definitions once using the test toolchain.
// No database, generated snapshot, or production implementation of the pin.
static CATALOG: LazyLock<Vec<Value>> = LazyLock::new(|| {
    let output = Command::new("node")
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .env_remove("NODE_OPTIONS")
        .args([
            "--experimental-strip-types",
            "--input-type=module",
            "--eval",
            "import {LOCAL_ANALYTICS_METRIC_DEFINITIONS as rows} from '../../../src/main/observability/catalog.ts'; process.stdout.write(JSON.stringify(rows))",
        ])
        .output()
        .expect("Node 22 test toolchain");
    assert!(output.status.success(), "could not load analytics catalog");
    serde_json::from_slice(&output.stdout).unwrap()
});

fn empty_metric(def: &Value) -> Value {
    let id = def["id"].as_str().unwrap();
    let counted = id.starts_with("turns.")
        || matches!(
            id,
            "knowledge.extractions"
                | "workers.calls"
                | "workers.completed"
                | "workers.fallback"
                | "workers.failed"
                | "workers.cancelled"
                | "workers.estimated_coordinator_tokens_avoided"
                | "scheduled.done"
                | "scheduled.missed"
                | "scheduled.error"
                | "scheduled.limit_resume"
                | "agents.runs"
                | "agents.completed"
                | "agents.failed"
                | "agents.cancelled"
                | "agents.dispatches"
                | "agents.dispatch_failed"
        );
    let mut coverage = json!({"eligible":0,"observed":0,"percentage":0,"status":"unavailable"});
    if id.starts_with("health.") {
        coverage["note"] = json!("Process-lifetime health snapshot is not connected.");
    } else if let Some(reason) = def.get("unavailableReason") {
        coverage["note"] = reason.clone();
    }
    let evidence = match id {
        "context.compaction_duration" | "context.compaction_reduction" => "measured",
        _ => def["evidence"].as_str().unwrap(),
    };
    json!({"metricId":id, "unit":def["unit"], "evidence":evidence,
        "coverage":coverage, "value":counted.then_some(0)})
}

pub(crate) fn empty_dashboard(q: &Value, previous: Option<(u64, u64)>) -> Value {
    let metrics: Vec<_> = CATALOG.iter().map(empty_metric).collect();
    let mut reply = json!({
        "schemaVersion":2, "scope":q["scope"],
        "range":{"startAt":q["startAt"],"endAt":q["endAt"]},
        "previousRange":null, "catalog":&*CATALOG, "metrics":metrics,
    });
    if let Some((start, end)) = previous {
        reply["previousRange"] = json!({"startAt":start,"endAt":end});
        reply["periodComparisons"] = Value::Array(
            metrics
                .iter()
                .map(|m| {
                    json!({"metricId":m["metricId"], "unit":m["unit"],
                        "current":m["value"], "previous":m["value"],
                        "delta":m["value"]})
                })
                .collect(),
        );
    }
    reply
}

#[test]
fn exact_previous_interval_is_clamped_at_zero_and_absent_for_workspace() {
    for (q, previous) in [
        (usage(100, 150), (50, 100)),
        (usage(10, 30), (0, 10)),
        (usage(0, 1), (0, 0)),
    ] {
        let mut reply = empty_dashboard(&q, Some(previous));
        assert!(valid_reply(&q, &reply));
        assert!(!valid_reply(&workspace(), &reply));
        reply["previousRange"]["startAt"] = json!(previous.0 + 1);
        assert!(!valid_reply(&q, &reply));
        reply.as_object_mut().unwrap().remove("periodComparisons");
        reply["previousRange"] = Value::Null;
        assert!(!valid_reply(&q, &reply));
    }
    let q = workspace();
    let mut reply = empty_dashboard(&q, None);
    assert!(valid_reply(&q, &reply));
    assert!(!valid_reply(&usage(100, 150), &reply));
    reply["periodComparisons"] = json!([]);
    assert!(!valid_reply(&q, &reply));
    assert!(!valid_reply(&q, &empty_dashboard(&q, Some((50, 100)))));
}

#[test]
fn reject_forged_labels_coverage_values_and_periods_before_display() {
    let q = usage(100, 150);
    let reply = empty_dashboard(&q, Some((50, 100)));
    assert!(valid_reply(&q, &reply));
    assert_eq!(reply["metrics"][0]["metricId"], "turns.total");
    assert_eq!(reply["metrics"][5]["metricId"], "tokens.input");
    for (path, bad) in [
        ("/schemaVersion", json!(1)),
        ("/range/startAt", json!(99)),
        ("/range/endAt", json!(151)),
        ("/previousRange/endAt", json!(99)),
        ("/scope/kind", json!("project")),
        ("/catalog/0/label", json!("injected")),
        ("/catalog/0/exportable", json!(false)),
        ("/metrics/0/unit", json!("tokens")),
        ("/metrics/0/metricId", json!("turns.unknown")),
        ("/metrics/0/evidence", json!("partial")),
        ("/metrics/0/value", json!(-1)),
        ("/metrics/0/value", json!(1e100)),
        ("/metrics/0/value", json!("0")),
        ("/metrics/0/coverage/status", json!("complete")),
        ("/metrics/0/coverage/eligible", json!(-1)),
        ("/metrics/0/coverage/observed", json!(1)),
        ("/metrics/0/coverage/percentage", json!(0.01)),
        ("/periodComparisons/0/current", json!(1)),
        ("/periodComparisons/0/previous", json!(1)),
        ("/periodComparisons/0/delta", Value::Null),
        ("/periodComparisons/0/unit", json!("tokens")),
        ("/periodComparisons/5/delta", json!(0)),
        ("/periodComparisons/5/previous", json!("0")),
    ] {
        let mut mutated = reply.clone();
        *mutated.pointer_mut(path).unwrap() = bad;
        assert!(!valid_reply(&q, &mutated), "{path}");
    }
    for path in [
        "",
        "/scope",
        "/range",
        "/previousRange",
        "/catalog/0",
        "/metrics/0",
        "/metrics/0/coverage",
        "/periodComparisons/0",
    ] {
        let mut mutated = reply.clone();
        mutated.pointer_mut(path).unwrap()["trace"] = json!("injected");
        assert!(!valid_reply(&q, &mutated), "{path}");
    }
    for key in ["catalog", "metrics", "periodComparisons"] {
        let mut mutated = reply.clone();
        mutated[key][1] = reply[key][0].clone();
        assert!(!valid_reply(&q, &mutated), "duplicate {key}");
        let mut mutated = reply.clone();
        mutated[key].as_array_mut().unwrap().pop();
        assert!(!valid_reply(&q, &mutated), "missing {key}");
        let mut mutated = reply.clone();
        mutated[key]
            .as_array_mut()
            .unwrap()
            .push(reply[key][0].clone());
        assert!(!valid_reply(&q, &mutated), "extra {key}");
    }
    for note in ["injected".to_owned(), "x".repeat(1024 * 1024)] {
        let mut mutated = reply.clone();
        mutated["metrics"][0]["coverage"]["note"] = json!(note);
        assert!(!valid_reply(&q, &mutated));
    }
}

#[test]
fn measured_zero_cannot_replace_absent_evidence_even_with_matching_period() {
    let q = usage(100, 150);
    let mut reply = empty_dashboard(&q, Some((50, 100)));
    assert!(valid_reply(&q, &reply));
    reply["metrics"][5]["value"] = json!(0);
    reply["periodComparisons"][5]["current"] = json!(0);
    assert!(!valid_reply(&q, &reply));
    let mut reply = empty_dashboard(&q, Some((50, 100)));
    reply["metrics"][0]["value"] = Value::Null;
    reply["periodComparisons"][0]["current"] = Value::Null;
    reply["periodComparisons"][0]["delta"] = Value::Null;
    assert!(!valid_reply(&q, &reply));
}

#[test]
fn latest_month_wins_once_and_leaves_workspace_pending() {
    let mut ledger = Ledger::default();
    let q = usage(100, 150);
    let reply = empty_dashboard(&q, Some((50, 100)));
    let dev = workspace();
    let scoped = empty_dashboard(&dev, None);
    assert!(ledger.reserve(None, &q).is_none());
    assert!(ledger.reserve(Some(OWNER), &json!({})).is_none());
    let first = ledger.reserve(Some(OWNER), &q).unwrap();
    let simultaneous = ledger.reserve(Some(OWNER), &dev).unwrap();
    let prior = ledger.reserve(Some(OWNER), &usage(50, 100)).unwrap();
    let latest = ledger.reserve(Some(OWNER), &q).unwrap();
    ledger.fail(prior);
    assert!(!ledger.accept(first, &reply));
    assert!(ledger.current(latest));
    assert!(ledger.accept(latest, &reply));
    assert!(!ledger.accept(latest, &reply));
    assert!(ledger.accept(simultaneous, &scoped));
    assert!(!ledger.accept(simultaneous, &scoped));
}

#[test]
fn invalid_reply_timeout_generation_loss_and_feed_replacement_burn_tickets() {
    let mut ledger = Ledger::default();
    let q = usage(100, 150);
    let reply = empty_dashboard(&q, Some((50, 100)));
    let invalid = ledger.reserve(Some(OWNER), &q).unwrap();
    assert!(!ledger.accept(invalid, &empty_dashboard(&workspace(), None)));
    assert!(!ledger.accept(invalid, &reply));
    let timeout = ledger.reserve(Some(OWNER), &q).unwrap();
    ledger.fail(timeout);
    assert!(!ledger.accept(timeout, &reply));
    for replacement in [(4, 1), (3, 2)] {
        let lost = ledger.reserve(Some(OWNER), &q).unwrap();
        let dev = ledger.reserve(Some(OWNER), &workspace()).unwrap();
        ledger.retire(|scope| scope != replacement);
        assert!(!ledger.current(lost));
        assert!(!ledger.current(dev));
        let fresh = ledger.reserve(Some(replacement), &q).unwrap();
        ledger.retire(|scope| scope == OWNER);
        assert!(!ledger.accept(lost, &reply));
        assert!(ledger.accept(fresh, &reply));
    }
}

#[test]
fn saturated_pool_denies_analytics_and_retires_only_the_replaced_query() {
    let _guard = diff::TEST_PERMITS.lock().unwrap();
    let mut ledger = Ledger::default();
    let dev = ledger.reserve(Some(OWNER), &workspace()).unwrap();
    let old = ledger.reserve(Some(OWNER), &usage(100, 150)).unwrap();
    let permits: Vec<_> = (0..diff::MAX_IN_FLIGHT)
        .map(|_| diff::try_acquire().unwrap())
        .collect();
    assert!(ledger.admit(Some(OWNER), &usage(50, 100)).is_none());
    assert!(!ledger.current(old));
    assert!(ledger.current(dev));
    drop(permits);
    assert!(ledger.admit(Some(OWNER), &usage(50, 100)).is_some());
}

#[test]
fn coverage_clamps_before_rounding_and_distinguishes_no_denominator() {
    for (eligible, observed, expected) in [
        (0, 2, (0, 0.0, "unavailable")),
        (1, -1, (0, 0.0, "partial")),
        (3, 1, (1, 33.33, "partial")),
        (3, 2, (2, 66.67, "partial")),
        (32, 1, (1, 3.13, "partial")),
        (4, 4, (4, 100.0, "complete")),
        (4, 5, (4, 100.0, "complete")),
    ] {
        assert_eq!(analytics_projection::coverage(eligible, observed), expected);
    }
}

#[test]
fn delta_is_signed_and_null_propagates_independently_on_both_sides() {
    for (current, previous, expected) in [
        (None, None, None),
        (None, Some(0.0), None),
        (Some(0.0), None, None),
        (Some(0.0), Some(0.0), Some(0.0)),
        (Some(2.25), Some(0.0), Some(2.25)),
        (Some(0.0), Some(2.25), Some(-2.25)),
    ] {
        assert_eq!(analytics_projection::delta(current, previous), expected);
    }
}

#[test]
fn anchor_checks_both_half_open_intervals_and_exact_workspace_counts() {
    let epoch = 1_771_070_400_000_u64;
    let history = 90 * super::DAY_MS;
    let mut ledger = Ledger::default();
    for (arg, total, prior) in [
        (usage(epoch, epoch + history), 4, 1),
        (usage(epoch + 1, epoch + 2), 0, 4),
        (usage(epoch - history, epoch + 1), 5, 0),
        (usage(epoch - history, epoch), 1, 0),
    ] {
        let ticket = ledger.reserve(Some(OWNER), &arg).unwrap();
        let mut response =
            json!({"metrics":[{"value":total}],"periodComparisons":[{"previous":prior}]});
        assert!(ticket.matches_epoch(epoch, &response));
        response["periodComparisons"][0]["previous"] = json!(prior + 1);
        assert!(!ticket.matches_epoch(epoch, &response));
    }
    let mut dev = workspace();
    dev["startAt"] = json!(epoch);
    dev["endAt"] = json!(epoch + 1);
    let ticket = ledger.reserve(Some(OWNER), &dev).unwrap();
    assert!(ticket.matches_epoch(epoch, &json!({"metrics":[{"value":2}]})));
    assert!(!ticket.matches_epoch(epoch, &json!({"metrics":[{"value":4}]})));
}
