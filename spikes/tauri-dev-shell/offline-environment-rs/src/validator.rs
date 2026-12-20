// Verbatim pure extracts from diff.rs and offline_environment.rs. See reference.mjs.
mod diff { use serde_json::Value;
pub(crate) fn exact(v: &Value, fields: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|o| o.len() == fields.len() && fields.iter().all(|key| o.contains_key(*key)))
}
}
const MAX_REQUEST_BYTES: usize = 512;
const MAX_REPLY_BYTES: usize = 512;
const MAX_REVISION: u64 = 1_000_000;
const MAX_ROWS: usize = 4;
const MAX_SERVERS: usize = 2;
const MAX_ARGS: usize = 4;

fn valid_env(value: &Value) -> bool {
    let mut seen = [false; MAX_ROWS];
    value.as_array().is_some_and(|rows| {
        rows.len() <= MAX_ROWS
            && rows.iter().all(|row| {
                let Some([key, sample]) = row.as_array().map(Vec::as_slice) else {
                    return false;
                };
                let Some(id @ 1..=4) = key.as_u64() else {
                    return false;
                };
                matches!(sample.as_u64(), Some(1..=3))
                    && !std::mem::replace(&mut seen[id as usize - 1], true)
            })
    })
}

fn valid_mcp(value: &Value) -> bool {
    value.as_array().is_some_and(|servers| {
        servers.len() <= MAX_SERVERS
            && servers.iter().all(|s| {
                diff::exact(s, &["server", "args", "env"])
                    && matches!(s["server"].as_u64(), Some(1..=2))
                    && s["args"].as_array().is_some_and(|a| {
                        a.len() <= MAX_ARGS && a.iter().all(|id| matches!(id.as_u64(), Some(0..=3)))
                    })
                    && valid_env(&s["env"])
            })
    })
}

fn valid_token(value: &Value) -> bool {
    value.as_str().is_some_and(|s| {
        s.len() == 32
            && s.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Read,
    Prepare,
    Commit,
    Cancel,
}

impl Action {
    fn parse(value: &Value) -> Option<Self> {
        let action = match value["action"].as_str()? {
            "read" if diff::exact(value, &["action"]) => return Some(Self::Read),
            "prepare" => Self::Prepare,
            "commit" if diff::exact(value, &["action", "revision", "token"]) => Self::Commit,
            "cancel" if diff::exact(value, &["action", "revision", "token"]) => Self::Cancel,
            _ => return None,
        };
        (valid_token(&value["token"]) && value["revision"].as_u64()? <= MAX_REVISION)
            .then_some(action)
    }
}

#[derive(Clone, PartialEq, Eq)]
pub struct Snapshot {
    pub revision: u64,
    pub env: Value,
    pub mcp: Value,
}

impl Default for Snapshot {
    fn default() -> Self {
        Self {
            revision: 0,
            env: Value::Array(vec![]),
            mcp: Value::Array(vec![]),
        }
    }
}

impl Snapshot {
    fn parse(value: &Value) -> Option<Self> {
        if !diff::exact(
            value,
            &["version", "revision", "token", "pending", "env", "mcp"],
        ) || value["version"] != 1
            || !value["pending"].is_boolean()
            || !valid_token(&value["token"])
            || !valid_env(&value["env"])
            || !valid_mcp(&value["mcp"])
            || serde_json::to_vec(value).ok()?.len() > MAX_REPLY_BYTES
        {
            return None;
        }
        let state = Self {
            revision: value["revision"].as_u64()?,
            env: value["env"].clone(),
            mcp: value["mcp"].clone(),
        };
        (state.revision <= MAX_REVISION && (state.revision != 0 || state == Self::default()))
            .then_some(state)
    }

    // Predict the durable successor, including the unchanged sibling. Prepare
    // itself must acknowledge the original state, never this successor.
    fn prepare(&self, value: &Value) -> Option<Self> {
        if Action::parse(value)? != Action::Prepare
            || value["revision"] != self.revision
            || self.revision >= MAX_REVISION
        {
            return None;
        }
        let field = ["env", "mcp", "reset"]
            .into_iter()
            .find(|k| diff::exact(value, &["action", "revision", "token", k]))?;
        let mut next = self.clone();
        match field {
            "env" if valid_env(&value["env"]) => next.env = value["env"].clone(),
            "mcp" if valid_mcp(&value["mcp"]) => next.mcp = value["mcp"].clone(),
            "reset" if value["reset"] == true => {
                next = Self {
                    revision: self.revision,
                    ..Self::default()
                }
            }
            _ => return None,
        }
        if next == *self || serde_json::to_vec(value).ok()?.len() > MAX_REQUEST_BYTES {
            return None;
        }
        next.revision += 1;
        Some(next)
    }
}
