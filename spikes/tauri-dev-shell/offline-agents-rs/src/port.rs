// Verification only. The response checks and transition predictions come
// directly from the native broker. Neither implementation becomes a writer.
use serde::Deserialize;
use serde_json::{json, Value};
include!("validator.rs");

fn detection(method: &str) -> Value {
    json!({"authMethod":method, "authenticated":method != "none"})
}

fn claude_status(stdout: &str) -> &'static str {
    let Ok(status) = serde_json::from_str::<Value>(stdout) else {
        return "none";
    };
    if status["loggedIn"] != true {
        return "none";
    }
    let lowercase = |key: &str| status[key].as_str().unwrap_or_default().to_lowercase();
    let method = lowercase("authMethod");
    let provider = lowercase("apiProvider");
    if method.contains("api")
        || method.contains("console")
        || (!provider.is_empty() && provider != "firstparty")
    {
        "api_key"
    } else {
        "cli"
    }
}

fn resolve(input: &Value, provider: Provider) -> Option<Value> {
    let stdout = input["stdout"].as_str()?;
    let configured = input["configured"].as_bool()?;
    let succeeded = input["succeeded"].as_bool()?;
    let method = if configured {
        "api_key"
    } else if provider == Provider::ClaudeCode {
        claude_status(stdout)
    } else {
        // A successful but unrecognized status defaults to CLI, including
        // when the parser itself returned none.
        let status = stdout.to_lowercase();
        if !succeeded {
            "none"
        } else if status.contains("api key") && !status.contains("not logged in") {
            "api_key"
        } else {
            "cli"
        }
    };
    Some(detection(method))
}

fn policy(input: &Value) -> Option<Value> {
    let managed = match input["provider"].as_str()? {
        "codex" | "claude_code" => true,
        "cursor" => false,
        _ => return None,
    };
    let installed = input["installed"].as_bool()?;
    let selected = input["selected"].as_str()?;
    let previous = input["previous"].as_str()?;
    let method = input["authMethod"].as_str()?;
    let changed = input["providerChanged"].as_bool()?;
    if !matches!(selected, "cli" | "api_key")
        || ![method, previous]
            .iter()
            .all(|m| matches!(*m, "cli" | "api_key" | "none"))
    {
        return None;
    }
    let current = if input["authenticated"].as_bool()? {
        method
    } else {
        "none"
    };
    let synchronized = if current == "none" || (previous == current && !changed) {
        selected
    } else {
        current
    };
    Some(json!({
        "installed":installed,
        "authMethod":current,
        "selectedMethodConnected":current == selected,
        "supportsApiKey":managed,
        "canLogin":managed && selected != current,
        "isManagedApiKey":managed && selected == "api_key",
        "isManagedCli":managed && selected == "cli",
        "synchronized":synchronized
    }))
}

// JavaScript accepts integer-valued decimal and exponent spellings.
fn revision(value: &Value) -> Option<u64> {
    let n = value.as_f64()?;
    (n.fract() == 0.0 && (0.0..=MAX_REVISION as f64).contains(&n)).then_some(n as u64)
}

fn method(state: Snapshot) -> &'static str {
    match (state.configured, state.cli) {
        (true, _) => "api_key",
        (_, true) => "cli",
        _ => "none",
    }
}

fn response(provider: &Value, state: Snapshot) -> Option<Value> {
    let mut reply = detection(method(state));
    reply["state"] = json!({
        "installed":state.installed, "error":state.error, "revision":state.revision,
        "cli":state.cli, "configured":state.configured
    });
    reply["pending"] = json!(state.pending);

    // Use a synthetic correlation field only to check the real response DTO.
    // Do not record or return it.
    let mut wire = reply["state"].clone();
    wire["provider"] = provider.clone();
    wire["token"] = json!("0".repeat(32));
    for field in ["authenticated", "authMethod", "pending"] {
        wire[field] = reply[field].clone();
    }
    (Snapshot::parse(&wire)? == state).then_some(reply)
}

fn transition(input: &Value) -> Option<Value> {
    let action: Action = selector(&input["action"])?;
    let expected = revision(&input["revision"])?;
    let state = &input["state"];
    if state.as_object()?.len() != 5 {
        return None;
    }
    let before = Snapshot {
        revision: revision(&state["revision"])?,
        installed: state["installed"].as_bool()?,
        error: state["error"].as_bool()?,
        cli: state["cli"].as_bool()?,
        configured: state["configured"].as_bool()?,
        pending: input["pending"].as_bool()?,
    };
    response(&input["provider"], before)?;
    let next = if action == Action::Read {
        Snapshot {
            pending: false,
            ..before
        }
    } else if expected == before.revision {
        match before.after(action) {
            Some(next) => next,
            None => return Some(Value::Null),
        }
    } else {
        return Some(Value::Null);
    };
    response(&input["provider"], next)
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 1024 {
        return None;
    }
    let input: Value = serde_json::from_str(encoded).ok()?;
    let result = match (input["kind"].as_str()?, input.as_object()?.len()) {
        ("policy", 8) => policy(&input)?,
        ("resolve", 5) => resolve(&input, selector(&input["provider"])?)?,
        ("transition", 6) => {
            selector::<Provider>(&input["provider"])?;
            transition(&input)?
        }
        _ => return None,
    };
    Some(result.to_string())
}
