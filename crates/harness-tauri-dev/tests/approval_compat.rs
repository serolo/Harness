use harness_protocol::{Project, Request, VERSION};
use harness_tauri_dev::respond;
use serde_json::{Value, json};

#[test]
fn synthetic_adapter_rejects_even_desktop_approved_writes() {
    let cases: Vec<Value> = serde_json::from_str(include_str!(
        "../../../contracts/control/v1/approval-decisions.json"
    ))
    .unwrap();
    let projects = [Project {
        project_id: "p1".into(),
        name: "Demo".into(),
    }];
    let mut tested = Vec::new();
    for case in &cases {
        let Some(params) = case.get("writeParams") else {
            continue;
        };
        let request: Request = serde_json::from_value(json!({
            "version": VERSION, "requestId":"example", "method":case["method"], "params":params
        }))
        .unwrap();
        assert!(request.validate(), "{}", case["name"]);
        let reply = respond(&request, &projects);
        assert_eq!(reply["ok"], false);
        assert_eq!(
            reply["error"]["code"], "unsupported_capability",
            "{}",
            case["name"]
        );
        assert_eq!(reply["error"]["retryable"], false);
        tested.push(case["method"].as_str().unwrap());
    }
    for method in [
        "chat.create",
        "chat.send",
        "workspace.create",
        "project.add",
        "run.start",
    ] {
        assert!(
            tested.contains(&method),
            "missing shared write case for {method}"
        );
    }
}
