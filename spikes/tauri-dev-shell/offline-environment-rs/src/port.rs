// Independent editor projections alongside the exact admission and snapshot
// validators. No paths, persistence, real credentials or application state.
use serde_json::{json, Value};
include!("validator.rs");

const NAMES: [&str; 5] = ["", "A", "B", "C", "D"];
const VALUES: [&str; 4] = ["", "one", "two", "three"];
const ARGUMENTS: [&str; 4] = ["", "one two", "two", "three"];

#[derive(Default)]
struct Rows {
    ordered: Vec<[usize; 2]>,
    duplicates: Vec<usize>,
}

impl Rows {
    fn parse(input: &Value) -> Option<Self> {
        let rows = input.as_array()?;
        if rows.len() > MAX_ROWS {
            return None;
        }
        let mut result = Self::default();
        for pair in rows {
            let [key, value] = pair.as_array()?.as_slice() else {
                return None;
            };
            let key = key.as_u64()? as usize;
            let value = value.as_u64()? as usize;
            if key > MAX_ROWS || !(1..VALUES.len()).contains(&value) {
                return None;
            }
            if key == 0 {
                continue;
            }
            if let Some(row) = result.ordered.iter_mut().find(|row| row[0] == key) {
                row[1] = value;
                if !result.duplicates.contains(&key) {
                    result.duplicates.push(key);
                }
            } else {
                result.ordered.push([key, value]);
            }
        }
        Some(result)
    }

    fn live(&self) -> impl Iterator<Item = [&'static str; 2]> + '_ {
        self.ordered
            .iter()
            .map(|&[key, value]| [NAMES[key], VALUES[value]])
    }
}

fn draft(input: &Value) -> Option<Value> {
    if !diff::exact(input, &["kind", "env", "mcp"]) {
        return None;
    }
    let env = Rows::parse(&input["env"])?;
    let servers = input["mcp"].as_array()?;
    if servers.len() > MAX_SERVERS {
        return None;
    }
    let mut configs = Vec::new();
    let mut normalized = Vec::new();
    let mut duplicates = Vec::new();
    for item in servers {
        let nested = Rows::parse(&item["env"])?;
        let mut server = item.clone();
        server["env"] = json!(nested.ordered);
        if !valid_mcp(&json!([server])) {
            return None;
        }
        let mut config = json!({"name":format!("S{}",server["server"]), "command":"inert"});
        let args = server["args"].as_array()?;
        if !args.is_empty() {
            config["args"] = args
                .iter()
                .map(|arg| Some(json!(ARGUMENTS[arg.as_u64()? as usize])))
                .collect::<Option<Value>>()?;
        }
        if !nested.ordered.is_empty() {
            let mut values = json!({});
            for [name, value] in nested.live() {
                values[name] = json!(value);
            }
            config["env"] = values;
        }
        configs.push(config);
        normalized.push(server);
        duplicates.push(nested.duplicates);
    }
    let blocked = duplicates.iter().any(|keys| !keys.is_empty());
    Some(json!({
        "env":env.ordered,
        "live":env.live().collect::<Vec<_>>(),
        "duplicates":duplicates,
        "configs":(!blocked).then_some(configs),
        "mcp":(!blocked).then_some(normalized)
    }))
}

fn reveal(input: &Value) -> Option<Value> {
    if !diff::exact(input, &["kind", "current", "target"]) {
        return None;
    }
    let current = &input["current"];
    let target = &input["target"];
    for row in [current, target] {
        if !row.is_null() && !matches!(row.as_u64(), Some(1..=12)) {
            return None;
        }
    }
    Some(if current == target {
        Value::Null
    } else {
        target.clone()
    })
}

fn snapshot(state: &Value) -> Option<Snapshot> {
    if !diff::exact(state, &["revision", "env", "mcp"]) {
        return None;
    }
    let mut wire = state.clone();
    wire["version"] = json!(1);
    wire["pending"] = json!(false);
    wire["token"] = json!("0".repeat(32));
    Snapshot::parse(&wire)
}

fn successor(before: &Snapshot, after: &Snapshot) -> bool {
    if after.revision != before.revision + 1 {
        return false;
    }
    match (after.env != before.env, after.mcp != before.mcp) {
        (true, true) => after.env == json!([]) && after.mcp == json!([]),
        (env, mcp) => env || mcp,
    }
}

fn decide(
    input: &Value,
    before: &Snapshot,
    pending: Option<&Snapshot>,
    request: &Value,
) -> Option<Value> {
    let action = Action::parse(request)?;
    let mut reply = json!({"state":input["state"]});
    if action == Action::Read {
        return Some(reply);
    }
    if request["revision"] != before.revision || before.revision >= MAX_REVISION {
        return None;
    }
    if action == Action::Prepare {
        if pending.is_some() {
            return None;
        }
        let next = before.prepare(request)?;
        reply["pending"] = json!({"revision":next.revision,"env":next.env,"mcp":next.mcp});
    } else {
        if !successor(before, pending?) {
            return None;
        }
        if action == Action::Commit {
            reply["state"] = input["pending"].clone();
        }
    }
    Some(reply)
}

fn transition(input: &Value) -> Option<Value> {
    if !diff::exact(input, &["kind", "state", "pending", "request"]) {
        return None;
    }
    let before = snapshot(&input["state"])?;
    let pending = if input["pending"].is_null() {
        None
    } else {
        Some(snapshot(&input["pending"])?)
    };
    let mut request = input["request"].clone();
    if request.as_object()?.contains_key("token") {
        return None;
    }
    if request["action"] != "read" {
        request["token"] = json!("0".repeat(32));
    }
    // Null is a refusal by the policy. An invalid replay envelope returns ''.
    Some(decide(input, &before, pending.as_ref(), &request).unwrap_or_default())
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 1024 {
        return None;
    }
    let input: Value = serde_json::from_str(encoded).ok()?;
    let result = match input["kind"].as_str()? {
        "draft" => draft(&input)?,
        "transition" => transition(&input)?,
        "reveal" => reveal(&input)?,
        _ => return None,
    };
    Some(result.to_string())
}
