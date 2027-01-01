//! Ordinary preferences for the single disposable project. Only the serialized
//! candidate worker owns this service. No registration or Knowledge grants.
mod schema;
pub(in crate::runtime) use schema::format_control;
mod slots;
mod tests;

use super::{Error, Reply, Result};
use crate::settings_boundary::{allows_request, valid_response, Scope};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_LAYER_BYTES: usize = 48 * 1024;
const INVALID_LAYER: &str = "The disposable settings layer is invalid.";

#[derive(Clone, Copy, PartialEq, Eq)]
enum Layer {
    User,
    Shared,
    Local,
}
impl Layer {
    fn tag(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::Shared => "project-shared",
            Self::Local => "project-local",
        }
    }
    fn source(self) -> &'static str {
        match self {
            Self::User => "/synthetic/settings/User",
            Self::Shared => "/synthetic/settings/Project shared",
            Self::Local => "/synthetic/settings/Project local",
        }
    }
}

pub(super) struct Settings {
    slots: slots::Slots,
    archive_revision: u64,
}

impl Settings {
    pub(super) fn git_settings(&self) -> Result<(Value, u64)> {
        Ok((self.user_settings()?["git"].take(), self.archive_revision))
    }

    pub(super) fn default_harness(&self) -> Result<Value> {
        Ok(self.user_settings()?["agent"]["defaultHarness"].take())
    }

    fn user_settings(&self) -> Result<Value> {
        self.slots.verify()?;
        let (user, _) = self.slots.load(Layer::User)?;
        if user.is_none() {
            return Err(Error::Conflict);
        }
        let mut snapshot = schema::snapshot(&[(Layer::User, user)]).ok_or(Error::Settings)?;
        Ok(snapshot["settings"].take())
    }

    pub(super) fn new(root: &Path) -> Result<Self> {
        let slots = slots::Slots::open(root).map_err(|_| Error::Conflict)?;
        slots.verify()?;
        Ok(Self {
            slots,
            archive_revision: 0,
        })
    }

    // No client-issued leases or cached selections survive a dispatch.
    pub(super) fn retire(&mut self) {}

    pub(super) fn dispatch(
        &mut self,
        db: &mut Connection,
        channel: &str,
        payload: &Value,
        authorize: &dyn Fn() -> Result<()>,
    ) -> Result<Reply> {
        if !allows_request("synthetic", "main", Scope::Ordinary, channel, payload) {
            if payload
                .get("projectId")
                .is_some_and(|id| id != "dev-project")
                && matches!(
                    channel,
                    "settings:setProject" | "settings:getProject" | "settings:setProjectLayer"
                )
            {
                return Err(Error::NotFound);
            }
            return Err(Error::Invalid);
        }
        self.slots.verify()?;
        let project = payload.get("projectId").is_some();
        let tx = db.transaction().map_err(|_| Error::Internal)?;
        let (user, user_dest) = self.slots.load(Layer::User)?;
        let old_archive = user
            .as_ref()
            .and_then(|v| v["git"]["deleteWorktreeOnArchive"].as_bool())
            .unwrap_or(true);
        let mut layers = vec![(Layer::User, user)];
        let mut local_dest = None;
        if project {
            let shared = read_shared(&tx)?;
            let (local, destination) = self.slots.load(Layer::Local)?;
            local_dest = Some(destination);
            layers.extend([(Layer::Shared, shared), (Layer::Local, local)]);
        }
        let changed = edit(&mut layers, payload)?;
        let mut snapshot = schema::snapshot(&layers).ok_or(Error::Internal)?;
        let new_archive = snapshot["settings"]["git"]["deleteWorktreeOnArchive"]
            .as_bool()
            .ok_or(Error::Internal)?;
        let value = match channel {
            "settings:getIssues" => snapshot["issues"].take(),
            "settings:getProvenance" => snapshot["provenance"].take(),
            _ if project => snapshot,
            _ => snapshot["settings"].take(),
        };
        if !valid_response(Scope::Ordinary, channel, &value) {
            return Err(Error::Internal);
        }
        let mut reply = Reply::new(value);
        self.slots.verify()?;
        if let Some((layer, contents)) = changed {
            authorize()?;
            self.slots.verify()?;
            if layer == Layer::Shared {
                save_shared(&tx, &contents)?;
            }
            // File publication cannot roll back with SQLite. Finish checking
            // the active project before touching either private file pair.
            tx.commit().map_err(|_| Error::Internal)?;
            match layer {
                Layer::User => {
                    user_dest.publish(&contents)?;
                    if old_archive != new_archive {
                        self.archive_revision += 1;
                    }
                }
                Layer::Local => local_dest.ok_or(Error::Internal)?.publish(&contents)?,
                Layer::Shared => {}
            }
            self.slots.verify()?;
            reply
                .events
                .push(json!({"channel":"settings:changed","payload":{}}));
        } else {
            tx.commit().map_err(|_| Error::Internal)?;
        }
        Ok(reply)
    }
}

// Omitted optional watchdogs remove their leaf and any newly empty parents.
fn update(node: &mut Value, key: &str, value: Option<&Value>) -> Result<()> {
    let object = node.as_object_mut().ok_or(Error::Invalid)?;
    if let Some((head, tail)) = key.split_once('.') {
        let child = object.entry(head).or_insert_with(|| json!({}));
        update(child, tail, value)?;
        if child.as_object().is_some_and(|o| o.is_empty()) {
            object.shift_remove(head);
        }
    } else if let Some(value) = value {
        object.insert(key.into(), value.clone());
    } else {
        object.shift_remove(key);
    }
    Ok(())
}

fn edit(layers: &mut [(Layer, Option<Value>)], payload: &Value) -> Result<Option<(Layer, Value)>> {
    let Some(key) = payload["keyPath"].as_str() else {
        return Ok(None);
    };
    let tag = payload["layer"].as_str().unwrap_or("project-shared");
    let (layer, current) = layers
        .iter_mut()
        .find(|(layer, _)| layer.tag() == tag)
        .ok_or(Error::Invalid)?;
    let current = current.as_mut().ok_or(Error::Settings)?;
    let mut next = current.clone();
    update(&mut next, key, payload.get("value"))?;
    let next = schema::normalized(*layer, next).ok_or(Error::Invalid)?;
    if next == *current {
        return Ok(None);
    }
    *current = next.clone();
    Ok(Some((*layer, next)))
}

fn read_shared(db: &Connection) -> Result<Option<Value>> {
    let active: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM projects WHERE id=?1 AND archived_at IS NULL)",
            ["dev-project"],
            |row| row.get(0),
        )
        .map_err(|_| Error::Internal)?;
    if !active {
        return Err(Error::NotFound);
    }
    // Enforce the byte cap before asking SQLite to allocate a result string.
    let row: Option<Option<Vec<u8>>> = db
        .query_row(
            "SELECT CASE WHEN typeof(settings_json)='text'
                     AND length(CAST(settings_json AS BLOB))<=?2
                THEN CAST(settings_json AS BLOB) END
           FROM project_settings WHERE project_id=?1",
            params!["dev-project", MAX_LAYER_BYTES as i64],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| Error::Internal)?;
    let Some(bytes) = row else {
        return Ok(Some(json!({})));
    };
    Ok(bytes
        .and_then(|b| serde_json::from_slice(&b).ok())
        .and_then(|v| schema::normalized(Layer::Shared, v)))
}

fn save_shared(db: &Connection, contents: &Value) -> Result<()> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| Error::Internal)?
        .as_millis();
    let count = db
        .execute(
            "INSERT INTO project_settings(project_id,settings_json,updated_at) VALUES (?1,?2,?3)
           ON CONFLICT(project_id) DO UPDATE SET settings_json=excluded.settings_json,
                                                 updated_at=excluded.updated_at",
            params![
                "dev-project",
                contents.to_string(),
                i64::try_from(now).map_err(|_| Error::Internal)?
            ],
        )
        .map_err(|_| Error::Internal)?;
    if count != 1 {
        return Err(Error::Internal);
    }
    Ok(())
}
