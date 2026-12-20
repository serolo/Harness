//! Production source is copied next to this module for the standalone gate.
use serde_json::{Value, json};

#[path = "../../src-tauri/src/analytics_projection.rs"]
mod projection;

const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

fn integer(value: &Value) -> Option<i64> {
    let n = value.as_f64()?;
    (n.abs() <= MAX_SAFE && n.fract() == 0.0).then_some(n as i64)
}

struct Metric<'a> {
    id: &'a str,
    value: Option<i64>,
    unit: &'a str,
}

fn metrics(rows: &Value) -> Option<Vec<Metric<'_>>> {
    let rows = rows.as_array()?;
    if rows.len() > 4 {
        return None;
    }
    let mut result = Vec::<Metric>::new();
    for row in rows {
        let [id, value, unit] = row.as_array()?.as_slice() else {
            return None;
        };
        let id = id.as_str()?;
        let unit = unit.as_str()?;
        if !matches!(
            (id, unit),
            ("turns.total", "count")
                | ("tokens.input" | "tokens.output", "tokens")
                | ("cost.estimated", "usd_micros")
        ) || result.iter().any(|item| item.id == id)
        {
            return None;
        }
        let value = if value.is_null() {
            None
        } else {
            Some(integer(value).filter(|n| *n >= 0)?)
        };
        result.push(Metric { id, value, unit });
    }
    Some(result)
}

// JSON.stringify omits the decimal point for safe integers. Preserve any
// fraction, including an unexpected non-integral delta, as a difference.
fn number(value: f64) -> Option<Value> {
    if !value.is_finite() {
        return None;
    }
    Some(if value.abs() <= MAX_SAFE && value.fract() == 0.0 {
        json!(value as i64)
    } else {
        json!(value)
    })
}

pub(super) fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 4096 {
        return None;
    }
    let input: Value = serde_json::from_str(encoded).ok()?;
    let eligible = u64::try_from(integer(&input["eligible"])?).ok()?;
    let observed = integer(&input["observed"])?;
    let current = metrics(&input["current"])?;
    let previous = metrics(&input["previous"])?;
    if input.as_object()?.len() != 4 || current.is_empty() {
        return None;
    }
    let (bounded, percentage, status) = projection::coverage(eligible, observed);
    let percentage = number(percentage)?;
    let mut comparisons = Vec::new();
    for row in current {
        let prior = previous
            .iter()
            .find(|item| item.id == row.id)
            .and_then(|item| item.value);
        let delta = projection::delta(row.value.map(|v| v as f64), prior.map(|v| v as f64));
        let delta = match delta {
            Some(n) => number(n)?,
            None => Value::Null,
        };
        comparisons.push(json!([row.id, row.value, prior, delta, row.unit]));
    }
    Some(json!([[eligible, bounded, percentage, status], comparisons]).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_prior_stays_null_even_with_a_different_token_measure() {
        let mut sample = json!({
            "eligible": 32,
            "observed": 1,
            "current": [["tokens.input",0,"tokens"]],
            "previous": [["tokens.output",9,"tokens"]]
        });
        assert_eq!(
            replay(&sample.to_string()).unwrap(),
            r#"[[32,1,3.13,"partial"],[["tokens.input",0,null,null,"tokens"]]]"#
        );
        sample["previous"][0][2] = json!("count");
        assert!(replay(&sample.to_string()).is_none());
    }
}
