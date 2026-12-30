//! Workbench reads are independent of the branch-comparison grant. In
//! particular the same destination can have two different authorized diffs.
use crate::diff::{
    count, exact, path, valid_preview, valid_rows, Scope, Ticket, MAX_SAFE, WORKSPACE,
};
use serde_json::{json, Value};

pub const ENABLE: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_GIT_WORKBENCH";
pub const SMOKE: &str = "HARNESS_TAURI_DEV_SHELL_GIT_WORKBENCH_SMOKE";
pub const DISCOVER: &str = "__harness:fixtureGitWorkbenchEnabled";
pub const LIST: &str = "git:workingChanges";
pub const FILE: &str = "git:fileChange";

fn valid_warning(warning: &Value) -> bool {
    const REASONS: [&str; 3] = [
        "Could not resolve the upstream branch: Git comparison failed.",
        "Could not list comparison branches: Git comparison failed.",
        "Could not compare branches: Git comparison failed.",
    ];
    warning.as_str().is_some_and(|text| {
        let mut allowed = REASONS.iter();
        text.len() <= 256
            && text
                .split('\n')
                .all(|line| allowed.any(|&reason| reason == line))
    })
}

pub(crate) fn valid_list(v: &Value) -> bool {
    let (Some(staged), Some(unstaged)) = (v["staged"].as_array(), v["unstaged"].as_array()) else {
        return false;
    };
    let mut fields = vec![
        "branch",
        "upstream",
        "ahead",
        "behind",
        "publishRef",
        "publishAhead",
        "publishBehind",
        "baseRef",
        "baseBehind",
        "unstaged",
        "staged",
    ];
    if let Some(warning) = v.get("comparisonWarning") {
        if !valid_warning(warning) {
            return false;
        }
        fields.push("comparisonWarning");
    }
    // This checkout tracks local main. Never admit a remote ref simply
    // because the shared live-workbench DTO can represent one.
    exact(v, &fields)
        && v["branch"] == "feature/tauri-dev-shell"
        && (v["upstream"] == "main" || v["upstream"].is_null())
        && v["publishRef"].is_null()
        && v["baseRef"].is_null()
        && v["publishBehind"] == 0
        && v["baseBehind"] == 0
        && ["ahead", "behind", "publishAhead"]
            .iter()
            .all(|field| count(&v[field]))
        && staged.len() + unstaged.len() <= 64
        && valid_rows(staged)
        && valid_rows(unstaged)
}

#[derive(Default)]
pub struct Ledger {
    scope: Option<Scope>,
    sequence: u64,
    list: Option<Value>,
    // FileDiff carries only a path. Bind its reply to the exact selection
    // made before entering the worker pool, including the area.
    pending: Option<Value>,
}

// Supersede the preceding selection even when the worker pool is full.
// A failed refresh must leave no list from which to authorize a preview.
pub(crate) fn reserve_with_permit(
    ledger: &mut Ledger,
    scope: Scope,
    route: &str,
    p: &Value,
    acquire: impl FnOnce() -> Option<crate::diff::Permit>,
) -> Option<(Ticket, crate::diff::Permit)> {
    let ticket = ledger.reserve(scope, route, p)?;
    let Some(permit) = acquire() else {
        ledger.pending = None;
        return None;
    };
    Some((ticket, permit))
}

impl Ledger {
    pub fn reserve(&mut self, scope: Scope, route: &str, p: &Value) -> Option<Ticket> {
        if p["workspaceId"] != WORKSPACE {
            return None;
        }
        match route {
            LIST if *p == json!({"workspaceId":WORKSPACE}) => {
                self.scope = Some(scope);
                self.list = None;
            }
            FILE if self.scope == Some(scope) && exact(p, &["workspaceId", "area", "path"]) => {
                let area = p["area"].as_str()?;
                if !matches!(area, "staged" | "unstaged")
                    || !path(&p["path"])
                    || !self.list.as_ref()?[area]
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
        self.pending = Some(p.clone());
        Some(Ticket {
            scope,
            sequence: self.sequence,
        })
    }

    pub fn current(&self, t: Ticket) -> bool {
        self.scope == Some(t.scope) && self.sequence == t.sequence && self.pending.is_some()
    }

    pub fn accept(&mut self, t: Ticket, route: &str, p: &Value, v: &Value) -> bool {
        if !self.current(t) || self.pending.take().as_ref() != Some(p) {
            return false;
        }
        match route {
            LIST if p.get("area").is_none() && valid_list(v) => self.list = Some(v.clone()),
            FILE if p.get("area").is_some() && valid_preview(p, v) => (),
            _ => return false,
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const OWNER: Scope = (5, 1);
    fn list() -> Value {
        let partial = json!({"path":"partial.txt","oldPath":null,"change":"modified","additions":1,"deletions":1});
        json!({"branch":"feature/tauri-dev-shell","upstream":"main","ahead":3,"behind":1,"publishRef":null,"publishAhead":3,"publishBehind":0,"baseRef":null,"baseBehind":0,"staged":[partial],"unstaged":[partial]})
    }
    fn query() -> Value {
        json!({"workspaceId":WORKSPACE})
    }
    fn selection(area: &str) -> Value {
        json!({"workspaceId":WORKSPACE,"area":area,"path":"partial.txt"})
    }
    #[test]
    fn identical_destinations_are_distinct_and_refresh_revokes_both() {
        let mut ledger = Ledger::default();
        let s = selection("staged");
        let u = selection("unstaged");
        let reply = json!({"path":"partial.txt","oldContent":"old","newContent":"new","hunks":[]});
        assert!(ledger.reserve(OWNER, FILE, &u).is_none());
        let ticket = ledger.reserve(OWNER, LIST, &query()).unwrap();
        assert!(ledger.accept(ticket, LIST, &query(), &list()));
        let first = ledger.reserve(OWNER, FILE, &u).unwrap();
        let second = ledger.reserve(OWNER, FILE, &s).unwrap();
        let third = ledger.reserve(OWNER, FILE, &u).unwrap();
        assert!(!ledger.accept(first, FILE, &u, &reply));
        assert!(!ledger.accept(second, FILE, &s, &reply));
        assert!(ledger.accept(third, FILE, &u, &reply));
        assert!(!ledger.accept(third, FILE, &u, &reply));
        let next = ledger.reserve(OWNER, FILE, &s).unwrap();
        assert!(!ledger.accept(next, FILE, &u, &reply));
        assert!(ledger.reserve((6, 1), FILE, &u).is_none());
        assert!(ledger.reserve((5, 2), FILE, &s).is_none());
        let refresh = ledger.reserve(OWNER, LIST, &query()).unwrap();
        assert!(!ledger.accept(refresh, LIST, &query(), &Value::Null));
        assert!(ledger.reserve(OWNER, FILE, &s).is_none());
        assert!(ledger.reserve(OWNER, FILE, &u).is_none());
    }
    #[test]
    fn bounds_apply_to_both_areas_and_warnings_are_allowlisted() {
        let mut state = list();
        state["comparisonWarning"] = json!("Could not compare branches: Git comparison failed.");
        assert!(valid_list(&state));
        state["comparisonWarning"] = json!("untrusted");
        assert!(!valid_list(&state));
        let mut state = list();
        state["staged"] = json!([state["staged"][0], state["staged"][0]]);
        assert!(!valid_list(&state));
        let mut state = list();
        let rows = (0..33)
            .map(|i| {
                let mut row = state["staged"][0].clone();
                row["path"] = json!(format!("{i}.txt"));
                row
            })
            .collect::<Vec<_>>();
        state["staged"] = json!(rows);
        state["unstaged"] = json!(rows[..31]);
        assert!(valid_list(&state));
        state["unstaged"] = json!(rows[..32]);
        assert!(!valid_list(&state));
    }
}

#[cfg(test)]
mod grant_regressions {
    use super::*;
    const OWNER: Scope = (7, 2);
    fn query() -> Value {
        json!({"workspaceId":WORKSPACE})
    }
    fn listing() -> Value {
        let renamed = json!({"path":"new.txt","oldPath":"old.txt","change":"renamed","additions":1,"deletions":1});
        json!({"branch":"feature/tauri-dev-shell","upstream":"main","ahead":3,"behind":1,"publishRef":null,"publishAhead":3,"publishBehind":0,"baseRef":null,"baseBehind":0,"staged":[renamed],"unstaged":[]})
    }
    fn selection(area: &str, path: &str) -> Value {
        json!({"workspaceId":WORKSPACE,"area":area,"path":path})
    }
    #[test]
    fn exhausted_permits_on_refresh_revoke_pending_file_and_previous_grant() {
        let mut ledger = Ledger::default();
        let ticket = ledger.reserve(OWNER, LIST, &query()).unwrap();
        assert!(ledger.accept(ticket, LIST, &query(), &listing()));
        let p = selection("staged", "new.txt");
        let pending = ledger.reserve(OWNER, FILE, &p).unwrap();
        assert!(ledger.current(pending));
        assert!(reserve_with_permit(&mut ledger, OWNER, LIST, &query(), || None).is_none());
        assert!(!ledger.current(pending));
        let reply = json!({"path":"new.txt","oldContent":"old","newContent":"new","hunks":[]});
        assert!(!ledger.accept(pending, FILE, &p, &reply));
        assert!(ledger.reserve(OWNER, FILE, &p).is_none());
    }

    #[test]
    fn superseded_list_cannot_replace_the_staged_rename_grant() {
        let mut ledger = Ledger::default();
        let first = ledger.reserve(OWNER, LIST, &query()).unwrap();
        let latest = ledger.reserve(OWNER, LIST, &query()).unwrap();
        let mut stale = listing();
        stale["unstaged"] = stale["staged"].clone();
        stale["staged"] = json!([]);
        assert!(!ledger.accept(first, LIST, &query(), &stale));
        assert!(ledger.accept(latest, LIST, &query(), &listing()));
        for p in [
            selection("unstaged", "new.txt"),
            selection("staged", "old.txt"),
            selection("unstaged", "old.txt"),
            selection("staged", "./new.txt"),
        ] {
            assert!(ledger.reserve(OWNER, FILE, &p).is_none());
        }
        let p = selection("staged", "new.txt");
        assert!(ledger.reserve(OWNER, FILE, &p).is_some());
    }
}
