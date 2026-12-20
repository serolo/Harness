// Verification only. Neither runtime imports the port or its fixtures.
use icu_normalizer::{ComposingNormalizer, DecomposingNormalizer};
use serde_json::{json, Value};
use std::collections::HashSet;

fn directory(name: &str, existing: &[&str]) -> String {
    let compose = ComposingNormalizer::new_nfkc();
    let occupied: HashSet<_> = existing
        .iter()
        .map(|s| compose.normalize(s).to_lowercase())
        .collect();
    let mut base = String::with_capacity(63);
    for ch in DecomposingNormalizer::new_nfkd().normalize_iter(name.chars()) {
        if ('\u{0300}'..='\u{036f}').contains(&ch) {
            continue;
        }
        if ch.is_ascii_alphanumeric() {
            base.push(ch.to_ascii_lowercase());
        } else if !base.is_empty() && !base.ends_with('-') {
            base.push('-');
        }
        if base.len() == 63 {
            break;
        }
    }
    let trimmed = base.trim_end_matches('-');
    let slug = if trimmed.is_empty() {
        "project"
    } else {
        trimmed
    };
    if !occupied.contains(slug) {
        return slug.to_owned();
    }
    // Each failed candidate consumes a distinct entry, including the base.
    for number in 2..=occupied.len() + 1 {
        let suffix = format!("-{number}");
        let stem = slug[..slug.len().min(63 - suffix.len())].trim_end_matches('-');
        let candidate = format!("{stem}{suffix}");
        if !occupied.contains(&candidate) {
            return candidate;
        }
    }
    unreachable!("one more candidate than occupied names")
}

fn uuid7(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            14 => b == b'7',
            19 => b"89ab".contains(&b),
            _ => b.is_ascii_hexdigit() && !b.is_ascii_uppercase(),
        })
}

struct Row<'a> {
    id: &'a str,
    time: i64,
    seed: bool,
    eligible: bool,
    archived: bool,
}
impl<'a> Row<'a> {
    fn parse(row: &'a Value) -> Option<Self> {
        let id = row["id"].as_str()?;
        // JS Number.isSafeInteger also accepts the decimal and exponent
        // spellings of an integer. Check the decoded number before casting.
        let timestamp = row["createdAt"].as_f64()?;
        if row.as_object()?.len() != 7
            || timestamp.fract() != 0.0
            || timestamp.abs() > 9_007_199_254_740_991.0
        {
            return None;
        }
        let time = timestamp as i64;
        let expected_path = row["repoPath"].as_str()? == "fixture";
        let expected_name = row["name"].as_str()? == "Onboarding Repository";
        let no_origin = row["originUrl"].as_str()?.is_empty();
        let local = row["defaultBranch"].as_str()? == "main";
        Some(Self {
            id,
            time,
            seed: id == "dev-project" && !expected_path && !expected_name,
            eligible: uuid7(id) && expected_path && expected_name && no_origin && local && time > 0,
            archived: row["archived"].as_bool()?,
        })
    }
    fn project(&self) -> Value {
        json!({"id":self.id, "createdAt":self.time, "name":"Onboarding Repository",
            "originUrl":"", "defaultBranch":"main","repoPath":"synthetic://dev-shell/project-registration"})
    }
}

fn strings(values: &Value) -> Option<Vec<&str>> {
    let entries = values.as_array()?;
    if entries.len() > 64 {
        return None;
    }
    entries.iter().map(Value::as_str).collect()
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 4096 {
        return None;
    }
    let input: Value = serde_json::from_str(encoded).ok()?;
    let rows = input["rows"].as_array()?;
    if input.as_object()?.len() != 5 || rows.len() > 16 {
        return None;
    }
    let name = input["name"].as_str()?;
    let target = input["target"].as_str()?;
    let taken = strings(&input["existing"])?;
    let statuses = strings(&input["statuses"])?;
    let mut active = rows.iter().map(Row::parse).collect::<Option<Vec<_>>>()?;
    active.retain(|row| !row.archived);
    active.sort_by_key(|row| std::cmp::Reverse((row.time, row.id)));
    let owned: Vec<_> = active.iter().filter(|row| !row.seed).collect();
    let (decision, registration) = match owned.as_slice() {
        [] => ("create", None),
        [row] if row.eligible => ("reuse", Some(*row)),
        _ => ("reject", None),
    };
    let eligible = registration.is_some_and(|row| row.id == target);
    let removable = eligible && statuses.iter().all(|s| *s == "archived");
    let projects: Vec<_> = registration.into_iter().map(Row::project).collect();
    let order: Vec<_> = active
        .iter()
        .filter(|_| decision != "reject")
        .map(|row| row.id)
        .collect();
    Some(json!({
        "decision":decision, "directory":directory(name,&taken), "eligible":eligible, "order":order,
        "projects":projects, "removable":removable
    }).to_string())
}
