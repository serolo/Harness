// Verified verbatim extracts from diff.rs and offline_agents.rs. See reference.mjs.
mod diff { use serde_json::Value;
pub(crate) fn exact(v: &Value, fields: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|o| o.len() == fields.len() && fields.iter().all(|key| o.contains_key(*key)))
}
}
const MAX_REPLY_BYTES: usize = 512;
const MAX_REVISION: u64 = 1_000_000;
#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Provider {
    ClaudeCode,
    Codex,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Read,
    Begin,
    Complete,
    Cancel,
    Configure,
    Remove,
    Disconnect,
    Installed,
    Missing,
    Error,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Snapshot {
    pub revision: u64,
    pub installed: bool,
    pub cli: bool,
    pub configured: bool,
    pub pending: bool,
    pub error: bool,
}

fn valid_token(token: &str) -> bool {
    token.len() == 32
        && token
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn selector<'a, T: Deserialize<'a>>(value: &'a Value) -> Option<T> {
    // Serde's externally tagged object syntax is not a valid wire selector.
    value.is_string().then(|| T::deserialize(value).ok())?
}

impl Snapshot {
    fn parse(value: &Value) -> Option<Self> {
        if !diff::exact(
            value,
            &[
                "provider",
                "revision",
                "token",
                "installed",
                "cli",
                "configured",
                "authenticated",
                "authMethod",
                "pending",
                "error",
            ],
        ) || !valid_token(value["token"].as_str()?)
            || serde_json::to_vec(value).ok()?.len() > MAX_REPLY_BYTES
        {
            return None;
        }
        let state = Self {
            revision: value["revision"].as_u64()?,
            installed: value["installed"].as_bool()?,
            cli: value["cli"].as_bool()?,
            configured: value["configured"].as_bool()?,
            pending: value["pending"].as_bool()?,
            error: value["error"].as_bool()?,
        };
        let method = if state.configured {
            "api_key"
        } else if state.cli {
            "cli"
        } else {
            "none"
        };
        if state.revision > MAX_REVISION
            || (state.revision == 0
                && (!state.installed || state.error || state.cli || state.configured))
            || value["authMethod"] != method
            || value["authenticated"] != (method != "none")
            || (!state.installed && state.error)
            || ((!state.installed || state.error)
                && (state.pending || state.cli || state.configured))
            || (state.pending && (state.cli || state.configured))
        {
            return None;
        }
        Some(state)
    }

    // Predict only the permissible delta. A well-formed response with an
    // unrelated revision or with the retained CLI bit erased is still invalid.
    fn after(mut self, action: Action) -> Option<Self> {
        use Action::*;
        if self.pending != matches!(action, Complete | Cancel) {
            return None;
        }
        let before = self;
        match action {
            Begin if self.installed && !self.error && !self.configured && !self.cli => {
                self.pending = true
            }
            Complete => {
                self.pending = false;
                self.cli = true;
            }
            Cancel => self.pending = false,
            Configure if self.installed && !self.error => self.configured = true,
            Remove => self.configured = false,
            Disconnect => self.cli = false,
            Installed | Missing | Error => {
                self.installed = action != Missing;
                self.error = action == Error;
                self.cli = false;
                self.configured = false;
            }
            _ => return None,
        }
        if before == self {
            return None;
        }
        if !matches!(action, Begin | Cancel) {
            self.revision += 1;
        }
        (self.revision <= MAX_REVISION).then_some(self)
    }
}
