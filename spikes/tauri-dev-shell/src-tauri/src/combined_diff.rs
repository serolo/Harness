//! Pinned HEAD-to-worktree reads. The pre-terminal launcher authenticates both
//! its Git observations and the expected responses. The sidecar can compute a
//! response, but cannot tell this ledger which files or bytes to authorize.
use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};

use crate::diff::{self, Scope};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const TREE: &str = "managed-worktrees/development";
const REPO: &str = "repository";
const README: &str = "README.md";
const ORIGINAL: &str = "# Disposable Tauri development workspace\n";
const ALPHA: &str = "alpha.txt";
const ALPHA_TEXT: &str = "alpha\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nlast\n";
const BINARY: &str = "binary.bin";
const DEADLINE: Duration = Duration::from_secs(10);

// Only these launcher-owned roots can be admitted. The registered checkout,
// marker identity, directory membership and every manifest digest are also
// verified by workspace_review::Grant. No filesystem lookup uses a query path.
type Files = BTreeMap<&'static str, Vec<u8>>;

struct Shape {
    isolated: bool,
    head: Files,
    tree: Files,
    status: &'static str,
}

impl Shape {
    fn for_recipe(recipe: &str) -> Option<Self> {
        let mut head = Files::from([(README, ORIGINAL.as_bytes().to_vec())]);
        let mut tree = head.clone();
        let isolated = !matches!(recipe, "clean" | "changed");
        let status = match recipe {
            "clean" => "",
            "changed" => {
                tree.insert(
                    README,
                    format!("{ORIGINAL}\nTracked comparison edit.\n").into_bytes(),
                );
                " M README.md\0"
            }
            "added" | "untracked" | "empty" => {
                tree.insert(
                    "new.txt",
                    if recipe == "empty" {
                        vec![]
                    } else {
                        b"new\ntext\n".to_vec()
                    },
                );
                if recipe == "added" {
                    "A  new.txt\0"
                } else {
                    "?? new.txt\0"
                }
            }
            "binary" | "invalid" => {
                tree.insert(
                    BINARY,
                    if recipe == "binary" {
                        vec![0, 1, 2]
                    } else {
                        vec![255]
                    },
                );
                "?? binary.bin\0"
            }
            _ => {
                head.insert(ALPHA, ALPHA_TEXT.as_bytes().to_vec());
                let staged = ALPHA_TEXT.replace("alpha", "staged");
                let edit = |text: &str| text.replace("last", "unstaged");
                match recipe {
                    "deleted" => "D  alpha.txt\0",
                    "renamed" | "renamed-edit" => {
                        if recipe == "renamed" {
                            tree.insert("renamed.txt", ALPHA_TEXT.as_bytes().to_vec());
                            "R  renamed.txt\0alpha.txt\0"
                        } else {
                            tree.insert("renamed.txt", edit(ALPHA_TEXT).into_bytes());
                            "RM renamed.txt\0alpha.txt\0"
                        }
                    }
                    "staged" | "disjoint" => {
                        tree.insert(ALPHA, staged.into_bytes());
                        if recipe == "disjoint" {
                            head.insert("bravo.txt", b"bravo\n".to_vec());
                            tree.insert("bravo.txt", b"changed\n".to_vec());
                            "M  alpha.txt\0 M bravo.txt\0"
                        } else {
                            "M  alpha.txt\0"
                        }
                    }
                    "unstaged" => {
                        tree.insert(ALPHA, edit(ALPHA_TEXT).into_bytes());
                        " M alpha.txt\0"
                    }
                    "partial" | "overlap" | "canceled" => {
                        let text = match recipe {
                            "partial" => edit(&staged),
                            "overlap" => ALPHA_TEXT.replace("alpha", "overlap"),
                            _ => ALPHA_TEXT.to_owned(),
                        };
                        tree.insert(ALPHA, text.into_bytes());
                        "MM alpha.txt\0"
                    }
                    _ => return None,
                }
            }
        };
        Some(Self {
            isolated,
            head,
            tree,
            status,
        })
    }

    fn matches(&self, marker: &Value, observations: &Value) -> Option<()> {
        let manifest = marker["manifest"].as_array()?;
        let proof = |path: &str| manifest.iter().find(|row| row[0] == path)?.get(2);
        for (root, files) in [(REPO, &self.head), (TREE, &self.tree)] {
            let names = proof(root)?.as_array()?;
            if names.len() != files.len() + 1 || !names.iter().any(|name| name == ".git") {
                return None;
            }
            for (name, bytes) in files {
                if !names.iter().any(|n| n == *name)
                    || proof(&format!("{root}/{name}"))?.as_str()?
                        != format!("{:x}", Sha256::digest(bytes))
                {
                    return None;
                }
            }
        }
        for path in [
            "repository/.git/index",
            "repository/.git/worktrees/development/index",
            "repository/.git/HEAD",
            "repository/.git/worktrees/development/HEAD",
        ] {
            proof(path)?.as_str()?;
        }
        let heads = observations["heads"].as_object()?;
        (marker["index"] == ORIGINAL
            && marker["readmeSha256"] == *proof("managed-worktrees/development/README.md")?
            && diff::exact(
                observations,
                &["status", "names", "stats", "heads", "patches"],
            )
            && observations["status"] == self.status
            && observations["names"].is_string()
            && observations["stats"].is_string()
            && observations["patches"].is_object()
            && heads.len() == self.head.len()
            && self.head.iter().all(|(name, bytes)| {
                heads
                    .get(*name)
                    .and_then(Value::as_str)
                    .is_some_and(|text| text.as_bytes() == bytes)
            }))
        .then_some(())
    }
}

// Legacy test and launcher markers have no combined field. Never let removing
// that field turn an isolated checkout into a Files, area or chat grant.
pub(crate) fn legacy_shape(marker: &Value) -> bool {
    marker["manifest"].as_array().is_some_and(|manifest| {
        [REPO, TREE].iter().all(|root| {
            manifest
                .iter()
                .find(|row| row[0] == *root)
                .and_then(|row| row[2].as_array())
                .is_some_and(|names| names.iter().all(|n| n == ".git" || n == README))
        })
    })
}

pub(crate) struct Proof {
    pub(crate) isolated: bool,
    list: Value,
    previews: Vec<Value>,
}

impl Proof {
    pub(crate) fn parse(marker: &Value) -> Option<Self> {
        let combined = &marker["combined"];
        let expected = &combined["expected"];
        let shape = Shape::for_recipe(combined["recipe"].as_str()?)?;
        shape.matches(marker, &combined["observations"])?;
        let list = &expected["list"];
        let rows = list["files"].as_array()?;
        let previews = expected["previews"].as_array()?;
        if !diff::exact(combined, &["kind", "recipe", "observations", "expected"])
            || combined["kind"]
                != if shape.isolated {
                    "isolated"
                } else {
                    "ordinary"
                }
            || !diff::exact(expected, &["list", "previews"])
            || !diff::exact(list, &["baseRef", "headRef", "files"])
            || list["baseRef"] != "HEAD"
            || list["headRef"] != "HEAD"
            || !diff::valid_rows(rows)
        {
            return None;
        }
        // A deleted side is empty. A rename reads its original path only
        // from HEAD. The renderer never receives authority for that old key.
        let mut destinations: Vec<_> = shape
            .tree
            .keys()
            .filter(|path| shape.tree.get(**path) != shape.head.get(**path))
            .copied()
            .collect();
        if combined["recipe"] == "deleted" {
            destinations.push(ALPHA);
        }
        if rows.len() != destinations.len()
            || previews.len() != destinations.iter().filter(|p| **p != BINARY).count()
        {
            return None;
        }
        for (i, (path, row)) in destinations.into_iter().zip(rows).enumerate() {
            let old = if path == "renamed.txt" { ALPHA } else { path };
            let before = shape.head.get(old);
            let after = shape.tree.get(path);
            let change = if old != path {
                "renamed"
            } else if before.is_none() {
                "added"
            } else if after.is_none() {
                "deleted"
            } else {
                "modified"
            };
            if row["path"] != path
                || row["change"] != change
                || row["oldPath"] != json!((old != path).then_some(old))
            {
                return None;
            }
            if path != BINARY {
                let preview = previews.get(i)?;
                if !diff::valid_preview(row, preview)
                    || preview["oldContent"].as_str()?.as_bytes()
                        != before.map_or(&[][..], Vec::as_slice)
                    || preview["newContent"].as_str()?.as_bytes()
                        != after.map_or(&[][..], Vec::as_slice)
                {
                    return None;
                }
            }
        }
        Some(Self {
            isolated: shape.isolated,
            list: list.clone(),
            previews: previews.clone(),
        })
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Read {
    List,
    Preview,
}

impl Read {
    pub(crate) fn parse(route: &str) -> Option<Self> {
        match route {
            diff::QUERY => Some(Self::List),
            diff::FILE => Some(Self::Preview),
            _ => None,
        }
    }
    pub(crate) fn listing(self) -> bool {
        self == Self::List
    }
    pub(crate) fn channel(self) -> &'static str {
        if self.listing() {
            diff::QUERY
        } else {
            diff::FILE
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct Ticket {
    pub scope: Scope,
    pub sequence: u64,
    pub list: u64,
    pub read: Read,
    preview: Option<usize>,
    admitted: Instant,
}

impl Ticket {
    fn query() -> Value {
        json!({"workspaceId":diff::WORKSPACE,"targetRef":"main","scope":{"kind":"uncommitted"}})
    }
    fn arg(index: usize, proof: &Proof) -> Option<Value> {
        let mut arg = Self::query();
        arg["path"] = proof.previews.get(index)?["path"].clone();
        Some(arg)
    }
    pub(crate) fn request(self, proof: &Proof) -> Option<Value> {
        let mut request = json!({"feed":self.scope.0,"ticket":self.sequence,"arg":Self::query()});
        if let Some(index) = self.preview {
            request["arg"] = Self::arg(index, proof)?;
            request["list"] = json!(self.list);
        }
        Some(request)
    }
}

#[derive(Default)]
pub(crate) struct Ledger {
    sequence: u64,
    listed: Option<(Scope, u64)>,
    pending: Option<Ticket>,
    // Even an empty list can be on screen. Keep its identity independently
    // of file authority so a failed request before EOF cannot hide the exit.
    published: Option<(Scope, u64)>,
}

impl Ledger {
    pub(crate) fn publication(&self, owner: Scope) -> Option<u64> {
        self.published
            .filter(|(scope, _)| *scope == owner)
            .map(|(_, list)| list)
    }

    pub(crate) fn retire_publication(&mut self, owner: impl Fn(Scope) -> bool) {
        if self.published.is_some_and(|(scope, _)| owner(scope)) {
            self.published = None;
        }
    }

    pub(crate) fn retire(&mut self, owner: impl Fn(Scope) -> bool) {
        if self.listed.is_some_and(|(scope, _)| owner(scope)) {
            self.listed = None;
        }
        if self.pending.is_some_and(|t| owner(t.scope)) {
            self.pending = None;
        }
    }

    pub(crate) fn reserve(
        &mut self,
        scope: Option<Scope>,
        read: Read,
        payload: &Value,
        proof: &Proof,
    ) -> Option<Ticket> {
        // Even unsuccessful Refresh admissions invalidate the previous list.
        // A selection always supersedes an earlier one, even at the same path.
        self.pending = None;
        if read.listing() {
            self.listed = None;
        }
        let scope = scope?;
        self.sequence = self
            .sequence
            .checked_add(1)
            .filter(|n| *n <= diff::MAX_SAFE)?;
        let (list, preview) = if read.listing() {
            if *payload != Ticket::query() {
                return None;
            }
            (self.sequence, None)
        } else {
            let list = payload["list"].as_u64()?;
            if self.listed != Some((scope, list)) || !diff::exact(payload, &["list", "arg"]) {
                return None;
            }
            let index = proof
                .previews
                .iter()
                .position(|v| v["path"] == payload["arg"]["path"])?;
            if payload["arg"] != Ticket::arg(index, proof)? {
                return None;
            }
            (list, Some(index))
        };
        let ticket = Ticket {
            scope,
            sequence: self.sequence,
            list,
            read,
            preview,
            admitted: Instant::now(),
        };
        self.pending = Some(ticket);
        Some(ticket)
    }

    pub(crate) fn current(&self, t: Ticket) -> bool {
        self.pending == Some(t) && t.admitted.elapsed() < DEADLINE
    }
    pub(crate) fn fail(&mut self, t: Ticket) {
        if self.pending == Some(t) {
            self.pending = None;
            self.listed = None;
        }
    }
    pub(crate) fn accept(&mut self, t: Ticket, proof: &Proof, value: &Value) -> Option<Value> {
        if !self.current(t) {
            self.fail(t);
            return None;
        }
        self.fail(t);
        let witness = match t.preview {
            Some(i) => proof.previews.get(i)?,
            None => &proof.list,
        };
        if value != witness {
            return None;
        }
        self.published = Some((t.scope, t.list));
        if !proof.previews.is_empty() {
            self.listed = Some((t.scope, t.list));
        }
        Some(json!({"list":t.list,"value":value}))
    }
}

#[cfg(test)]
#[path = "combined_diff_tests.rs"]
mod tests;
