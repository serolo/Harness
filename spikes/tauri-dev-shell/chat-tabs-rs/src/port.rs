#![forbid(unsafe_code)]
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Sample {
    ids: Vec<String>,
    active_id: Option<String>,
    remembered: Option<String>,
    created_id: String,
    closed_id: String,
    draft: Vec<f64>,
}

fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

// JS trim handles U+FEFF and excludes U+0085. No decoding of internal
// surrogate pairs is needed because all whitespace is a single code unit.
fn blank(unit: &u16) -> bool {
    matches!(*unit,0x09..=0x0d|0x20|0xa0|0x1680|0x2000..=0x200a|0x2028|0x2029|0x202f|0x205f|0x3000|0xfeff)
}

fn label(draft: &[f64]) -> Option<Vec<u16>> {
    if draft.len() > 256
        || draft
            .iter()
            .any(|unit| unit.fract() != 0.0 || !(0.0..=65535.0).contains(unit))
    {
        return None;
    }
    let units: Vec<u16> = draft.iter().map(|&n| n as u16).collect();
    let Some(start) = units.iter().position(|unit| !blank(unit)) else {
        return Some("Untitled".encode_utf16().collect());
    };
    let end = units.iter().rposition(|unit| !blank(unit))?;
    Some(units[start..=end].to_vec())
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 8192 {
        return None;
    }
    // Required nullable fields must be present, including explicit nulls.
    let raw: Value = serde_json::from_str(encoded).ok()?;
    if raw.as_object()?.len() != 6 {
        return None;
    }
    let sample: Sample = serde_json::from_value(raw).ok()?;
    let ids = &sample.ids;
    if ids.len() > 8
        || !ids
            .iter()
            .chain(&sample.active_id)
            .chain(&sample.remembered)
            .chain([&sample.created_id, &sample.closed_id])
            .all(|id| valid_id(id))
    {
        return None;
    }
    let restored = sample
        .remembered
        .as_ref()
        .filter(|id| ids.contains(id))
        .or_else(|| ids.first());
    let mut created = ids.clone();
    created.push(sample.created_id.clone());
    let closed = ids
        .iter()
        .filter(|id| **id != sample.closed_id)
        .collect::<Vec<_>>();
    let mut active = sample.active_id.as_ref();
    if active == Some(&sample.closed_id)
        && let Some(index) = ids.iter().position(|id| *id == sample.closed_id)
    {
        active = closed.get(index).or_else(|| closed.last()).copied();
    }
    serde_json::to_string(&json!({
        "closed":{"activeId":active,"ids":closed},
        "created":{"activeId":sample.created_id,"ids":created},
        "label":label(&sample.draft)?,
        "restored":restored
    }))
    .ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_malformed_payloads_and_missing_nullable_fields() {
        let mut sample =
            json!({"ids":[],"activeId":null,"createdId":"a","closedId":"b","draft":[]});
        assert!(replay(&sample.to_string()).is_none());
        sample["remembered"] = Value::Null;
        assert!(replay(&sample.to_string()).is_some());
        for bad in [
            json!([-1]),
            json!([1.1]),
            json!([65536]),
            json!(vec![1; 257]),
        ] {
            sample["draft"] = bad;
            assert!(replay(&sample.to_string()).is_none());
        }
    }
    #[test]
    fn prefers_successor_then_predecessor() {
        let mut sample = json!({"ids":["b","d","a"],"remembered":"z","activeId":"d","createdId":"x","closedId":"d","draft":[0.0]});
        let inspect = |s: &Value| -> Value {
            serde_json::from_str(&replay(&s.to_string()).unwrap()).unwrap()
        };
        let result = inspect(&sample);
        assert_eq!(result["closed"]["activeId"], "a");
        assert_eq!(result["restored"], "b");
        sample["ids"] = json!(["b", "d"]);
        assert_eq!(inspect(&sample)["closed"]["activeId"], "b");
        sample["ids"] = json!(["d"]);
        assert!(inspect(&sample)["closed"]["activeId"].is_null());
    }
    #[test]
    fn js_whitespace_and_unpaired_surrogate() {
        assert_eq!(
            label(&[65279.0, 133.0, 55357.0, 160.0]).unwrap(),
            vec![133, 55357]
        );
        assert_eq!(
            label(&[32.0]).unwrap(),
            "Untitled".encode_utf16().collect::<Vec<_>>()
        );
    }
}
