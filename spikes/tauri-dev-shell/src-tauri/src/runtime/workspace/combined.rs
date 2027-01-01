//! Only the trusted launcher observes Git, before terminal handoff. The
//! caller verifies the checkout, registration and timestamps on both sides
//! of capture and delivery. No query path ever reaches an OS operation.
mod files;
mod projection;
mod tests;

use super::process::git;
use crate::{
    diff,
    runtime::reads::{Error, Result},
};
use serde_json::{json, Value};
use std::{fs::File, io};

const README: &str = "README.md";
const ORIGINAL: &str = "# Disposable Tauri development workspace\n";
const EDITED: &str = "# Disposable Tauri development workspace\n\nTracked comparison edit.\n";
const MAX_SIDE: usize = 64 * 1024;
const MAX_PATCH: usize = 128 * 1024;
const MAX_RESPONSE: usize = 1024 * 1024 - 4096;

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}
fn require(valid: bool) -> io::Result<()> {
    if valid {
        Ok(())
    } else {
        Err(invalid())
    }
}

#[derive(Clone, Debug)]
pub(super) struct Snapshot {
    list: Value,
    previews: Vec<Value>,
    feed: u64,
    latest: u64,
    listed: Option<u64>,
}

fn positive(value: &Value) -> Result<u64> {
    value
        .as_u64()
        .filter(|id| (1..=diff::MAX_SAFE).contains(id))
        .ok_or(Error::Invalid)
}

impl Snapshot {
    pub(super) fn retire(&mut self) {
        self.listed = None;
    }
    pub(super) fn dispatch(&mut self, channel: &str, payload: &Value) -> Result<Value> {
        let refresh = match channel {
            diff::QUERY if diff::exact(payload, &["feed", "ticket", "arg"]) => true,
            diff::FILE if diff::exact(payload, &["feed", "ticket", "list", "arg"]) => false,
            _ => return Err(Error::Invalid),
        };
        let feed = positive(&payload["feed"])?;
        let ticket = positive(&payload["ticket"])?;
        if feed < self.feed {
            return Err(Error::Conflict);
        }
        if feed != self.feed {
            self.retire();
            self.feed = feed;
        }
        if ticket <= self.latest {
            return Err(Error::Conflict);
        }
        self.latest = ticket;
        if refresh {
            self.retire()
        }
        let arg = &payload["arg"];
        let mut query = json!({"workspaceId":diff::WORKSPACE,"targetRef":"main","scope":{"kind":"uncommitted"}});
        if !refresh {
            query["path"] = arg.get("path").ok_or(Error::Invalid)?.clone();
        }
        if *arg != query {
            return Err(Error::Invalid);
        }
        if refresh {
            self.listed = Some(ticket);
            return Ok(self.list.clone());
        }
        if self.listed != Some(positive(&payload["list"])?) || !diff::path(&arg["path"]) {
            return Err(Error::Conflict);
        }
        self.previews
            .iter()
            .find(|v| v["path"] == arg["path"])
            .cloned()
            .ok_or(Error::Conflict)
    }
}

pub(super) fn capture(cwd: &File, current: &dyn Fn() -> bool) -> io::Result<Snapshot> {
    observe(cwd, current, true)
}

fn observe(cwd: &File, current: &dyn Fn() -> bool, ordinary: bool) -> io::Result<Snapshot> {
    // Richer fixture shapes are exercised by private tests only.
    let pins = files::Pins::open(cwd, ordinary)?;
    let run = |args: &[&str]| {
        pins.verify()?;
        let output = git(cwd, args, current)?;
        pins.verify()?;
        Ok::<_, io::Error>(output)
    };
    let working = pins.read()?;
    let status = run(&["status", "--porcelain=v1", "-z"])?;
    if ordinary {
        let readme = working.get(README).ok_or_else(invalid)?;
        require(
            (readme == ORIGINAL.as_bytes() && status.is_empty())
                || (readme == EDITED.as_bytes() && status == b" M README.md\0"),
        )?;
        // A clean status alone cannot rule out an extra committed entry or
        // a non-regular index mode. Require the same lone stage-zero blob.
        let tree = run(&["ls-tree", "-r", "-z", "HEAD"])?;
        let digest = tree
            .strip_prefix(b"100644 blob ")
            .and_then(|v| v.strip_suffix(b"\tREADME.md\0"))
            .ok_or_else(invalid)?;
        require(digest.len() == 40 && digest.iter().all(u8::is_ascii_hexdigit))?;
        require(
            run(&["ls-files", "--stage", "-z"])?
                == [&b"100644 "[..], digest, b" 0\tREADME.md\0"].concat(),
        )?;
        require(
            run(&["cat-file", "blob", "HEAD:README.md"])? == ORIGINAL.as_bytes()
                && run(&["cat-file", "blob", ":README.md"])? == ORIGINAL.as_bytes(),
        )?;
    }
    let snapshot = projection::project(&run, &working, &status)?;
    require(
        current() && status == run(&["status", "--porcelain=v1", "-z"])? && pins.read()? == working,
    )?;
    Ok(snapshot)
}
