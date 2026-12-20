use serde_json::{json, Value};
include!("validator.rs");

// Only this view projection is a Rust port of an Electron decision. The
// remaining checks compare simulator rules with the broker's own validators.
fn policy(flags: &Value, busy: bool) -> Option<Value> {
    if !flags.is_null()
        && !flags.as_object()?.iter().all(|(key, value)| {
            matches!(key.as_str(), "available" | "authenticated") && value.is_boolean()
        })
    {
        return None;
    }
    let connected = flags["authenticated"] == true;
    let sign_in = match (flags["available"] == true, connected) {
        (false, _) => None,
        (true, false) => Some("Sign in"),
        (true, true) => Some("Sign in again"),
    };
    Some(json!({"connected":connected,"signIn":sign_in,"logout":connected,"disabled":busy}))
}

fn view(input: &Value) -> Option<Value> {
    if !diff::exact(input, &["kind", "status", "busy"]) {
        return None;
    }
    let busy = input["busy"].as_bool()?;
    let status = &input["status"];
    if input["kind"] == "policy" {
        return policy(status, busy);
    }
    let id = status.as_u64()?;
    if id > 4 {
        return None;
    }
    let flags = json!({"available":id!=1,"authenticated":id==4});
    Some(json!({"flags":flags,"policy":policy(&flags,busy)?}))
}

fn snapshot(input: &Value, pending: bool) -> Option<Snapshot> {
    if !diff::exact(input, &["revision", "status"]) {
        return None;
    }
    let mut reply = input.clone();
    reply["version"] = json!(1);
    reply["pending"] = json!(pending);
    reply["token"] = json!("0".repeat(32));
    Snapshot::parse(&reply)
}

fn wire(input: &Value, lease: u64) -> Option<Value> {
    let mut request = input["request"].clone();
    if request.as_object()?.contains_key("token") {
        return None;
    }
    let token = match lease {
        0 => return Some(request),
        1 if request["action"] == "read" => return Some(request),
        1 => "0".repeat(32),
        2 => "x".repeat(32),
        3 => "a".repeat(31),
        4 => "0".repeat(33),
        _ => return None,
    };
    request["token"] = json!(token);
    Some(request)
}

fn transition(input: &Value) -> Option<Value> {
    let dispatched = if input["kind"] == "recovery" {
        if !diff::exact(
            input,
            &[
                "kind",
                "state",
                "pending",
                "request",
                "actual",
                "dispatched",
            ],
        ) {
            return None;
        }
        Some(input["dispatched"].as_bool()?)
    } else {
        if !diff::exact(input, &["kind", "state", "pending", "request"]) {
            return None;
        }
        None
    };
    let pending = input["pending"].as_bool()?;
    let request = wire(input, 1)?;
    // A malformed envelope is excluded. A refused transition is recorded as null.
    let Some(state) = snapshot(&input["state"], pending) else {
        return Some(Value::Null);
    };
    let Some((next, waiting)) = state.transition(pending, &request) else {
        return Some(Value::Null);
    };
    if let Some(sent) = dispatched {
        let uncertain = sent.then_some(next);
        return Some(json!(snapshot(&input["actual"], false)
            .is_some_and(|actual| state.recovers(uncertain, actual))));
    }
    Some(json!({"state":{"revision":next.revision,"status":next.status},"pending":waiting}))
}

// A Rust Anything perturbation can spell an integer as 1.0 or 1e0.
// JSON.parse produces one Number type, and the real JS caller sends 1.
// Normalize the replay envelope before handing it to the untouched broker.
// Preserve fractions and -0, which the production integer checks reject.
fn js_numbers(value: &mut Value) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(js_numbers),
        Value::Object(fields) => fields.values_mut().for_each(js_numbers),
        Value::Number(number) if number.is_f64() => {
            if let Some(n) = number.as_f64() {
                if n.is_sign_positive() && n.fract() == 0.0 && n <= MAX_REVISION as f64 {
                    *value = json!(n as u64);
                }
            }
        }
        _ => (),
    }
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 1024 {
        return None;
    }
    let mut input: Value = serde_json::from_str(encoded).ok()?;
    js_numbers(&mut input);
    let result = match input["kind"].as_str()? {
        "policy" | "offline" => view(&input)?,
        "request" if diff::exact(&input, &["kind", "lease", "request"]) => {
            let request = wire(&input, input["lease"].as_u64()?)?;
            json!(Action::parse(&request).is_some())
        }
        "transition" | "recovery" => transition(&input)?,
        _ => return None,
    };
    Some(result.to_string())
}
