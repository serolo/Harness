// Verbatim pure extracts from diff.rs and offline_integrations.rs. See reference.mjs.
mod diff { use serde_json::Value;
pub(crate) fn exact(v: &Value, fields: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|o| o.len() == fields.len() && fields.iter().all(|key| o.contains_key(*key)))
}
}
const MAX_REQUEST_BYTES: usize = 512;
const MAX_REPLY_BYTES: usize = 512;
const MAX_REVISION: u64 = 1_000_000;
const SIGNED_OUT: u8 = 0;
const MISSING: u8 = 1;
const CONNECTED: u8 = 4;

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
    Refresh,
    Sample(u8),
    Begin,
    Complete,
    Cancel,
    Logout,
}

impl Action {
    fn parse(value: &Value) -> Option<Self> {
        let action = match value["action"].as_str()? {
            "read" if diff::exact(value, &["action"]) => return Some(Self::Read),
            "refresh" => Self::Refresh,
            "sample" => Self::Sample(u8::try_from(value["sample"].as_u64()?).ok()?),
            "begin" => Self::Begin,
            "complete" => Self::Complete,
            "cancel" => Self::Cancel,
            "logout" => Self::Logout,
            _ => return None,
        };
        let shape = match action {
            Self::Sample(id) => {
                id < CONNECTED && diff::exact(value, &["action", "revision", "token", "sample"])
            }
            _ => diff::exact(value, &["action", "revision", "token"]),
        };
        (shape
            && valid_token(&value["token"])
            && value["revision"].as_u64()? <= MAX_REVISION
            && serde_json::to_vec(value).ok()?.len() <= MAX_REQUEST_BYTES)
            .then_some(action)
    }
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub struct Snapshot {
    pub revision: u64,
    pub status: u8,
}

impl Snapshot {
    fn valid(self, pending: bool) -> bool {
        self.revision <= MAX_REVISION
            && self.status <= CONNECTED
            && (self.revision != 0 || self.status == SIGNED_OUT)
            && (!pending || (self.status != MISSING && self.revision < MAX_REVISION))
    }

    fn parse(value: &Value) -> Option<Self> {
        let state = Self {
            revision: value["revision"].as_u64()?,
            status: u8::try_from(value["status"].as_u64()?).ok()?,
        };
        (diff::exact(
            value,
            &["version", "revision", "status", "pending", "token"],
        ) && value["version"] == 1
            && state.valid(value["pending"].as_bool()?)
            && valid_token(&value["token"])
            && serde_json::to_vec(value).ok()?.len() <= MAX_REPLY_BYTES)
            .then_some(state)
    }

    fn transition(self, pending: bool, request: &Value) -> Option<(Self, bool)> {
        use Action::*;
        let action = Action::parse(request)?;
        if !self.valid(pending) {
            return None;
        }
        if action == Read {
            return Some((self, false));
        }
        if request["revision"] != self.revision || pending != matches!(action, Complete | Cancel) {
            return None;
        }
        let status = match action {
            Refresh | Cancel => return Some((self, false)),
            _ if self.revision == MAX_REVISION => return None,
            Begin if self.status != MISSING => return Some((self, true)),
            Sample(id) if self.status != CONNECTED && id != self.status => id,
            Complete => CONNECTED,
            Logout if self.status == CONNECTED => SIGNED_OUT,
            _ => return None,
        };
        Some((
            Self {
                revision: self.revision + 1,
                status,
            },
            false,
        ))
    }

    // Only dispatch can add the second possibility. Parsing and predicting a
    // successor alone must never make it eligible on a recovery read.
    fn recovers(self, uncertain: Option<Self>, actual: Self) -> bool {
        self == actual || uncertain == Some(actual)
    }
}
