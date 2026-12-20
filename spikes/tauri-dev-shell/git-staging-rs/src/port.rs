// Verification-only. Replay the decision against bounded Git observations.
// This module cannot spawn a process, inspect a checkout or receive a pin.
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};

type Index = BTreeMap<String, Value>;
const LIMIT: usize = 64;
const AREAS: [&str; 2] = ["unstaged", "staged"];

// Share the pinned Tauri 32 raw diff parser, keeping it outside the runtime.
// The rest of its standalone verification adapter is deliberately unused.
#[allow(dead_code, reason = "only the raw diff helpers are needed here")]
mod workbench {
    pub(super) fn rows(raw: &Value) -> Option<[Vec<Value>; 2]> {
        let parts = strings(raw)?;
        let [un, us, sn, ss, others] = parts.as_slice() else {
            return None;
        };
        let mut unstaged = files(un, us)?;
        append_untracked(&mut unstaged, others)?;
        let staged = files(sn, ss)?;
        (unstaged.len() + staged.len() <= super::LIMIT).then_some([unstaged, staged])
    }
    include!("../../git-workbench-rs/src/port.rs");
}

fn valid(path: &str) -> bool {
    path.len() <= 512
        && !path.starts_with('-')
        && !path.contains(['\\', ':', '*', '?', '[', ']'])
        && !path.chars().any(char::is_control)
        && path.split('/').all(|p| {
            !matches!(p, "" | "." | "..")
                && !p.trim_end_matches(['.', ' ']).eq_ignore_ascii_case(".git")
        })
}

fn entries(raw: &Value) -> Option<Index> {
    let mut map = Index::new();
    let entries = raw.as_array()?;
    if entries.len() > LIMIT {
        return None;
    }
    for entry in entries {
        let path = entry[0].as_str()?;
        let id = entry[2].as_str()?;
        if entry.as_array()?.len() != 3
            || !valid(path)
            || !matches!(entry[1].as_str()?, "100644" | "100755")
            || id.len() != 40
            || !id
                .bytes()
                .all(|c| c.is_ascii_digit() || matches!(c, b'a'..=b'f'))
            || map.insert(path.to_owned(), entry.clone()).is_some()
        {
            return None;
        }
    }
    Some(map)
}

fn complete(rows: &[Value], before: &Index, after: &Index) -> Option<()> {
    let mut missing: HashSet<_> = before
        .keys()
        .chain(after.keys())
        .filter(|p| before.get(*p) != after.get(*p))
        .map(String::as_str)
        .collect();
    for row in rows {
        let path = row[0].as_str()?;
        let change = row[2].as_str()?;
        if !missing.remove(path)
            || (change == "renamed" && !missing.remove(row[1].as_str()?))
            || (change == "deleted") == after.contains_key(path)
            || matches!(change, "added" | "renamed") == before.contains_key(path)
        {
            return None;
        }
    }
    missing.is_empty().then_some(())
}

fn transition(
    x: &Value,
    rows: &[Vec<Value>; 2],
    head: &Index,
    current: &Index,
    worktree: &Index,
) -> Option<(Value, Index)> {
    let (area, source) = match x["operation"].as_str()? {
        "git:stage" => (0, worktree),
        "git:unstage" => (1, head),
        _ => return None,
    };
    let arg = x["arg"].as_object()?;
    if arg.get("workspaceId")? != "dev-workspace" {
        return None;
    }
    let Some(paths) = arg.get("paths") else {
        return (arg.len() == 1).then(|| (Value::Null, source.clone()));
    };
    let paths = paths.as_array()?;
    if arg.len() != 2 || paths.is_empty() || paths.len() > LIMIT {
        return None;
    }
    let mut seen = HashSet::new();
    let mut names = Vec::new();
    let mut next = current.clone();
    for value in paths {
        let name = value.as_str()?;
        if !valid(name) {
            return None;
        }
        let row = rows[area].iter().find(|row| row[0] == name)?;
        if !seen.insert(name) {
            continue;
        }
        names.push(name);
        // Select the destination alone, even if it is a staged rename.
        let destination = row[0].as_str()?;
        if let Some(entry) = source.get(destination) {
            next.insert(destination.to_owned(), entry.clone());
        } else {
            next.remove(destination);
        }
    }
    Some((json!(names), next))
}

fn preview(
    x: &Value,
    after: &[Vec<Value>; 2],
    head: &Index,
    next: &Index,
    worktree: &Index,
) -> Option<Value> {
    let previous = AREAS.iter().position(|name| x["area"] == *name)?;
    let selected = after[previous]
        .iter()
        .find(|row| row[0] == x["path"])
        .map(|row| (previous, row))
        .or_else(|| {
            after
                .iter()
                .enumerate()
                .find_map(|(area, rows)| Some((area, rows.first()?)))
        });
    let Some((area, row)) = selected else {
        return Some(Value::Null);
    };
    let (old, new) = if area == 0 {
        (next, worktree)
    } else {
        (head, next)
    };
    let path = row[0].as_str()?;
    let old_path = row[1].as_str().unwrap_or(path);
    let blobs = x["blobs"].as_array()?;
    // The TypeScript adapter validates every pair before looking up either side.
    if !blobs.iter().all(Value::is_array) {
        return None;
    }
    let content = |map: &Index, path: &str| {
        let Some(entry) = map.get(path) else {
            return Some("");
        };
        let text = blobs.iter().rev().find(|pair| pair[0] == entry[2])?[1].as_str()?;
        (text.len() <= 65536 && !text.contains('\0')).then_some(text)
    };
    Some(json!([
        AREAS[area],
        path,
        content(old, old_path)?,
        content(new, path)?
    ]))
}

pub(super) fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 524288 {
        return None;
    }
    let x: Value = serde_json::from_str(encoded).ok()?;
    let head = entries(&x["head"])?;
    let current = entries(&x["current"])?;
    let worktree = entries(&x["worktree"])?;
    let before = workbench::rows(&x["before"])?;
    let after = workbench::rows(&x["after"])?;
    let previous = AREAS.iter().position(|name| x["area"] == *name)?;
    if !before[previous].iter().any(|row| row[0] == x["path"]) {
        return None;
    }
    complete(&before[0], &current, &worktree)?;
    complete(&before[1], &head, &current)?;
    let (code, paths, next, events) = match transition(&x, &before, &head, &current, &worktree) {
        Some((paths, next)) => (
            Value::Null,
            paths,
            next,
            json!([["diff:changed",{"workspaceId":"dev-workspace"}]]),
        ),
        None => (json!("invalid_input"), Value::Null, current, json!([])),
    };
    complete(&after[0], &next, &worktree)?;
    complete(&after[1], &head, &next)?;
    let selection = preview(&x, &after, &head, &next, &worktree)?;
    let index: Vec<_> = next.into_values().collect();
    Some(json!([code, paths, index, before, after, selection, events]).to_string())
}

#[cfg(test)]
mod staging_preview_blob_tests {
    use super::*;

    #[test]
    fn rejects_non_array_before_both_requested_blobs() {
        let path = "partial.txt";
        let old = "1".repeat(40);
        let new = "3".repeat(40);
        let head = entries(&json!([[path, "100644", old]])).unwrap();
        let next = entries(&json!([[path, "100644", new]])).unwrap();
        let after = [vec![], vec![json!([path, null, "modified", 1, 1])]];
        let mut input = json!({
            "area": "staged",
            "path": path,
            "blobs": [[old, "HEAD\n"], [new, "final"]]
        });
        assert_eq!(
            preview(&input, &after, &head, &next, &next),
            Some(json!(["staged", path, "HEAD\n", "final"]))
        );
        input["blobs"]
            .as_array_mut()
            .unwrap()
            .insert(0, Value::Null);
        assert_eq!(preview(&input, &after, &head, &next, &next), None);
    }
}
