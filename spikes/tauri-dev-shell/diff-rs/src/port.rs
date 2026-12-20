// Pure comparison over observations supplied by Node. No repository access.
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

fn strings(value: &Value) -> Option<Vec<&str>> {
    value.as_array()?.iter().map(Value::as_str).collect()
}

fn target<'a>(branches: &[&'a str], upstream: Option<&'a str>, base: &'a str) -> &'a str {
    if let Some(tracking) = upstream.filter(|s| branches.contains(s)) {
        return tracking;
    }
    if base.starts_with("origin/") && branches.contains(&base) {
        return base;
    }
    let remote = format!("origin/{base}");
    branches
        .iter()
        .copied()
        .find(|&s| s == remote)
        .or_else(|| branches.iter().copied().find(|&s| s == base))
        .or_else(|| branches.first().copied())
        .unwrap_or(base)
}

fn range<'a>(scope: &'a Value, merge: &'a str) -> Option<(String, &'a str)> {
    Some(match scope.get("kind")?.as_str()? {
        "commit" => {
            let sha = scope.get("sha")?.as_str()?;
            (format!("{sha}^"), sha)
        }
        "all" => (merge.to_owned(), "HEAD"),
        "uncommitted" => ("HEAD".to_owned(), "HEAD"),
        _ => return None,
    })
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

pub(super) fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 524288 {
        return None;
    }
    let x: Value = serde_json::from_str(encoded).ok()?;
    let branches = strings(&x["branches"])?;
    let upstream = match x.get("upstream")? {
        Value::Null => None,
        other => Some(other.as_str()?),
    };
    let branch = target(&branches, upstream, x["base"].as_str()?);
    let (base, head) = range(&x["scope"], x["merge"].as_str()?)?;
    let rows = files(x["names"].as_str()?, x["stats"].as_str()?)?;
    let paths: HashSet<&str> = strings(&x["pending"])?.into_iter().collect();
    let pending: Vec<_> = rows
        .iter()
        .filter(|row| row[0].as_str().is_some_and(|path| paths.contains(path)))
        .collect();
    let patch = hunks(x["patch"].as_str()?)?;
    let text = x["text"].as_str()?;
    let lines: Vec<_> = text
        .split_terminator('\n')
        .map(|line| format!("+{line}"))
        .collect();
    let count = if text.contains('\0') { 0 } else { lines.len() };
    let added = json!([[0, 0, usize::from(!lines.is_empty()), lines.len(), lines]]);
    Some(json!([branch, base, head, rows, pending, patch, count, added]).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn split_hunks_keep_zero_and_an_absent_final_newline() {
        assert_eq!(
            hunks("@@ -0,0 +1 @@\n+x\n\\ No newline at end of file"),
            Some(vec![json!([
                0,
                0,
                1,
                1,
                ["+x", "\\ No newline at end of file"]
            ])])
        );
        assert_eq!(hunks("@@ -a +1 @@"), None);
    }

    #[test]
    fn rename_requires_matching_paths_and_unambiguous_stats() {
        let names = "R077\0from\0to\0";
        assert_eq!(
            files(names, "4\t1\t\0from\0to\0"),
            Some(vec![json!(["to", "from", "renamed", 4, 1])])
        );
        for invalid in ["", "4\t1\t\0to\0from\0", "4\t1\t\0from\0to", "4\t1\tto\0"] {
            assert_eq!(files(names, invalid), None);
        }
    }
}
