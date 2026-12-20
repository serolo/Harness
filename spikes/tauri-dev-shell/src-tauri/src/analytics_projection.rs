//! Pure dashboard invariants shared with the offline replay adapter.

pub fn coverage(eligible: u64, observed: i64) -> (u64, f64, &'static str) {
    if eligible == 0 {
        return (0, 0.0, "unavailable");
    }
    let bounded = (observed.max(0) as u64).min(eligible);
    // Preserve the operation order of Math.round on nonnegative samples.
    let percentage = (bounded as f64 / eligible as f64 * 10_000.0).round() / 100.0;
    let status = if bounded == eligible {
        "complete"
    } else {
        "partial"
    };
    (bounded, percentage, status)
}

pub fn delta(current: Option<f64>, previous: Option<f64>) -> Option<f64> {
    Some(current? - previous?)
}
