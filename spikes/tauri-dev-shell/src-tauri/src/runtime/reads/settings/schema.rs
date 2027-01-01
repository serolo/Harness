//! Defaults are the JSON projection of EffectiveSettingsSchema.parse({}).
use crate::settings_boundary::{allows_request, Scope};
use serde_json::{json, Value};
use std::collections::HashSet;

use super::{Layer, MAX_LAYER_BYTES};

fn valid_table(layer: Layer, path: &str) -> bool {
    match layer {
        Layer::User => matches!(path, "appearance" | "notifications" | "agent" | "git"),
        Layer::Shared if matches!(path, "scripts" | "knowledge" | "knowledge.search" | "jira") => {
            true
        }
        _ => matches!(
            path,
            "delegation" | "delegation.bulkReader" | "delegation.codeWriter"
        ),
    }
}

// Unicode General_Category=Cf, forbidden in custom field display labels.
pub(in crate::runtime) fn format_control(c: char) -> bool {
    matches!(c as u32, 0xad | 0x600..=0x605 | 0x61c | 0x6dd | 0x70f | 0x890..=0x891 |
        0x8e2 | 0x180e | 0x200b..=0x200f | 0x202a..=0x202e | 0x2060..=0x2064 |
        0x2066..=0x206f | 0xfeff | 0xfff9..=0xfffb | 0x110bd | 0x110cd | 0x13430..=0x1343f |
        0x1bca0..=0x1bca3 | 0x1d173..=0x1d17a | 0xe0001 | 0xe0020..=0xe007f)
}

fn normalize_jira(key: &str, value: &mut Value) -> Option<()> {
    let field = match key {
        "jira.statusColors" => "status",
        "jira.customFields" => "label",
        _ => return Some(()),
    };
    let mut ids = HashSet::new();
    let mut labels = HashSet::new();
    for entry in value.as_array_mut()? {
        let text = entry[field].as_str()?;
        if text.chars().any(char::is_control) {
            return None;
        }
        let label = text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
        if label.is_empty()
            || !labels.insert(label.to_lowercase())
            || (field == "label"
                && (label.chars().any(format_control)
                    || !ids.insert(entry["fieldId"].as_str()?.to_owned())))
        {
            return None;
        }
        entry[field] = json!(label);
    }
    Some(())
}

// Reapply the ordinary grant to each persisted leaf before merging anything.
fn validate(layer: Layer, path: &str, node: &mut Value) -> Option<()> {
    for (name, child) in node.as_object_mut()? {
        if name.contains('.') {
            return None;
        }
        let key = if path.is_empty() {
            name.clone()
        } else {
            format!("{path}.{name}")
        };
        if valid_table(layer, &key) {
            validate(layer, &key, child)?;
            continue;
        }
        let mut payload = json!({"layer":layer.tag(),"keyPath":key,"value":child});
        let route = if layer == Layer::User {
            "settings:set"
        } else {
            payload["projectId"] = json!("dev-project");
            "settings:setProjectLayer"
        };
        if !allows_request("synthetic", "main", Scope::Ordinary, route, &payload) {
            return None;
        }
        normalize_jira(&key, child)?;
    }
    Some(())
}

pub(super) fn normalized(layer: Layer, mut contents: Value) -> Option<Value> {
    if serde_json::to_vec(&contents).ok()?.len() > MAX_LAYER_BYTES {
        return None;
    }
    validate(layer, "", &mut contents)?;
    Some(contents)
}

// Walk low to high precedence, treating arrays as atomic leaves. An explicit
// write equal to the default must still claim provenance for that leaf.
fn merge(target: &mut Value, sources: &mut Value, tag: &str, path: &str, value: &Value) {
    if let Some(object) = value.as_object() {
        if !target.is_object() {
            *target = json!({});
        }
        for (name, field) in object {
            let key = if path.is_empty() {
                name.clone()
            } else {
                format!("{path}.{name}")
            };
            merge(&mut target[name], sources, tag, &key, field);
        }
    } else {
        *target = value.clone();
        sources[path] = json!(tag);
    }
}

pub(super) fn snapshot(layers: &[(Layer, Option<Value>)]) -> Option<Value> {
    let defaults: Value = serde_json::from_str(include_str!("defaults.json")).ok()?;
    let mut settings = json!({});
    let mut provenance = json!({});
    let mut issues = Vec::new();
    merge(&mut settings, &mut provenance, "default", "", &defaults);
    for (layer, value) in layers {
        match value {
            Some(value) => merge(&mut settings, &mut provenance, layer.tag(), "", value),
            None => issues.push(json!({"file":layer.source(),"message":super::INVALID_LAYER})),
        }
    }
    Some(json!({"settings":settings,"provenance":provenance,"issues":issues}))
}
