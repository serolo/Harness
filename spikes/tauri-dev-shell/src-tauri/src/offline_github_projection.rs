//! Pure wire projection shared with the offline differential replay.
//! Only the pinned sample inputs below the native boundary are used at runtime.
use serde_json::{json, Value};

pub(crate) fn project(prs: bool, rows: &Value) -> Option<Value> {
    let rows = rows.as_array()?;
    if rows.len() > 100 {
        return None;
    }
    let mut result = Vec::with_capacity(rows.len());
    for row in rows {
        // GitHub includes pull requests in the issues collection. Presence
        // of the key, even with a null value, excludes the row.
        if !prs && row.get("pull_request").is_some() {
            continue;
        }
        let number = row["number"].as_u64()?;
        if !(1..=i32::MAX as u64).contains(&number) {
            return None;
        }
        let mut item = json!({
            "number": number,
            "title": row["title"].as_str()?,
            "url": row["html_url"].as_str()?,
        });
        if prs {
            let author = &row["user"]["login"];
            if !author.is_null() {
                item["author"] = json!(author.as_str()?);
            }
        } else if let Some(state) = row.get("state") {
            item["state"] = json!(state.as_str()?);
        }
        if let Some(updated) = row.get("updated_at") {
            item["updatedAt"] = json!(updated.as_str()?);
        }
        result.push(item);
    }
    Some(Value::Array(result))
}
