//! Private Development service table. This is never a renderer invoke handler.
//! Special-mode grants and local sound playback stay with their native owners.
mod facts;
mod models;
mod offline;
pub(super) use offline::Witness;
mod previews;
mod settings;
pub(super) use settings::format_control;
mod tests;

use crate::{
    offline_agents, offline_environment, offline_integrations, protocol, settings_boundary,
};
use rusqlite::Connection;
use serde_json::Value;
use std::{fs, os::unix::fs::DirBuilderExt, path::Path};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Error {
    Invalid,
    Conflict,
    Cancelled,
    Internal,
    NotFound,
    Settings,
}
pub(super) type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, serde::Serialize, PartialEq)]
pub(super) struct Reply {
    pub(super) value: Value,
    pub(super) events: Vec<Value>,
}
impl Reply {
    pub(super) fn new(value: Value) -> Self {
        Self {
            value,
            events: vec![],
        }
    }
    pub(super) fn size(&self) -> Result<usize> {
        serde_json::to_vec(self)
            .map(|b| b.len())
            .map_err(|_| Error::Internal)
    }
}
pub(super) struct Reads {
    settings: settings::Settings,
    offline: offline::Offline,
    previews: previews::Previews,
}
pub(super) fn bounded(channel: &str, payload: &Value) -> bool {
    channel.len() <= 128
        && serde_json::to_vec(payload)
            .is_ok_and(|p| p.len() + channel.len() + 32 <= protocol::MAX_REQUEST_FRAME_BYTES)
}
impl Reads {
    pub(super) fn git_settings(&self) -> Result<(Value, u64)> {
        self.settings.git_settings()
    }
    pub(super) fn default_harness(&self) -> Result<Value> {
        self.settings.default_harness()
    }
    pub(super) fn workspace(db: &Connection) -> Result<Value> {
        Self::workspace_by_id(db, crate::diff::WORKSPACE)
    }
    pub(super) fn workspace_by_id(db: &Connection, id: &str) -> Result<Value> {
        models::read(db, "workspace:get", &serde_json::json!({"id":id}))
    }

    pub(super) fn new(root: &Path) -> Result<Self> {
        Self::with_witness(root, Default::default())
    }
    pub(super) fn with_witness(root: &Path, witness: std::sync::Arc<Witness>) -> Result<Self> {
        let dir = |name: &str| {
            let path = root.join(name);
            match fs::DirBuilder::new().mode(0o700).create(&path) {
                Ok(()) => (),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
                _ => return Err(Error::Internal),
            }
            if !path.is_dir() || path.canonicalize().ok().as_ref() != Some(&path) {
                return Err(Error::Internal);
            }
            Ok(path)
        };
        Ok(Self {
            settings: settings::Settings::new(&dir("settings")?)?,
            offline: offline::Offline::with_witness(&dir("offline")?, witness)?,
            previews: Default::default(),
        })
    }
    pub(super) fn retire(&mut self) {
        self.settings.retire();
        self.offline.retire();
    }
    pub(super) fn dispatch(
        &mut self,
        db: &mut Connection,
        channel: &str,
        payload: &Value,
        authorize: &dyn Fn() -> Result<()>,
    ) -> Result<Reply> {
        if !bounded(channel, payload) {
            return Err(Error::Invalid);
        }
        let reply = match channel {
            name if settings_boundary::ROUTES.contains(&name) => {
                self.settings.dispatch(db, name, payload, authorize)?
            }
            offline_agents::ROUTE | offline_environment::ROUTE | offline_integrations::ROUTE => {
                self.offline.dispatch(db, channel, payload, authorize)?
            }
            crate::analytics::DASHBOARD => self.previews.dashboard(payload)?,
            name if crate::offline_github::Read::parse(name).is_some() => {
                self.previews.github(name, payload)?
            }
            _ => Reply::new(models::read(db, channel, payload)?),
        };
        if reply.size()? > protocol::MAX_RESPONSE_FRAME_BYTES {
            return Err(Error::Internal);
        }
        Ok(reply)
    }
}
