//! Private, synthetic fixture protocol. Neither page keys nor renderer input
//! are filesystem operands. The build embeds the very same manifest as Node.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    path::Path,
    process::Command,
    sync::{LazyLock, OnceLock},
};

pub(crate) const ENABLE: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_KNOWLEDGE";
pub(crate) const SMOKE: &str = "HARNESS_TAURI_DEV_SHELL_KNOWLEDGE_SMOKE";
pub(crate) const DISCOVER: &str = "__harness:fixtureKnowledgeEnabled";
pub(crate) const SEARCH: &str = "knowledge:search";
const HISTORY: &str = "knowledge:history";
pub(crate) const DISCOVER_REJECTION: &str = "__harness:fixtureKnowledgeRejectionEnabled";
pub(crate) const DISCOVER_APPROVAL: &str = "__harness:fixtureKnowledgeApprovalEnabled";
pub(crate) const ACCEPT: &str = "knowledge:acceptProposal";
pub(crate) const ACCEPTED_COMMIT: &str = "c23a000000000000000000000000000000000001";
pub(crate) const REJECT: &str = "knowledge:rejectProposal";
pub(crate) const PROPOSALS: &str = "knowledge:listProposals";
pub(crate) const ROUTES: [&str; 6] = [
    "knowledge:config",
    "knowledge:listPages",
    "knowledge:getPage",
    SEARCH,
    HISTORY,
    PROPOSALS,
];

type Page = [String; 4];
static PAGES: LazyLock<Vec<Page>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../../src/main/tauri/devShellKnowledgePages.json"
    ))
    .expect("invalid embedded synthetic Knowledge fixture")
});
static DIGEST: LazyLock<String> = LazyLock::new(|| {
    format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&*PAGES).expect("synthetic manifest"))
    )
});

// Validate the embedded fixture once. Each untrusted sidecar response must
// then match the complete ordered array for its route, including nested keys.
static ACTIVITY: LazyLock<Option<Value>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../../src/main/tauri/devShellKnowledgeActivity.json"
    ))
    .ok()
    .filter(valid_activity)
});

fn activity_label(value: &Value) -> bool {
    value.as_str().is_some_and(|s| {
        s.len() <= 128
            && s.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b" ,.-".contains(&b))
    })
}

fn valid_activity(value: &Value) -> bool {
    let history = &value["history"];
    let proposals = &value["proposals"];
    if !value.as_object().is_some_and(|o| o.len() == 2)
        || ![history, proposals].iter().all(|rows| {
            rows.as_array().is_some_and(|a| a.len() == 2)
                && serde_json::to_vec(rows).is_ok_and(|bytes| bytes.len() <= 8192)
        })
    {
        return false;
    }
    let dates = [
        &history[1]["timestamp"],
        &history[0]["timestamp"],
        &proposals[1]["createdAt"],
        &proposals[0]["createdAt"],
    ];
    let mut previous = 0;
    for date in dates {
        let Some(ms @ 1_000_000_000_000..=9_999_999_999_999) = date.as_u64() else {
            return false;
        };
        if ms <= previous {
            return false;
        }
        previous = ms;
    }
    let mut prefixes = HashSet::new();
    for entry in [&history[0], &history[1]] {
        let Some(commit) = entry["commit"].as_str() else {
            return false;
        };
        if !entry.as_object().is_some_and(|o| o.len() == 4)
            || commit.len() != 40
            || !commit
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            || !prefixes.insert(&commit[..7])
            || !activity_label(&entry["author"])
            || !activity_label(&entry["subject"])
        {
            return false;
        }
    }
    for (item, id) in [
        (&proposals[0], "sample-queue"),
        (&proposals[1], "sample-retry"),
    ] {
        if !item.as_object().is_some_and(|o| o.len() == 8)
            || item["id"] != id
            || item["projectId"] != "dev-project"
            || item["baseWikiCommit"] != history[0]["commit"]
            || !activity_label(&item["title"])
            || !activity_label(&item["summary"])
            || item["status"] != "pending_review"
        {
            return false;
        }
    }
    let update = &proposals[0]["operations"];
    let content = &update[0]["content"];
    activity_label(content)
        && *update == json!([{"op":"update","path":"guides/queue.md","content":content}])
        && proposals[1]["operations"]
            == json!([{"op":"move","from":"guides/retry.md","to":"guides/retries.md"}])
}

// The supervised Node process itself has to observe a policy denial
// before it can consume the bootstrap. A refused connection is insufficient.
pub(crate) fn offline_command(node: &Path) -> Command {
    let mut command = Command::new("/usr/bin/sandbox-exec");
    command
        .args(["-p", "(version 1)(allow default)(deny network-outbound)"])
        .arg(node);
    require_offline(command)
}

// The paired workflow already has a stricter inherited sandbox, including
// a ban on launching sandbox-exec. Verify denial in Node on both paths.
pub(crate) fn require_offline(mut command: Command) -> Command {
    command.arg("--import").arg(concat!(
        "data:text/javascript,import net from 'node:net';",
        "await new Promise(resolve=>net.connect(9,'127.0.0.1')",
        ".once('connect',()=>process.exit(1))",
        ".once('error',err=>err.code==='EPERM'?resolve():process.exit(1)));"
    ));
    command
}

fn page(path: &Value) -> Option<&'static Page> {
    let key = path.as_str()?;
    PAGES.iter().find(|entry| entry[1] == key)
}

fn valid_limit(limit: &Value) -> bool {
    limit.as_u64().is_some_and(|n| (1..=100).contains(&n))
}

pub(crate) fn valid_request(route: &str, request: &Value) -> bool {
    let Some(object) = request.as_object() else {
        return false;
    };
    if request["projectId"] != "dev-project" {
        return false;
    }
    match route {
        "knowledge:config" | "knowledge:listPages" | HISTORY | PROPOSALS => object.len() == 1,
        "knowledge:getPage" => object.len() == 2 && page(&request["path"]).is_some(),
        SEARCH => {
            request["query"]
                .as_str()
                .is_some_and(|text| text.encode_utf16().count() <= 512)
                && (object.len() == 2 || (object.len() == 3 && valid_limit(&request["limit"])))
        }
        _ => false,
    }
}

pub(crate) fn valid_acceptance(request: &Value) -> bool {
    *request == json!({"projectId":"dev-project","proposalId":"sample-queue"})
}

fn valid_reason(reason: &str) -> bool {
    reason.len() <= 256
        && !reason
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
}

pub(crate) fn valid_rejection(request: &Value) -> bool {
    let Some(fields) = request.as_object() else {
        return false;
    };
    request["projectId"] == "dev-project"
        && matches!(
            request["proposalId"].as_str(),
            Some("sample-queue" | "sample-retry")
        )
        && (fields.len() == 2
            || (fields.len() == 3 && request["reason"].as_str().is_some_and(valid_reason)))
}

// Rebuild the only permitted delta from the immutable base. This rejects extra
// fields and forged nested operations even when a decision itself looks valid.
fn valid_rejected_row(base: &Value, row: &Value) -> bool {
    let Some(time) = row["reviewedAt"].as_u64() else {
        return false;
    };
    if time < base["createdAt"].as_u64().unwrap_or(u64::MAX) || time > 9_999_999_999_999 {
        return false;
    }
    let mut expected = base.clone();
    expected["status"] = json!("rejected");
    expected["reviewedAt"] = json!(time);
    if let Some(value) = row.get("rejectionReason") {
        let Some(text) = value.as_str() else {
            return false;
        };
        if text.is_empty() || text.trim_matches(' ') != text || !valid_reason(text) {
            return false;
        }
        expected["rejectionReason"] = value.clone();
    }
    *row == expected
}

pub(crate) fn project_decisions(
    route: &str,
    request: &Value,
    response: Value,
) -> Option<Projection> {
    let original = ACTIVITY.as_ref()?["proposals"].as_array()?;
    let valid = match route {
        REJECT if valid_rejection(request) => {
            let base = original
                .iter()
                .find(|item| item["id"] == request["proposalId"])?;
            let reason = request["reason"]
                .as_str()
                .map(|v| v.trim_matches(' '))
                .filter(|v| !v.is_empty());
            valid_rejected_row(base, &response) && response["rejectionReason"].as_str() == reason
        }
        PROPOSALS if valid_request(route, request) => {
            let rows = response.as_array()?;
            rows.len() == original.len()
                && serde_json::to_vec(&response).ok()?.len() <= 8192
                && original
                    .iter()
                    .zip(rows)
                    .all(|(base, row)| row == base || valid_rejected_row(base, row))
        }
        _ => false,
    };
    valid.then_some(Projection::Public(response))
}

fn summary([id, path, title, _]: &Page) -> Value {
    json!({"id":id,"path":path,"title":title,"type":"Note","status":"canonical","tags":[]})
}

fn valid_search(request: &Value, response: &Value, pages: &[Page], digest: &str) -> bool {
    let Some(rows) = response["results"].as_array() else {
        return false;
    };
    if !response.as_object().is_some_and(|object| object.len() == 3)
        || response["corpusDigest"].as_str() != Some(digest)
        || !response["rustSearchCount"].as_u64().is_some_and(|n| n > 0)
        || rows.len() > pages.len()
        || rows.len() as u64 > request["limit"].as_u64().unwrap_or(100)
    {
        return false;
    }
    let mut seen = HashSet::new();
    let mut previous_score = 256; // İ can supply both a letter and a separator after lowercasing
    rows.iter().all(|row| {
        let Some([id, path, title, body]) = pages.iter().find(|entry| row["path"] == entry[1])
        else {
            return false;
        };
        let Some(score) = row["score"].as_u64() else {
            return false;
        };
        if !(1..=previous_score).contains(&score) || !seen.insert(path) {
            return false;
        }
        previous_score = score;
        row.as_object().is_some_and(|object| object.len() == 6)
            && row["pageId"] == *id
            && row["title"] == *title
            && row["status"] == "canonical"
            && row["snippet"]
                .as_str()
                .is_some_and(|s| s.encode_utf16().count() <= 240 && body.contains(s))
    })
}

fn valid_page(entry: &Page, response: &Value) -> bool {
    let mut expected = summary(entry);
    expected["content"] = json!(entry[3]);
    expected["body"] = json!(entry[3]);
    expected["frontmatter"] = json!({});
    *response == expected && serde_json::to_vec(response).is_ok_and(|bytes| bytes.len() <= 8192)
}

// The only alternate corpus comes from the embedded operation. A private
// revision selects the complete snapshot, never an arbitrary content patch.
static APPROVED: LazyLock<Option<(Vec<Page>, String)>> = LazyLock::new(|| {
    let seed = ACTIVITY.as_ref()?;
    let mut pages = PAGES.clone();
    let queue = pages.get_mut(1)?;
    let update = seed["proposals"][0]["operations"][0]["content"].as_str()?;
    if *queue
        != [
            "queue",
            "guides/queue.md",
            "Queue basics",
            "Queue jobs use a local cache.",
        ]
        || update != "Queue jobs refresh expired entries on the next request."
        || seed["history"][0]["commit"] != "a17cbea31ce1023a456789abcdef0123456789ab"
    {
        return None;
    }
    queue[3] = update.to_owned();
    let digest = format!("{:x}", Sha256::digest(serde_json::to_vec(&pages).ok()?));
    Some((pages, digest))
});

/// A decision is terminal within this launch. Retain its status and time
/// over sidecar restart, even if first learned via a read after a lost reply.
pub(crate) fn project_approval(
    route: &str,
    request: &Value,
    mut response: Value,
    observed: &OnceLock<Value>,
) -> Option<Projection> {
    if route == "knowledge:config"
        || (route == SEARCH && response == json!({"disabled":true,"results":[]}))
    {
        return project_response(route, request, response);
    }
    let seed = ACTIVITY.as_ref()?;
    let proposals = &seed["proposals"];
    if response.as_object()?.len() != 2 {
        return None;
    }
    let mut value = response.get_mut("value")?.take();
    let revision = response.get("revision")?;
    let status = revision["status"].as_str()?;
    let mut queue = proposals[0].clone();
    match status {
        "pending_review" if *revision == json!({"status":"pending_review"}) => {}
        "accepted" | "rejected" => {
            let time = revision["reviewedAt"].as_u64()?;
            if revision.as_object()?.len() != 2
                || time < queue["createdAt"].as_u64()?
                || time > 9_999_999_999_999
            {
                return None;
            }
            queue["status"] = json!(status);
            queue["reviewedAt"] = json!(time);
            if status == "accepted" {
                queue["acceptedCommit"] = json!(ACCEPTED_COMMIT);
            }
        }
        _ => return None,
    }
    let accepted = status == "accepted";
    let same_queue = |row: &Value| {
        if status == "rejected" {
            row["reviewedAt"] == queue["reviewedAt"] && valid_rejected_row(&proposals[0], row)
        } else {
            *row == queue
        }
    };
    let projection = match route {
        ACCEPT if valid_acceptance(request) && accepted && value == queue => {
            Projection::Public(value)
        }
        REJECT
            if request["proposalId"] != "sample-queue"
                || (status == "rejected" && same_queue(&value)) =>
        {
            project_decisions(route, request, value)?
        }
        PROPOSALS
            if value.as_array()?.len() == 2
                && same_queue(&value[0])
                && (value[1] == proposals[1] || valid_rejected_row(&proposals[1], &value[1])) =>
        {
            Projection::Public(value)
        }
        HISTORY if accepted => {
            let mut rows = seed["history"].as_array()?.clone();
            rows.insert(0,json!({"commit":ACCEPTED_COMMIT,"timestamp":revision["reviewedAt"],"subject":"Clarify cache lifetime","author":"Sample Reviewer"}));
            if value != Value::Array(rows) {
                return None;
            }
            Projection::Public(value)
        }
        "knowledge:getPage" if accepted => {
            let (pages, _) = APPROVED.as_ref()?;
            let entry = pages.iter().find(|entry| request["path"] == entry[1])?;
            if !valid_page(entry, &value) {
                return None;
            }
            Projection::Public(value)
        }
        SEARCH => {
            let (pages, digest) = if accepted {
                let (pages, digest) = APPROVED.as_ref()?;
                (pages, digest)
            } else {
                (&*PAGES, &*DIGEST)
            };
            if !valid_search(request, &value, pages, digest) {
                return None;
            }
            Projection::NativeSearch(value["results"].take())
        }
        "knowledge:listPages" | HISTORY | "knowledge:getPage" => {
            project_response(route, request, value)?
        }
        _ => return None,
    };
    // Record only validated results. Reject delayed replies from the old view.
    if status == "pending_review" {
        if observed.get().is_some() {
            return None;
        }
    } else if observed.get_or_init(|| revision.clone()) != revision {
        return None;
    }
    Some(projection)
}

/// Disabled and no-match both reach the WebView as [], but only a validated
/// native receipt counts towards the execution proof.
#[derive(Debug, PartialEq)]
pub(crate) enum Projection {
    Public(Value),
    NativeSearch(Value),
}

/// The private proof fields must never be forwarded to the WebView.
pub(crate) fn project_response(
    route: &str,
    request: &Value,
    mut response: Value,
) -> Option<Projection> {
    let valid = match route {
        HISTORY => response == ACTIVITY.as_ref()?["history"],
        PROPOSALS => response == ACTIVITY.as_ref()?["proposals"],
        "knowledge:config" => {
            let enabled = response["enabled"].as_bool()?;
            let search = &response["search"];
            let search_enabled = search["enabled"].as_bool()?;
            let provider = search["provider"].as_str()?;
            let limit = &search["maxResults"];
            matches!(provider, "basic" | "none")
                && valid_limit(limit)
                && response
                    == json!({
                        "enabled":enabled,"storage":"local","proposalMode":"review_required",
                        "injectContext":false,"extractAfterTurn":false,
                        "search":{"enabled":search_enabled,"provider":provider,"maxResults":limit,"rerank":false},
                        "format":{"name":"okf","version":"0.1"}
                    })
        }
        "knowledge:listPages" => response.as_array().is_some_and(|rows| {
            rows.len() <= 32
                && rows.len() == PAGES.len()
                && rows
                    .iter()
                    .zip(PAGES.iter())
                    .all(|(row, entry)| *row == summary(entry))
        }),
        "knowledge:getPage" => valid_page(page(&request["path"])?, &response),
        SEARCH if response == json!({"disabled":true,"results":[]}) => {
            return Some(Projection::Public(response["results"].take()));
        }
        SEARCH if valid_search(request, &response, &PAGES, &DIGEST) => {
            return Some(Projection::NativeSearch(response["results"].take()));
        }
        _ => false,
    };
    valid.then_some(Projection::Public(response))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn approval_requires_exact_request_and_committed_queue_revision() {
        let request = json!({"projectId":"dev-project","proposalId":"sample-queue"});
        assert!(valid_acceptance(&request));
        assert!(!valid_request(ACCEPT, &request));
        for invalid in [
            json!({"projectId":"dev-project","proposalId":"sample-retry"}),
            json!({"projectId":"other","proposalId":"sample-queue"}),
            json!({"projectId":"dev-project","proposalId":"sample-queue","reason":""}),
            json!({"projectId":"dev-project","proposalId":"sample-queue","baseWikiCommit":"x"}),
        ] {
            assert!(!valid_acceptance(&invalid));
        }
        let observed = OnceLock::new();
        let time = 1_800_000_000_000_u64;
        let revision = json!({"status":"accepted","reviewedAt":time});
        let original = &ACTIVITY.as_ref().unwrap()["proposals"];
        let mut rows = original.clone();
        rows[0]["status"] = json!("accepted");
        rows[0]["reviewedAt"] = json!(time);
        rows[0]["acceptedCommit"] = json!("c23a000000000000000000000000000000000001");
        let wrapped = |value: &Value| json!({"value":value,"revision":revision});
        let accept = |value: &Value| project_approval(ACCEPT, &request, wrapped(value), &observed);
        for (key, value) in [
            ("acceptedCommit", json!("invalid")),
            ("reviewedAt", json!(time + 1)),
            ("operations", json!([])),
            ("rejectionReason", json!(null)),
        ] {
            let mut row = rows[0].clone();
            row[key] = value;
            assert!(accept(&row).is_none());
        }
        assert!(observed.get().is_none());
        assert_eq!(accept(&rows[0]), Some(Projection::Public(rows[0].clone())));
        let list = json!({"projectId":"dev-project"});
        assert!(project_decisions(PROPOSALS, &list, rows.clone()).is_none());
        assert!(project_response(PROPOSALS, &list, wrapped(&rows)).is_none());
        assert!(project_approval(PROPOSALS, &list, wrapped(&rows), &observed).is_some());
        rows.as_array_mut().unwrap().reverse();
        assert!(project_approval(PROPOSALS, &list, wrapped(&rows), &observed).is_none());
        let stale = json!({"revision":{"status":"pending_review"},"value":original});
        assert!(project_approval(PROPOSALS, &list, stale.clone(), &OnceLock::new()).is_some());
        assert!(project_approval(PROPOSALS, &list, stale, &observed).is_none());
    }

    #[test]
    fn private_revision_binds_history_body_search_and_recovery() {
        let time = 1_800_000_000_000_u64;
        let observed = OnceLock::new();
        let scope = json!({"projectId":"dev-project"});
        let read = |route: &str, request: &Value, value: &Value| {
            project_approval(
                route,
                request,
                json!({"revision":{"status":"accepted","reviewedAt":time},"value":value}),
                &observed,
            )
        };
        let mut history = ACTIVITY.as_ref().unwrap()["history"].clone();
        assert!(read(HISTORY, &scope, &history).is_none());
        history.as_array_mut().unwrap().insert(0,json!({"timestamp":time,"commit":ACCEPTED_COMMIT,"subject":"Clarify cache lifetime","author":"Sample Reviewer"}));
        assert_eq!(
            read(HISTORY, &scope, &history),
            Some(Projection::Public(history.clone()))
        );
        history[0]["timestamp"] = json!(time + 1);
        assert!(read(HISTORY, &scope, &history).is_none());
        let (pages, digest) = APPROVED.as_ref().unwrap();
        let queue = &pages[1];
        let get = json!({"projectId":"dev-project","path":queue[1]});
        let mut page = summary(queue);
        page["frontmatter"] = json!({});
        page["content"] = json!(queue[3]);
        page["body"] = json!(queue[3]);
        assert_eq!(
            read("knowledge:getPage", &get, &page),
            Some(Projection::Public(page.clone()))
        );
        page["body"] = json!(PAGES[1][3]);
        assert!(read("knowledge:getPage", &get, &page).is_none());
        let query = json!({"projectId":"dev-project","query":"refresh"});
        let mut search = json!({"results":[{"pageId":queue[0],"path":queue[1],"title":queue[2],"status":"canonical","snippet":queue[3],"score":1}],"corpusDigest":digest,"rustSearchCount":1});
        assert_eq!(
            read(SEARCH, &query, &search),
            Some(Projection::NativeSearch(search["results"].clone()))
        );
        assert!(project_response(SEARCH, &query, search.clone()).is_none());
        search["corpusDigest"] = json!(*DIGEST);
        assert!(read(SEARCH, &query, &search).is_none());
        search["corpusDigest"] = json!(digest);
        search["results"][0]["snippet"] = json!(PAGES[1][3]);
        assert!(read(SEARCH, &query, &search).is_none());
    }

    #[test]
    fn rejection_is_separate_from_readonly_and_has_exact_selectors() {
        let mut request = json!({"projectId":"dev-project","proposalId":"sample-retry"});
        assert!(!ROUTES.contains(&REJECT));
        assert!(!valid_request(REJECT, &request));
        assert!(valid_rejection(&request));
        request["reason"] = json!("😀".repeat(64));
        assert!(valid_rejection(&request));
        for reason in [
            Value::Null,
            json!(1),
            json!("😀".repeat(65)),
            json!("x\n"),
            json!("a\u{2028}"),
            json!("\u{85}"),
        ] {
            request["reason"] = reason;
            assert!(!valid_rejection(&request));
        }
        for invalid in [
            json!({"projectId":"other","proposalId":"sample-retry"}),
            json!({"projectId":"dev-project","proposalId":"unknown"}),
            json!({"projectId":"dev-project","proposalId":"sample-queue","extra":true}),
        ] {
            assert!(!valid_rejection(&invalid));
        }
    }

    #[test]
    fn rejection_only_allows_matching_exact_decision_metadata() {
        let list = json!({"projectId":"dev-project"});
        let request =
            json!({"projectId":"dev-project","proposalId":"sample-queue","reason":"  Test  "});
        let mut rows = ACTIVITY.as_ref().unwrap()["proposals"].clone();
        rows[0]["status"] = json!("rejected");
        rows[0]["reviewedAt"] = json!(1_800_000_000_000u64);
        rows[0]["rejectionReason"] = json!("Test");
        assert!(project_response(PROPOSALS, &list, rows.clone()).is_none());
        assert!(project_decisions(PROPOSALS, &list, rows.clone()).is_some());
        assert!(project_decisions(REJECT, &request, rows[0].clone()).is_some());
        assert!(project_decisions(REJECT, &request, rows[1].clone()).is_none());
        for (field, value) in [
            ("reviewedAt", json!(0)),
            ("status", json!("accepted")),
            ("operations", json!([])),
            ("rejectionReason", json!(" Test ")),
            ("extra", json!(true)),
        ] {
            let mut forged = rows.clone();
            forged[0][field] = value;
            assert!(project_decisions(PROPOSALS, &list, forged.clone()).is_none());
            assert!(project_decisions(REJECT, &request, forged[0].clone()).is_none());
        }
        rows[0]["rejectionReason"] = json!("different");
        assert!(project_decisions(REJECT, &request, rows[0].clone()).is_none());
        rows.as_array_mut().unwrap().reverse();
        assert!(project_decisions(PROPOSALS, &list, rows).is_none());
    }

    #[test]
    fn only_seeded_exact_reads_are_admitted() {
        let scope = json!({"projectId":"dev-project"});
        for route in [
            "knowledge:config",
            "knowledge:listPages",
            HISTORY,
            PROPOSALS,
        ] {
            assert!(valid_request(route, &scope));
            assert!(!valid_request(route, &json!({"projectId":"other"})));
            assert!(!valid_request(
                route,
                &json!({"projectId":"dev-project","root":"tmp"})
            ));
        }
        for route in [
            "knowledge:initialize",
            "knowledge:createProposal",
            "knowledge:acceptProposal",
            "knowledge:rejectProposal",
            "knowledge:changed",
        ] {
            assert!(!valid_request(route, &scope));
        }
        for path in [
            "guides/unknown.md",
            "../guides/cache.md",
            "/guides/cache.md",
            "guides//cache.md",
            "file:///a.md",
        ] {
            assert!(!valid_request(
                "knowledge:getPage",
                &json!({"projectId":"dev-project","path":path})
            ));
        }
        for entry in PAGES.iter() {
            assert!(valid_request(
                "knowledge:getPage",
                &json!({"projectId":"dev-project","path":entry[1]})
            ));
        }
        let mut query = json!({"projectId":"dev-project","query":"😀".repeat(256)});
        assert!(valid_request(SEARCH, &query));
        for limit in [json!(1), json!(100)] {
            query["limit"] = limit;
            assert!(valid_request(SEARCH, &query));
        }
        for limit in [json!(null), json!("1"), json!(0), json!(1.25), json!(101)] {
            query["limit"] = limit;
            assert!(!valid_request(SEARCH, &query));
        }
        query["limit"] = json!(1);
        query["query"] = json!("😀".repeat(257));
        assert!(!valid_request(SEARCH, &query));
        query["query"] = json!("");
        query["provider"] = json!("qmd");
        assert!(!valid_request(SEARCH, &query));
    }

    #[test]
    fn activity_requires_an_exact_public_fixture_for_the_requested_view() {
        let request = json!({"projectId":"dev-project"});
        let fixture = ACTIVITY.as_ref().unwrap();
        for (route, key, other) in [
            (HISTORY, "history", PROPOSALS),
            (PROPOSALS, "proposals", HISTORY),
        ] {
            let rows = &fixture[key];
            assert_eq!(
                project_response(route, &request, rows.clone()),
                Some(Projection::Public(rows.clone()))
            );
            assert!(project_response(other, &request, rows.clone()).is_none());
            let mut extra = rows.clone();
            extra[0]["extra"] = json!(true);
            for invalid in [
                extra,
                json!([rows[0]]),
                json!([rows[1], rows[0]]),
                json!([rows[0], rows[0]]),
                json!({"results":rows,"rustSearchCount":1}),
                json!({"disabled":true,"results":[]}),
            ] {
                assert!(project_response(route, &request, invalid).is_none());
            }
        }
        for (field, value) in [
            ("/history/1/timestamp", json!(0)),
            ("/history/1/commit", fixture["history"][0]["commit"].clone()),
            ("/history/0/subject", json!("x".repeat(8193))),
            ("/history/0/author", json!("https://invalid")),
            ("/proposals/0/id", json!("sample-retry")),
            (
                "/proposals/0/createdAt",
                fixture["history"][1]["timestamp"].clone(),
            ),
            (
                "/proposals/0/baseWikiCommit",
                fixture["history"][1]["commit"].clone(),
            ),
            ("/proposals/0/projectId", json!("other")),
            ("/proposals/0/status", json!("accepted")),
            ("/proposals/1/operations/0/to", json!("../other.md")),
            ("/proposals/0/operations/0/content", json!("<tag>")),
            (
                "/proposals/0/operations/0",
                json!({"op":"update","path":"guides/queue.md","content":"Safe","extra":true}),
            ),
        ] {
            let mut forged = fixture.clone();
            *forged.pointer_mut(field).unwrap() = value;
            assert!(!valid_activity(&forged));
        }
        let mut altered = fixture["proposals"].clone();
        altered[0]["operations"][0]["content"] = json!("Other valid text");
        assert!(project_response(PROPOSALS, &request, altered).is_none());
    }

    #[test]
    fn admits_only_the_requested_page() {
        let request = json!({"projectId":"dev-project","path":"guides/cache.md"});
        let mut response = summary(&PAGES[0]);
        response["body"] = json!(PAGES[0][3]);
        response["content"] = response["body"].clone();
        response["frontmatter"] = json!({});
        assert!(project_response("knowledge:getPage", &request, response.clone()).is_some());
        assert!(project_response(
            "knowledge:getPage",
            &json!({"path":"guides/retry.md"}),
            response.clone()
        )
        .is_none());
        response["body"] = json!("external");
        assert!(project_response("knowledge:getPage", &request, response).is_none());
    }

    #[test]
    fn config_exposes_only_the_four_bounded_preferences() {
        let request = json!({"projectId":"dev-project"});
        let mut config = json!({
            "enabled":true,"storage":"local","proposalMode":"review_required",
            "injectContext":false,"extractAfterTurn":false,
            "search":{"enabled":true,"provider":"basic","maxResults":12,"rerank":false},
            "format":{"name":"okf","version":"0.1"}
        });
        for enabled in [true, false] {
            for search in [true, false] {
                for provider in ["basic", "none"] {
                    config["enabled"] = json!(enabled);
                    config["search"]["enabled"] = json!(search);
                    config["search"]["provider"] = json!(provider);
                    assert_eq!(
                        project_response("knowledge:config", &request, config.clone()),
                        Some(Projection::Public(config.clone()))
                    );
                }
            }
        }
        for (pointer, value) in [
            ("/enabled", json!("true")),
            ("/storage", json!("github")),
            ("/injectContext", json!(true)),
            ("/extractAfterTurn", json!(true)),
            ("/search/enabled", json!(1)),
            ("/search/provider", json!("qmd")),
            ("/search/rerank", json!(true)),
            ("/search/maxResults", json!(0)),
            ("/search/maxResults", json!(101)),
            ("/search/maxResults", json!(1.5)),
            ("/format/version", json!("0.2")),
        ] {
            let mut invalid = config.clone();
            *invalid.pointer_mut(pointer).unwrap() = value;
            assert!(project_response("knowledge:config", &request, invalid).is_none());
        }
        config["search"]["extra"] = json!(null);
        assert!(project_response("knowledge:config", &request, config).is_none());
    }

    #[test]
    fn disabled_search_is_exact_and_distinct_from_native_no_match() {
        let request = json!({"projectId":"dev-project","query":"cache","limit":1});
        let disabled = json!({"disabled":true,"results":[]});
        let empty = json!({"corpusDigest":*DIGEST,"rustSearchCount":1,"results":[]});
        assert_eq!(
            project_response(SEARCH, &request, disabled),
            Some(Projection::Public(json!([])))
        );
        assert_eq!(
            project_response(SEARCH, &request, empty),
            Some(Projection::NativeSearch(json!([])))
        );
        for malformed in [
            json!([]),
            json!({"results":[]}),
            json!({"disabled":false,"results":[]}),
            json!({"disabled":"true","results":[]}),
            json!({"disabled":true,"results":[{}]}),
            json!({"disabled":true,"results":[],"extra":null}),
            json!({"disabled":true,"results":[],"rustSearchCount":1}),
            json!({"disabled":true,"results":[],"rustSearchCount":1,"corpusDigest":*DIGEST}),
        ] {
            assert!(project_response(SEARCH, &request, malformed).is_none());
        }
    }

    #[test]
    fn private_receipts_are_required_and_never_projected() {
        let request = json!({"projectId":"dev-project","query":"cache","limit":1});
        let result = json!({"pageId":"cache","path":"guides/cache.md","title":"Cache basics","snippet":"Cache","status":"canonical","score":1});
        let response = json!({"corpusDigest":*DIGEST,"rustSearchCount":1,"results":[result]});
        assert_eq!(
            project_response(SEARCH, &request, response.clone()),
            Some(Projection::NativeSearch(json!([result])))
        );
        let mut expanded = response.clone();
        expanded["results"][0]["score"] = json!(256);
        assert!(project_response(
            SEARCH,
            &json!({"projectId":"dev-project","query":"mİ".repeat(256)}),
            expanded.clone()
        )
        .is_some());
        expanded["results"][0]["score"] = json!(257);
        assert!(project_response(SEARCH, &request, expanded).is_none());
        for (field, value) in [
            ("corpusDigest", json!("0".repeat(64))),
            ("rustSearchCount", json!(0)),
            ("results", json!([result, result])),
            ("extra", json!(null)),
        ] {
            let mut malformed = response.clone();
            malformed[field] = value;
            assert_eq!(project_response(SEARCH, &request, malformed), None);
        }
        for (field, value) in [
            ("score", json!(0)),
            ("snippet", json!("https://example.invalid")),
            ("path", json!("../cache.md")),
            ("extra", json!(false)),
        ] {
            let mut malformed = response.clone();
            malformed["results"][0][field] = value;
            assert_eq!(project_response(SEARCH, &request, malformed), None);
        }
        let rows = Value::Array(PAGES.iter().map(summary).collect());
        assert!(project_response("knowledge:listPages", &request, rows.clone()).is_some());
        let mut forged = rows;
        forged[0]["body"] = json!("extra");
        assert!(project_response("knowledge:listPages", &request, forged).is_none());
    }
}
