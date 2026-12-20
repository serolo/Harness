// Pure comparison over observations supplied by Node. No repository access.
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

fn strings(value: &Value) -> Option<Vec<&str>> {
    value.as_array()?.iter().map(Value::as_str).collect()
}

fn number(value: &str) -> Option<u64> {
    if !value.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    value.parse().ok().filter(|&n| n <= MAX_SAFE_INTEGER)
}

// NUL termination permits spaces in names. Rename stats carry an empty
// path in the numeric record, followed by both names in separate fields.
fn files(names: &str, stats: &str) -> Option<Vec<Value>> {
    if [names, stats]
        .iter()
        .any(|s| !s.is_empty() && !s.ends_with('\0'))
    {
        return None;
    }
    let mut by_path = HashMap::new();
    let mut records = stats.split_terminator('\0');
    while let Some(record) = records.next() {
        let mut parts = record.split('\t');
        let (a, d, path) = (parts.next()?, parts.next()?, parts.next()?);
        if parts.next().is_some() {
            return None;
        }
        let counts = if (a, d) == ("-", "-") {
            (0, 0)
        } else {
            (number(a)?, number(d)?)
        };
        let (source, dest) = if path.is_empty() {
            (Some(records.next()?), records.next()?)
        } else {
            (None, path)
        };
        if source == Some("") || dest.is_empty() || by_path.insert(dest, (source, counts)).is_some()
        {
            return None;
        }
    }
    let mut items = names.split_terminator('\0');
    let mut output = vec![];
    while let Some(code) = items.next() {
        let (change, old) = match code {
            "A" => ("added", None),
            "D" => ("deleted", None),
            "M" | "T" => ("modified", None),
            _ if code.starts_with(['R', 'C']) => {
                let score = &code[1..];
                if !score.is_empty() && (score.len() > 3 || number(score)? > 100) {
                    return None;
                }
                let change = if code.starts_with('R') {
                    "renamed"
                } else {
                    "added"
                };
                (change, Some(items.next()?))
            }
            _ => return None,
        };
        let path = items.next()?;
        let (source, (a, d)) = by_path.remove(path)?;
        if source != old {
            return None;
        }
        output.push(json!([path, old, change, a, d]));
    }
    by_path.is_empty().then_some(output)
}

fn span(s: &str) -> Option<(u64, u64)> {
    match s.split_once(',') {
        Some((start, len)) => Some((number(start)?, number(len)?)),
        None => Some((number(s)?, 1)),
    }
}

fn hunks(patch: &str) -> Option<Vec<Value>> {
    let mut result = Vec::new();
    let mut active = false;
    // Keep CR and the final empty record. JS splits on LF alone.
    for line in patch.split('\n') {
        if line.starts_with("@@ ") {
            let (ranges, _) = line.strip_prefix("@@ -")?.split_once(" @@")?;
            let (old, new) = ranges.split_once(" +")?;
            let (o, ol) = span(old)?;
            let (n, nl) = span(new)?;
            result.push(json!([o, ol, n, nl, []]));
            active = true;
        } else if ["diff --git", "index ", "--- ", "+++ "]
            .iter()
            .any(|prefix| line.starts_with(prefix))
        {
            active = false;
        } else if active {
            result.last_mut()?[4].as_array_mut()?.push(json!(line));
        }
    }
    Some(result)
}

// Only the status header contributes to the workbench state. File membership
// comes from the two separate diffs rather than the porcelain XY column.
fn status(line: &str) -> Option<(Option<&str>, u64, u64)> {
    let body = line.strip_prefix("## ")?;
    let (name, counts) = match body.split_once(" [") {
        Some((n, c)) => (n, c.strip_suffix(']')?),
        None => (body, ""),
    };
    if name.is_empty() || name.contains(['[', '\r', '\n']) {
        return None;
    }
    let (ahead, behind) = if let Some(a) = counts.strip_prefix("ahead ") {
        match a.split_once(", behind ") {
            Some((a, b)) => (number(a)?, number(b)?),
            None => (number(a)?, 0),
        }
    } else if let Some(b) = counts.strip_prefix("behind ") {
        (0, number(b)?)
    } else if counts.is_empty() || counts == "gone" {
        (0, 0)
    } else {
        return None;
    };
    let branch = if name.starts_with("HEAD (no branch)") {
        None
    } else {
        let branch = name
            .strip_prefix("No commits yet on ")
            .unwrap_or(name)
            .split("...")
            .next()?;
        if branch.is_empty() {
            return None;
        }
        Some(branch)
    };
    Some((branch, ahead, behind))
}

// JSON.parse gives 2 and 2.0 the same JS number. Preserve safe integer
// semantics even when the CLI encodes whole counts with a decimal point.
fn count(value: &Value) -> Option<u64> {
    let n = value.as_f64()?;
    ((0.0..=MAX_SAFE_INTEGER as f64).contains(&n) && n.fract() == 0.0).then_some(n as u64)
}

fn metadata(x: &Value) -> Option<Vec<Value>> {
    let (branch, ahead, behind) = status(x["header"].as_str()?)?;
    let upstream = match x.get("upstream")? {
        Value::Null => None,
        value => Some(value.as_str()?),
    };
    let branches = strings(&x["branches"])?;
    let base = x["base"].as_str()?;
    let counts = x["counts"].as_object()?;
    for pair in counts.values() {
        count(&pair["ahead"])?;
        count(&pair["behind"])?;
    }
    let origin = |name: &str| {
        let candidate = format!("origin/{}", name.strip_prefix("origin/").unwrap_or(name));
        branches.iter().copied().find(|s| *s == candidate)
    };
    let published = branch.and_then(origin);
    let remote_base = origin(base);
    let publish_compare = published
        .or(remote_base)
        .or_else(|| branches.contains(&base).then_some(base));
    let pub_counts = publish_compare.and_then(|r| counts.get(r));
    let base_counts = remote_base.and_then(|r| counts.get(r));
    Some(vec![
        json!(branch),
        json!(upstream),
        json!(ahead),
        json!(behind),
        json!(published.filter(|_| pub_counts.is_some())),
        json!(pub_counts.and_then(|v| count(&v["ahead"])).unwrap_or(0)),
        json!(
            pub_counts
                .filter(|_| published.is_some())
                .and_then(|v| count(&v["behind"]))
                .unwrap_or(0)
        ),
        json!(remote_base.filter(|_| base_counts.is_some())),
        json!(base_counts.and_then(|v| count(&v["behind"])).unwrap_or(0)),
    ])
}

fn append_untracked(rows: &mut Vec<Value>, others: &str) -> Option<()> {
    if !others.is_empty() && !others.ends_with('\0') {
        return None;
    }
    let mut seen: HashSet<String> = rows
        .iter()
        .map(|row| row[0].as_str().map(str::to_owned))
        .collect::<Option<_>>()?;
    for path in others.split_terminator('\0') {
        if path.is_empty() {
            return None;
        }
        if seen.insert(path.to_owned()) {
            rows.push(json!([path, null, "added", 0, 0]));
        }
    }
    Some(())
}

pub(super) fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 524288 {
        return None;
    }
    let x: Value = serde_json::from_str(encoded).ok()?;
    let mut result = metadata(&x)?;
    let staged = files(x["stagedNames"].as_str()?, x["stagedStats"].as_str()?)?;
    let mut unstaged = files(x["unstagedNames"].as_str()?, x["unstagedStats"].as_str()?)?;
    append_untracked(&mut unstaged, x["others"].as_str()?)?;
    let area = x["area"].as_str()?;
    let cached = area == "staged";
    let (old, new) = match area {
        "staged" => ("HEAD", "index"),
        "unstaged" => ("index", "worktree"),
        _ => return None,
    };
    let path = x["path"].as_str()?;
    let rows = if cached { &staged } else { &unstaged };
    let file = rows.iter().find(|row| row[0] == path)?;
    let old_path = file[1].as_str().unwrap_or(path);
    let patch = x["patch"].as_str()?;
    let old_content = x["oldContent"].as_str()?;
    let new_content = x["newContent"].as_str()?;
    let detail = if file[2] == "added" && old_content.is_empty() && patch.is_empty() {
        let lines: Vec<_> = new_content
            .split_terminator('\n')
            .map(|line| format!("+{line}"))
            .collect();
        json!([[0, 0, usize::from(!lines.is_empty()), lines.len(), lines]])
    } else {
        Value::Array(hunks(patch)?)
    };
    let sources = json!([old, new, old_path, path, cached]);
    result.extend([
        Value::Array(unstaged),
        Value::Array(staged),
        sources,
        detail,
    ]);
    Some(Value::Array(result).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn branch_and_counts_are_extracted_independently() {
        assert_eq!(
            status("## topic...other [ahead 4, behind 2]"),
            Some((Some("topic"), 4, 2))
        );
        assert_eq!(status("## HEAD (no branch)"), Some((None, 0, 0)));
        assert_eq!(status("## topic [ahead x]"), None);
    }

    #[test]
    fn untracked_records_keep_zero_counts_and_order() {
        let mut rows = files("M\0one\0", "5\t8\tone\0").unwrap();
        append_untracked(&mut rows, "two\0one\0").unwrap();
        assert_eq!(
            rows,
            vec![
                json!(["one", null, "modified", 5, 8]),
                json!(["two", null, "added", 0, 0])
            ]
        );
        assert!(append_untracked(&mut rows, "truncated").is_none());
    }
    #[test]
    fn counts_match_javascript_safe_integer_semantics() {
        assert_eq!(count(&json!(2.0)), Some(2));
        assert_eq!(count(&json!(-0.0)), Some(0));
        for value in [json!(1.5), json!(-1), json!(1u64 << 53), json!("2")] {
            assert_eq!(count(&value), None);
        }
    }
    #[test]
    fn a_local_base_cannot_be_a_publish_target() {
        let state=metadata(&json!({"header":"## topic","branches":["main"],"upstream":null,"base":"main","counts":{"main":{"ahead":7,"behind":3}}})).unwrap();
        assert_eq!(
            json!(state),
            json!(["topic", null, 0, 0, null, 7, 0, null, 0])
        );
    }
}
