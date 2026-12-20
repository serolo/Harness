//! Test-only port of the renderer filters over the broker's real DTO projection.
use serde_json::{json, Value};

#[path = "../../src-tauri/src/offline_github_projection.rs"]
mod projection;

fn exact_number(text: &str) -> Option<u64> {
    let digits = text.strip_prefix('#').unwrap_or(text);
    if !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    digits
        .parse()
        .ok()
        .filter(|n| (1..=9_007_199_254_740_991).contains(n))
}

fn matches(row: &Value, prs: bool, query: &str) -> bool {
    let title = row["title"].as_str().unwrap_or_default();
    let number = &row["number"];
    let author = row["author"].as_str().unwrap_or_default();
    let label = if prs {
        format!("{title} {number} {author}")
    } else {
        format!("{title} {number}")
    };
    label.to_lowercase().contains(query)
}

// Node parses every JSON number as a double. Canonicalize integral wire
// values (including 12.0 and 12e0) before passing rows to the same kernel
// used with the broker's integer fixtures. Never round a fractional input.
fn normalize_row(row: &mut Value, prs: bool) -> Option<()> {
    let number = row["number"].as_f64()?;
    if number.fract() != 0.0 || !(1.0..=i32::MAX as f64).contains(&number) {
        return None;
    }
    row["number"] = json!(number as i32);
    let valid = row["title"].is_string()
        && row["html_url"].is_string()
        && row.get("updated_at").is_none_or(Value::is_string)
        && if prs {
            let user = &row["user"];
            user.is_null()
                || user.is_object() && (user["login"].is_null() || user["login"].is_string())
        } else {
            row.get("state").is_none_or(Value::is_string)
        };
    valid.then_some(())
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 4096 {
        return None;
    }
    let mut sample: Value = serde_json::from_str(encoded).ok()?;
    let prs = sample["prs"].as_bool()?;
    if sample.as_object()?.len() != 3 || sample["rows"].as_array()?.len() > 100 {
        return None;
    }
    for row in sample["rows"].as_array_mut()? {
        normalize_row(row, prs)?;
    }
    // ECMAScript trim includes BOM and excludes NEXT LINE.
    let query = sample["filter"]
        .as_str()?
        .trim_matches(|ch: char| ch == '\u{feff}' || (ch.is_whitespace() && ch != '\u{85}'))
        .to_lowercase();
    let projected = projection::project(prs, &sample["rows"])?;
    let list = projected.as_array()?;
    let exact = if prs { exact_number(&query) } else { None };
    let selected: Vec<_> = if let Some(number) = exact {
        list.iter()
            .find(|row| row["number"] == number)
            .into_iter()
            .collect()
    } else {
        list.iter()
            .filter(|row| matches(row, prs, &query))
            .collect()
    };
    Some(json!([projected, selected]).to_string())
}
