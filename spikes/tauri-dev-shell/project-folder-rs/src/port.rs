// Independent verification port. The locked compiler builds this only in
// scratch. The adapter supplies the ordered city list and Unicode categories.
use serde_json::{json, Value};
use std::collections::HashSet;

include!("tables.rs");

fn next_city(taken: &HashSet<&str>) -> String {
    for suffix in 1.. {
        for city in CITIES {
            let name = if suffix == 1 {
                city.to_string()
            } else {
                format!("{city}-{suffix}")
            };
            if !taken.contains(name.as_str()) {
                return name;
            }
        }
    }
    unreachable!("at most 128 taken names")
}

fn attached(branch: &str) -> bool {
    if branch.is_empty() || branch.len() > 128 || branch == "HEAD" || branch.contains("..") {
        return false;
    }
    let bytes = branch.as_bytes();
    bytes[0].is_ascii_alphanumeric()
        && !branch.ends_with('.')
        && branch
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-/".contains(&b))
        && branch
            .split('/')
            .all(|s| !s.is_empty() && !s.starts_with('.') && !s.ends_with(".lock"))
}

fn project(sample: &Value, names: &HashSet<&str>) -> Value {
    let conflict = json!({"ok":false,"code":"conflict"});
    if sample["occupied"] == true {
        return conflict;
    }
    let name = match sample["name"].as_str() {
        Some(n) => n
            .trim_matches(|ch: char| ch == '\u{feff}' || (ch.is_whitespace() && ch != '\u{85}'))
            .to_owned(),
        None if sample["action"] != "create" => String::new(),
        None if names.contains("current") => next_city(names),
        None => "current".to_owned(),
    };
    if name.len() > 128 || name.chars().any(forbidden) || !name.chars().any(slug_candidate) {
        return json!({"ok":false,"code":"invalid_input"});
    }
    let branch = sample["branch"].as_str().unwrap_or_default();
    if names.contains(name.as_str()) || !attached(branch) {
        return conflict;
    }
    json!({"ok":true,"name":name,"branch":branch,"location":"project","willDeleteWorktree":false})
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 4096 {
        return None;
    }
    let sample: Value = serde_json::from_str(encoded).ok()?;
    let name = sample.get("name");
    let action = sample["action"].as_str()?;
    let branch = sample.get("branch")?;
    let live = sample["liveNames"].as_array()?;
    let delete = sample["deleteOnArchive"].as_bool()?;
    if sample.as_object()?.len() != 6 + usize::from(name.is_some())
        || name.is_some_and(|n| !n.is_string())
        || !matches!(action, "create" | "archive" | "restore")
        || !(branch.is_null() || branch.is_string())
        || !sample["occupied"].is_boolean()
        || live.len() > 128
    {
        return None;
    }
    let names = live
        .iter()
        .map(Value::as_str)
        .collect::<Option<HashSet<_>>>()?;
    let result = match sample["location"].as_str()? {
        "project" => project(&sample, &names),
        "worktree" if action == "archive" => {
            json!({"location":"worktree","willDeleteWorktree":delete})
        }
        _ => return None,
    };
    Some(result.to_string())
}
