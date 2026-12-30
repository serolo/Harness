//! Read authority for the single sealed Git fixture. Never trust a path just
//! because it is relative: it must be a destination from the current query.
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::atomic::{AtomicUsize, Ordering};

pub const ENABLE: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_DIFF";
pub const SMOKE: &str = "HARNESS_TAURI_DEV_SHELL_DIFF_SMOKE";
pub const DISCOVER: &str = "__harness:fixtureDiffEnabled";
pub const MENU: &str = "diff:menu";
pub const QUERY: &str = "diff:query";
pub const FILE: &str = "diff:fileQuery";
pub const WORKSPACE: &str = "dev-workspace";
const FEATURE: &str = "feature/tauri-dev-shell";
const BRANCHES: [&str; 3] = ["main", "milestone", FEATURE];
const MAX_FILE: usize = 64 * 1024;
const MAX_PATCH: usize = 128 * 1024;
pub(crate) const MAX_SAFE: u64 = (1 << 53) - 1;

// This shell owns one disposable profile. Bound all queued and running
// requests together, including bootstrap reads and requests from old feeds.
pub const MAX_IN_FLIGHT: usize = 8;
static IN_FLIGHT: AtomicUsize = AtomicUsize::new(0);

// Capacity tests consume the same process-wide pool as staging reservations.
#[cfg(test)]
pub(crate) static TEST_PERMITS: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub struct Permit(());

pub fn try_acquire() -> Option<Permit> {
    let mut count = IN_FLIGHT.load(Ordering::Relaxed);
    while count < MAX_IN_FLIGHT {
        match IN_FLIGHT.compare_exchange_weak(
            count,
            count + 1,
            Ordering::Relaxed,
            Ordering::Relaxed,
        ) {
            Ok(_) => return Some(Permit(())),
            Err(actual) => count = actual,
        }
    }
    None
}

impl Drop for Permit {
    fn drop(&mut self) {
        IN_FLIGHT.fetch_sub(1, Ordering::Relaxed);
    }
}

pub fn base(route: &str, payload: &Value) -> bool {
    match route {
        "app:ping" | "project:list" => payload.is_null(),
        "workspace:get" => *payload == json!({"id":WORKSPACE}),
        "workspace:list" => {
            *payload == json!({"projectId":"dev-project"})
                || (payload["includeArchived"].is_boolean()
                    && *payload
                        == json!({"projectId":"dev-project","includeArchived":payload["includeArchived"]}))
        }
        _ => false,
    }
}

pub(crate) fn exact(v: &Value, fields: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|o| o.len() == fields.len() && fields.iter().all(|key| o.contains_key(*key)))
}
pub(crate) fn path(v: &Value) -> bool {
    v.as_str().is_some_and(|p| {
        p.len() <= 512
            && !p.starts_with('-')
            && !p.contains([':', '\\', '*', '?', '[', ']'])
            && !p.chars().any(char::is_control)
            && p.split('/').all(|s| {
                !matches!(s, "" | "." | "..")
                    && !s.trim_end_matches(['.', ' ']).eq_ignore_ascii_case(".git")
            })
    })
}
fn sha(v: &Value) -> bool {
    v.as_str().is_some_and(|s| {
        s.len() == 40
            && s.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}
fn text(v: &Value) -> bool {
    v.as_str()
        .is_some_and(|s| !s.is_empty() && s.len() <= 512 && !s.chars().any(char::is_control))
}
pub(crate) fn count(v: &Value) -> bool {
    v.as_u64().is_some_and(|n| n <= MAX_PATCH as u64)
}
fn valid_menu(arg: &Value, v: &Value) -> bool {
    let Some(branches) = v["branches"].as_array() else {
        return false;
    };
    let Some(commits) = v["commits"].as_array() else {
        return false;
    };
    let mut ids = HashSet::new();
    exact(
        v,
        &[
            "currentBranch",
            "targetRef",
            "branches",
            "commits",
            "uncommittedFileCount",
            "behind",
            "comparisonBehind",
        ],
    ) && v["currentBranch"] == FEATURE
        && v["targetRef"] == arg["targetRef"].as_str().unwrap_or("main")
        && branches.len() == BRANCHES.len()
        && BRANCHES.iter().all(|b| branches.iter().any(|s| s == b))
        && v["uncommittedFileCount"].as_u64().is_some_and(|n| n <= 64)
        && count(&v["behind"])
        && count(&v["comparisonBehind"])
        && commits.len() <= 32
        && commits.iter().all(|c| {
            exact(c, &["sha", "shortSha", "subject", "author", "date"])
                && sha(&c["sha"])
                && ids.insert(&c["sha"])
                && c["shortSha"].as_str().is_some_and(|s| {
                    s.len() >= 4 && c["sha"].as_str().is_some_and(|id| id.starts_with(s))
                })
                && text(&c["subject"])
                && text(&c["author"])
                && c["date"].as_u64().is_some_and(|n| n <= MAX_SAFE)
        })
}
fn valid_list(arg: &Value, v: &Value) -> bool {
    let Some(rows) = v["files"].as_array() else {
        return false;
    };
    let scope = &arg["scope"];
    exact(v, &["baseRef", "headRef", "files"])
        && match scope["kind"].as_str() {
            Some("all") => sha(&v["baseRef"]) && v["headRef"] == "HEAD",
            Some("uncommitted") => v["baseRef"] == "HEAD" && v["headRef"] == "HEAD",
            Some("commit") => {
                v["headRef"] == scope["sha"]
                    && v["baseRef"] == format!("{}^", scope["sha"].as_str().unwrap_or_default())
            }
            _ => false,
        }
        && valid_rows(rows)
}

pub(crate) fn valid_rows(rows: &[Value]) -> bool {
    let mut seen = HashSet::new();
    rows.len() <= 64
        && rows.iter().all(|row| {
            exact(
                row,
                &["path", "oldPath", "change", "additions", "deletions"],
            ) && path(&row["path"])
                && seen.insert(&row["path"])
                && match row["change"].as_str() {
                    Some("renamed") => path(&row["oldPath"]),
                    Some("added") => row["oldPath"].is_null() || path(&row["oldPath"]),
                    Some("modified" | "deleted") => row["oldPath"].is_null(),
                    _ => false,
                }
                && count(&row["additions"])
                && count(&row["deletions"])
        })
}
pub(crate) fn valid_preview(arg: &Value, v: &Value) -> bool {
    let mut bytes = 0;
    exact(v, &["path", "oldContent", "newContent", "hunks"])
        && v["path"] == arg["path"]
        && ["oldContent", "newContent"].iter().all(|key| {
            v[key]
                .as_str()
                .is_some_and(|s| s.len() <= MAX_FILE && !s.contains('\0'))
        })
        && v["hunks"].as_array().is_some_and(|hunks| {
            hunks.len() <= 256
                && hunks.iter().all(|h| {
                    exact(
                        h,
                        &["oldStart", "oldLines", "newStart", "newLines", "lines"],
                    ) && ["oldStart", "oldLines", "newStart", "newLines"]
                        .iter()
                        .all(|key| count(&h[key]))
                        && h["lines"].as_array().is_some_and(|lines| {
                            lines.iter().all(|line| {
                                line.as_str().is_some_and(|s| {
                                    bytes += s.len() + 1;
                                    bytes <= MAX_PATCH && !s.contains(['\0', '\n'])
                                })
                            })
                        })
                })
        })
}

pub(crate) type Scope = (usize, u64);
#[derive(Clone, Copy)]
pub struct Ticket {
    pub scope: Scope,
    pub sequence: u64,
}
#[derive(Default)]
pub struct Ledger {
    scope: Option<Scope>,
    sequence: u64,
    menu: Option<Value>,
    list: Option<(Value, Value)>,
}

impl Ledger {
    pub fn reserve(&mut self, scope: Scope, route: &str, p: &Value) -> Option<Ticket> {
        if p["workspaceId"] != WORKSPACE {
            return None;
        }
        match route {
            MENU => {
                if *p != json!({"workspaceId":WORKSPACE})
                    && !(exact(p, &["workspaceId", "targetRef"])
                        && p["targetRef"]
                            .as_str()
                            .is_some_and(|b| BRANCHES.contains(&b)))
                {
                    return None;
                }
                self.scope = Some(scope);
                self.menu = None;
                self.list = None;
            }
            QUERY if self.scope == Some(scope) => {
                let menu = self.menu.as_ref()?;
                if !exact(p, &["workspaceId", "targetRef", "scope"])
                    || p["targetRef"] != menu["targetRef"]
                {
                    return None;
                }
                let s = &p["scope"];
                if s != &json!({"kind":"all"})
                    && s != &json!({"kind":"uncommitted"})
                    && !(exact(s, &["kind", "sha"])
                        && s["kind"] == "commit"
                        && menu["commits"]
                            .as_array()?
                            .iter()
                            .any(|row| row["sha"] == s["sha"]))
                {
                    return None;
                }
                self.list = None;
            }
            FILE if self.scope == Some(scope) => {
                let (query, rows) = self.list.as_ref()?;
                let mut expected = query.clone();
                expected["path"] = p["path"].clone();
                if *p != expected
                    || !rows["files"]
                        .as_array()?
                        .iter()
                        .any(|row| row["path"] == p["path"])
                {
                    return None;
                }
            }
            _ => return None,
        }
        self.sequence = self.sequence.checked_add(1).filter(|n| *n <= MAX_SAFE)?;
        Some(Ticket {
            scope,
            sequence: self.sequence,
        })
    }
    pub fn current(&self, t: Ticket) -> bool {
        self.sequence == t.sequence && self.scope == Some(t.scope)
    }
    pub fn accept(&mut self, t: Ticket, route: &str, p: &Value, v: &Value) -> bool {
        if !self.current(t) {
            return false;
        }
        match route {
            MENU if valid_menu(p, v) => self.menu = Some(v.clone()),
            QUERY if valid_list(p, v) => self.list = Some((p.clone(), v.clone())),
            FILE if valid_preview(p, v) => (),
            _ => return false,
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OWNER: Scope = (5, 2);

    fn request() -> Value {
        json!({"workspaceId":WORKSPACE, "targetRef":"main"})
    }
    fn query() -> Value {
        json!({"workspaceId":WORKSPACE, "targetRef":"main","scope":{"kind":"all"}})
    }
    fn menu() -> Value {
        json!({"branches":BRANCHES,"currentBranch":FEATURE,"targetRef":"main",
               "commits":[{"sha":"a".repeat(40),"shortSha":"aaaaaaa","subject":"First","author":"Harness","date":10}],
               "behind":1, "comparisonBehind":0, "uncommittedFileCount":2})
    }
    fn list() -> Value {
        json!({"baseRef":"b".repeat(40),"headRef":"HEAD","files":[
            {"path":"new name.txt","oldPath":"original.txt","change":"renamed","additions":2,"deletions":1},
            {"path":"東京.txt","oldPath":null,"change":"modified","additions":2,"deletions":0}
        ]})
    }
    fn file(name: &str) -> Value {
        let mut arg = query();
        arg["path"] = json!(name);
        arg
    }
    fn ready() -> Ledger {
        let mut state = Ledger::default();
        let m = state.reserve(OWNER, MENU, &request()).unwrap();
        assert!(state.accept(m, MENU, &request(), &menu()));
        let q = state.reserve(OWNER, QUERY, &query()).unwrap();
        assert!(state.accept(q, QUERY, &query(), &list()));
        state
    }

    #[test]
    fn limits_parallel_admission_and_releases_capacity_on_drop() {
        let _guard = TEST_PERMITS.lock().unwrap();
        assert_eq!(MAX_IN_FLIGHT, 8);
        let mut permits = (0..MAX_IN_FLIGHT)
            .map(|_| try_acquire().unwrap())
            .collect::<Vec<_>>();
        assert!(try_acquire().is_none());
        drop(permits.pop());
        let _replacement = try_acquire().unwrap();
        assert!(try_acquire().is_none());
    }

    #[test]
    fn review_base_is_only_the_four_minimal_bootstrap_reads() {
        assert!(base("app:ping", &Value::Null));
        assert!(base("project:list", &Value::Null));
        assert!(base("workspace:get", &json!({"id":WORKSPACE})));
        assert!(base(
            "workspace:list",
            &json!({"projectId":"dev-project","includeArchived":false})
        ));
        assert!(!base("workspace:get", &json!({"id":"other"})));
        assert!(!base(
            "workspace:list",
            &json!({"projectId":"dev-project","root":"."})
        ));
        for route in [
            MENU,
            QUERY,
            FILE,
            "diff:get",
            "git:workingChanges",
            "comment:list",
            "git:setBaseBranch",
            "workspace:update",
            "pty:open",
        ] {
            assert!(!base(route, &Value::Null));
        }
    }

    #[test]
    fn menu_scope_and_rename_destination_are_authoritative() {
        let mut state = Ledger::default();
        assert!(state.reserve(OWNER, QUERY, &query()).is_none());
        for arg in [
            json!({"workspaceId":"foreign"}),
            json!({"workspaceId":WORKSPACE,"extra":false}),
            json!({"workspaceId":WORKSPACE,"targetRef":"main^"}),
            json!({"workspaceId":WORKSPACE,"targetRef":"--help"}),
        ] {
            assert!(state.reserve(OWNER, MENU, &arg).is_none());
        }
        let mut state = ready();
        for scope in [
            json!({"kind":"commit","sha":"b".repeat(40)}),
            json!({"kind":"commit","sha":"aaaaaaa"}),
            json!({"kind":"all","extra":1}),
            json!({"kind":"uncommitted","sha":"a".repeat(40)}),
        ] {
            let mut q = query();
            q["scope"] = scope;
            assert!(state.reserve(OWNER, QUERY, &q).is_none());
        }
        for path in [
            "original.txt",
            "../new name.txt",
            "./東京.txt",
            "unlisted.txt",
        ] {
            assert!(state.reserve(OWNER, FILE, &file(path)).is_none());
        }
        let mut forged = file("new name.txt");
        forged["oldPath"] = json!("original.txt");
        assert!(state.reserve(OWNER, FILE, &forged).is_none());
        let mut other = file("new name.txt");
        other["targetRef"] = json!("milestone");
        assert!(state.reserve(OWNER, FILE, &other).is_none());
        let mut commit = query();
        commit["scope"] = json!({"kind":"commit","sha":"a".repeat(40)});
        let t = state.reserve(OWNER, QUERY, &commit).unwrap();
        assert!(state.reserve(OWNER, FILE, &file("東京.txt")).is_none());
        assert!(!state.accept(t, QUERY, &commit, &list()));
        assert!(state.reserve(OWNER, FILE, &file("東京.txt")).is_none());
    }

    #[test]
    fn repeated_preview_cannot_resurrect_after_another_request_reload_or_restart() {
        let mut state = ready();
        let a = file("東京.txt");
        let b = file("new name.txt");
        let first = state.reserve(OWNER, FILE, &a).unwrap();
        let midway = state.reserve(OWNER, FILE, &b).unwrap();
        let current = state.reserve(OWNER, FILE, &a).unwrap();
        let result = json!({"path":"東京.txt","oldContent":"one","newContent":"two","hunks":[]});
        assert!(!state.accept(first, FILE, &a, &result));
        assert!(!state.current(midway));
        assert!(state.accept(current, FILE, &a, &result));
        for other in [(6, 2), (5, 3)] {
            assert!(state.reserve(other, FILE, &a).is_none());
            assert!(state.reserve(other, QUERY, &query()).is_none());
            let m = state.reserve(other, MENU, &request()).unwrap();
            assert!(!state.current(current));
            assert!(!state.accept(m, MENU, &request(), &json!({})));
            assert!(state.reserve(other, QUERY, &query()).is_none());
            assert!(state.reserve(OWNER, FILE, &a).is_none());
        }
    }

    #[test]
    fn rejects_malformed_or_oversized_responses_before_granting_read_access() {
        let mut m = menu();
        let duplicate = m["commits"][0].clone();
        m["commits"].as_array_mut().unwrap().push(duplicate);
        assert!(!valid_menu(&request(), &m));
        let mut rows = list();
        rows["patch"] = json!("hidden");
        assert!(!valid_list(&query(), &rows));
        for invalid in [
            "a/./b",
            "../a",
            "a/.GiT/index",
            ".git./config",
            "x/.GiT /config",
            "C:\\path",
            "x:y",
            "a//b",
            "a\nb",
            "*.txt",
            "file[0]",
            "?",
        ] {
            for key in ["path", "oldPath"] {
                let mut rows = list();
                rows["files"][0][key] = json!(invalid);
                assert!(!valid_list(&query(), &rows), "accepted {key}: {invalid}");
            }
        }
        let arg = file("東京.txt");
        let mut detail = json!({"path":"東京.txt","oldContent":"","newContent":"α".repeat(MAX_FILE/2),"hunks":[]});
        assert!(valid_preview(&arg, &detail));
        assert!(!valid_preview(&file("new name.txt"), &detail));
        for value in ["a".repeat(MAX_FILE + 1), "a\0b".to_owned()] {
            detail["newContent"] = json!(value);
            assert!(!valid_preview(&arg, &detail));
        }
        detail["newContent"] = json!("b");
        let hunk = json!({"oldStart":0,"oldLines":0,"newStart":1,"newLines":1,"lines":["+b"]});
        detail["hunks"] = json!(vec![hunk.clone(); 257]);
        assert!(!valid_preview(&arg, &detail));
        detail["hunks"] = json!([hunk]);
        detail["hunks"][0]["lines"] = json!(["a".repeat(MAX_PATCH / 2), "b".repeat(MAX_PATCH / 2)]);
        assert!(!valid_preview(&arg, &detail));
    }
}
