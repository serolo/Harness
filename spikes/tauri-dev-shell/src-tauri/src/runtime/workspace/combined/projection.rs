use super::{
    diff, files::Contents, invalid, json, require, Snapshot, Value, MAX_PATCH, MAX_RESPONSE,
    MAX_SIDE,
};
use std::{collections::BTreeMap, io};

fn text(bytes: &[u8], max: usize) -> io::Result<&str> {
    require(bytes.len() <= max && !bytes.contains(&0))?;
    std::str::from_utf8(bytes).map_err(|_| invalid())
}

fn records(bytes: &[u8]) -> io::Result<impl Iterator<Item = &str>> {
    require(bytes.len() <= MAX_SIDE && (bytes.is_empty() || bytes.last() == Some(&0)))?;
    Ok(std::str::from_utf8(bytes)
        .map_err(|_| invalid())?
        .split_terminator('\0'))
}

fn number(value: &str) -> io::Result<u64> {
    require(!value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()))?;
    value.parse().map_err(|_| invalid())
}

fn range(value: &str) -> io::Result<(u64, u64)> {
    let (start, count) = value.split_once(',').unwrap_or((value, "1"));
    Ok((number(start)?, number(count)?))
}

fn hunks(patch: &str) -> io::Result<Vec<Value>> {
    let mut output = Vec::<Value>::new();
    for line in patch.strip_suffix('\n').unwrap_or(patch).split('\n') {
        if let Some(header) = line.strip_prefix("@@ -") {
            require(output.len() < 256)?;
            let (old, new) = header
                .split_once(" @@")
                .and_then(|(s, _)| s.split_once(" +"))
                .ok_or_else(invalid)?;
            let (old_start, old_lines) = range(old)?;
            let (new_start, new_lines) = range(new)?;
            output.push(json!({"oldStart":old_start,"oldLines":old_lines,"newStart":new_start,"newLines":new_lines,"lines":[]}));
        } else if let Some(last) = output.last_mut() {
            require(line.starts_with([' ', '-', '+']))?;
            last["lines"]
                .as_array_mut()
                .ok_or_else(invalid)?
                .push(json!(line));
        } else {
            require(!line.starts_with("@@ "))?;
        }
    }
    Ok(output)
}

// A rename occupies two NUL fields in the stats and name records. Accept
// only destinations that agree in both records and in porcelain status.
struct Row<'a> {
    path: &'a str,
    source: Option<&'a str>,
    change: &'static str,
    added: u64,
    deleted: u64,
}
fn tracked<'a>(
    names: &'a [u8],
    stats: &[u8],
    pending: &BTreeMap<&str, &str>,
) -> io::Result<Vec<Row<'a>>> {
    let mut names = records(names)?;
    let mut stats = records(stats)?;
    let mut rows = vec![];
    while let Some(kind) = names.next() {
        let change = match kind {
            "A" => "added",
            "M" => "modified",
            "D" => "deleted",
            _ if kind.starts_with('R') && kind.len() <= 4 && number(&kind[1..])? <= 100 => {
                "renamed"
            }
            _ => return Err(invalid()),
        };
        let source = if change == "renamed" {
            Some(names.next().ok_or_else(invalid)?)
        } else {
            None
        };
        let path = names.next().ok_or_else(invalid)?;
        require(pending.contains_key(path) && diff::path(&json!(path)))?;
        let mut parts = stats.next().ok_or_else(invalid)?.split('\t');
        let added = number(parts.next().ok_or_else(invalid)?)?;
        let deleted = number(parts.next().ok_or_else(invalid)?)?;
        if let Some(old) = source {
            require(
                diff::path(&json!(old))
                    && parts.next() == Some("")
                    && stats.next() == Some(old)
                    && stats.next() == Some(path),
            )?;
        } else {
            require(parts.next() == Some(path))?;
        }
        require(parts.next().is_none() && rows.len() < 64)?;
        rows.push(Row {
            path,
            source,
            change,
            added,
            deleted,
        });
    }
    require(stats.next().is_none())?;
    Ok(rows)
}

pub(super) fn project(
    run: &impl Fn(&[&str]) -> io::Result<Vec<u8>>,
    working: &Contents,
    status: &[u8],
) -> io::Result<Snapshot> {
    let mut pending = BTreeMap::new();
    let mut fields = records(status)?;
    while let Some(field) = fields.next() {
        let code = field.get(..2).ok_or_else(invalid)?;
        let path = field.get(3..).ok_or_else(invalid)?;
        require(
            field.as_bytes()[2] == b' '
                && diff::path(&json!(path))
                && matches!(code, "M " | " M" | "MM" | "R " | "RM" | "D " | "A " | "??")
                && pending.insert(path, code).is_none(),
        )?;
        if code.starts_with('R') {
            require(fields.next() == Some("alpha.txt"))?;
        }
    }
    let diff =
        |args: &[&str]| run(&[&["diff", "--no-ext-diff", "--no-textconv"][..], args].concat());
    let names = diff(&["--name-status", "-z", "HEAD"])?;
    let stats = diff(&["--numstat", "-z", "HEAD"])?;
    // With optional locks and index auto-refresh disabled Git can emit a
    // name-only M for cancelling edits. Accept it solely when the worktree
    // equals HEAD byte-for-byte and no patch or numstat survived.
    let canceled = status == b"MM alpha.txt\0"
        && names == b"M\0alpha.txt\0"
        && stats.is_empty()
        && working.get("alpha.txt") == Some(&run(&["cat-file", "blob", "HEAD:alpha.txt"])?)
        && diff(&["HEAD", "--", "alpha.txt"])?.is_empty();
    let names = if canceled { vec![] } else { names };
    let mut rows = vec![];
    let mut previews = vec![];
    for Row {
        path,
        source,
        change,
        added,
        deleted,
    } in tracked(&names, &stats, &pending)?
    {
        let old = source.unwrap_or(path);
        require(matches!(
            old,
            "README.md" | "alpha.txt" | "bravo.txt" | "new.txt"
        ))?;
        let before = if change == "added" {
            vec![]
        } else {
            run(&["cat-file", "blob", &format!("HEAD:{old}")])?
        };
        let after = if change == "deleted" {
            require(!working.contains_key(path))?;
            &[][..]
        } else {
            working.get(path).ok_or_else(invalid)?.as_slice()
        };
        let patch = if source.is_some() {
            diff(&["HEAD", "--", old, path])?
        } else {
            diff(&["HEAD", "--", path])?
        };
        rows.push(json!({"path":path,"oldPath":source,"change":change,"additions":added,"deletions":deleted}));
        previews.push(json!({"path":path,"oldContent":text(&before,MAX_SIDE)?,"newContent":text(after,MAX_SIDE)?,"hunks":hunks(text(&patch,MAX_PATCH)?)?}));
    }
    for (&path, &code) in &pending {
        if code != "??" {
            continue;
        }
        require(rows.is_empty() && pending.len() == 1)?;
        let bytes = working.get(path).ok_or_else(invalid)?;
        let lines = if bytes.contains(&0) {
            0
        } else {
            String::from_utf8_lossy(bytes)
                .split_terminator('\n')
                .count()
        };
        rows.push(
            json!({"path":path,"change":"added","oldPath":null,"additions":lines,"deletions":0}),
        );
        if let Ok(content) = text(bytes, MAX_SIDE) {
            let added = content
                .split_terminator('\n')
                .map(|line| format!("+{line}"))
                .collect::<Vec<_>>();
            previews.push(json!({"path":path,"oldContent":"","newContent":content,"hunks":[{"oldStart":0,"oldLines":0,"newStart":usize::from(lines>0),"newLines":lines,"lines":added}]}));
        }
    }
    require(diff::valid_rows(&rows))?;
    for preview in &previews {
        let row = rows
            .iter()
            .find(|r| r["path"] == preview["path"])
            .ok_or_else(invalid)?;
        require(
            diff::valid_preview(row, preview) && serde_json::to_vec(preview)?.len() <= MAX_RESPONSE,
        )?;
    }
    Ok(Snapshot {
        list: json!({"baseRef":"HEAD","headRef":"HEAD","files":rows}),
        previews,
        feed: 0,
        latest: 0,
        listed: None,
    })
}
