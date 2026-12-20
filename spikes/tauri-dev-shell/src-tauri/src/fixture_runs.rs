use serde_json::{Map, Value};

pub(crate) const ENABLE: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_RUNS";
pub(crate) const SMOKE: &str = "HARNESS_TAURI_DEV_SHELL_FIXTURE_RUNS_SMOKE";
pub(crate) const DISCOVER: &str = "__harness:fixtureRunsEnabled";

fn exact<'a>(value: &'a Value, keys: &[&str]) -> Option<&'a Map<String, Value>> {
    value.as_object().filter(|object| {
        object.len() == keys.len() && keys.iter().all(|key| object.contains_key(*key))
    })
}

fn id(value: &Value) -> bool {
    value.as_str().is_some_and(|value| {
        (1..=128).contains(&value.len())
            && value
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    })
}

pub(crate) fn valid_request(route: &str, value: &Value) -> bool {
    match route {
        "run:list" => exact(value, &["workspaceId"]).is_some_and(|_| id(&value["workspaceId"])),
        "run:stop" => exact(value, &["workspaceId", "runId"])
            .is_some_and(|_| id(&value["workspaceId"]) && id(&value["runId"])),
        "run:start" => exact(value, &["workspaceId", "scriptName"])
            .is_some_and(|_| id(&value["workspaceId"]) && action(&value["scriptName"]).is_some()),
        _ => false,
    }
}

pub(crate) fn action(value: &Value) -> Option<&'static str> {
    match value.as_str()? {
        "fixture-a" => Some("Fixture action A"),
        "fixture-b" => Some("Fixture action B"),
        _ => None,
    }
}

pub(crate) fn valid_chunk(label: &str, stage: u8, payload: &Value) -> Option<u8> {
    match (stage, payload["kind"].as_str()?) {
        (0, "started") if exact(payload, &["kind", "runId"]).is_some() && id(&payload["runId"]) => {
            Some(1)
        }
        (1, "log")
            if exact(payload, &["kind", "chunk"]).is_some()
                && payload["chunk"]
                    .as_str()
                    .is_some_and(|line| line == format!("{label} started.\n")) =>
        {
            Some(2)
        }
        (1 | 2, "exit")
            if exact(payload, &["kind", "code", "durationMs"]).is_some()
                && (payload["code"].is_null()
                    || payload["code"].as_u64().is_some_and(|code| code <= 255))
                && payload["durationMs"]
                    .as_u64()
                    .is_some_and(|duration| duration <= 60_000) =>
        {
            Some(3)
        }
        _ => None,
    }
}

pub(crate) fn valid_list(payload: &Value) -> bool {
    payload.as_array().is_some_and(|rows| {
        rows.len() == 2
            && rows
                .iter()
                .zip(["fixture-a", "fixture-b"])
                .all(|(row, name)| {
                    row["name"].as_str() == Some(name)
                        && row["label"].as_str() == action(&row["name"])
                        && row["command"].as_str() == Some("")
                        && match row["running"].as_bool() {
                            Some(true) => {
                                exact(row, &["name", "label", "command", "running", "runId"])
                                    .is_some()
                                    && id(&row["runId"])
                            }
                            Some(false) => {
                                exact(row, &["name", "label", "command", "running"]).is_some()
                            }
                            None => false,
                        }
                })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn accepts_only_fixed_actions_and_ordered_bounded_results() {
        let start = json!({"workspaceId":"dev-workspace","scriptName":"fixture-a"});
        assert!(valid_request("run:start", &start));
        assert!(!valid_request(
            "run:start",
            &json!({"workspaceId":"dev-workspace","scriptName":"fixture-a","cwd":"/private"})
        ));
        assert!(!valid_request(
            "run:start",
            &json!({"workspaceId":"dev-workspace","scriptName":"other"})
        ));
        let label = action(&start["scriptName"]).unwrap();
        assert_eq!(
            valid_chunk(label, 0, &json!({"kind":"started","runId":"run-a"})),
            Some(1)
        );
        assert_eq!(
            valid_chunk(
                label,
                1,
                &json!({"kind":"log","chunk":"Fixture action B started.\n"})
            ),
            None
        );
        assert_eq!(
            valid_chunk(
                label,
                1,
                &json!({"kind":"log","chunk":"Fixture action A started.\n"})
            ),
            Some(2)
        );
        assert_eq!(
            valid_chunk(label, 2, &json!({"kind":"exit","code":null,"durationMs":3})),
            Some(3)
        );
        assert_eq!(
            valid_chunk(label, 3, &json!({"kind":"exit","code":0,"durationMs":4})),
            None
        );
    }
}
