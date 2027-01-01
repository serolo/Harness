use super::*;
use std::cell::RefCell;

pub(super) fn service(shared: &Shared, job: &Job, db: &mut Store, name: &str, payload: &Value) {
    let settings = match name {
        "settings:set" => Some((0, true)),
        "settings:getEffective" if payload.is_null() => Some((0, false)),
        "settings:setProject" | "settings:setProjectLayer" => Some((1, true)),
        "settings:getProject" => Some((1, false)),
        _ => None,
    };
    let current =
        |state: &State| state.authorize(job.scope).is_ok() && state.pending.contains_key(&job.id);
    // Acquire once at the effect boundary. Retirement and ticket expiry share
    // this lock. A write remains fenced until an acknowledged result or reread.
    let permit = RefCell::new(None);
    let authorize = || {
        if permit.borrow().is_some() {
            return Ok(());
        }
        let mut state = shared.lock();
        if !current(&state) {
            if state.authorize(job.scope).is_ok()
                && Selector::from_job(&job.operation).is_some_and(|old| {
                    state.pending.iter().any(|(id, item)| {
                        *id > job.id && item.selector.as_ref().is_some_and(|new| new.cancels(&old))
                    })
                })
            {
                return Err(reads::Error::Cancelled);
            }
            return Err(reads::Error::Conflict);
        }
        if let Some((index, true)) = settings {
            if state.unconfirmed[index].is_some() {
                return Err(reads::Error::Conflict);
            }
            state.unconfirmed[index] = Some(job.id);
        }
        permit.replace(Some(state));
        Ok(())
    };
    let blocked =
        settings.is_some_and(|(i, write)| write && shared.lock().unconfirmed[i].is_some());
    let denied = shared
        .lock()
        .pending
        .get(&job.id)
        .is_none_or(|item| item.access == Access::Denied);
    let result = if blocked || denied {
        Err(reads::Error::Conflict)
    } else {
        db.dispatch(name, payload, &authorize, &|| current(&shared.lock()))
    };
    let mut state = permit.into_inner().unwrap_or_else(|| shared.lock());
    if !current(&state) {
        return;
    }
    let bytes = result
        .as_ref()
        .map_or(32, |reply| reply.size().unwrap_or(usize::MAX));
    let admitted = admit_reply(state.buffered_bytes(), bytes);
    if let Some(pending) = state.pending.get_mut(&job.id) {
        pending.result = Some(admitted.map(|()| "ok"));
        if admitted.is_ok() {
            pending.checkout_revision = db.checkout_revision();
            pending.service = Some(result);
            pending.bytes = bytes;
            pending.settings = settings;
        }
        shared.changed.notify_all();
    }
}

// Retain only the bounded internal selector until delivery. An interrupt
// revokes the original permit even if the serial worker is currently parked.
#[derive(Debug)]
pub(super) struct Selector(&'static str, Value);
impl Selector {
    pub(super) fn from_job(op: &Operation) -> Option<Self> {
        let Operation::Service(name, p) = op else {
            return None;
        };
        if !matches!(
            *name,
            crate::offline_agents::ROUTE
                | crate::offline_integrations::ROUTE
                | crate::offline_environment::ROUTE
                | crate::analytics::DASHBOARD
        ) && crate::offline_github::Read::parse(name).is_none()
        {
            return None;
        }
        Some(Self(name, p.clone()))
    }
    pub(super) fn cancels(&self, other: &Self) -> bool {
        let Self(channel, p) = self;
        let Self(prior, old) = other;
        if channel != prior
            || p["action"] != "cancel"
            || !(old["action"] == "complete" || old["action"] == "commit")
        {
            return false;
        }
        let mut expected = old.clone();
        expected["action"] = Value::from("cancel");
        expected == *p
            && match *channel {
                crate::offline_agents::ROUTE => {
                    crate::diff::exact(p, &["action", "revision", "token", "provider"])
                        && p["token"]
                            .as_str()
                            .is_some_and(crate::offline_agents::valid_token)
                        && crate::offline_agents::selector::<crate::offline_agents::Provider>(
                            &p["provider"],
                        )
                        .is_some()
                }
                crate::offline_integrations::ROUTE => {
                    crate::offline_integrations::Action::parse(p).is_some()
                }
                crate::offline_environment::ROUTE => {
                    crate::offline_environment::Action::parse(p).is_some()
                }
                _ => false,
            }
    }
    pub(super) fn replaces(&self, other: &Self) -> bool {
        use crate::{
            analytics, diff, offline_agents, offline_environment, offline_github,
            offline_integrations,
        };
        let Self(channel, p) = self;
        let Self(prior, old) = other;
        let valid = |v: &Value| {
            v.as_u64()
                .is_some_and(|n| (1..=diff::MAX_SAFE).contains(&n))
        };
        let newer = || {
            valid(&p["feed"])
                && valid(&p["ticket"])
                && p["feed"].as_u64() >= old["feed"].as_u64()
                && p["ticket"].as_u64() > old["ticket"].as_u64()
        };
        match *channel {
            analytics::DASHBOARD => {
                channel == prior
                    && analytics::valid_request(&p["arg"])
                    && diff::exact(p, &["arg", "epoch", "ticket", "feed"])
                    && p["epoch"] == old["epoch"]
                    && newer()
                    && (p["feed"] != old["feed"] || p["arg"]["scope"] == old["arg"]["scope"])
            }
            offline_agents::ROUTE => {
                channel == prior
                    && p["action"] == "read"
                    && diff::exact(p, &["action", "provider"])
                    && offline_agents::selector::<offline_agents::Provider>(&p["provider"])
                        .is_some()
            }
            offline_integrations::ROUTE | offline_environment::ROUTE => {
                channel == prior && p["action"] == "read" && diff::exact(p, &["action"])
            }
            _ => {
                offline_github::Read::parse(channel).is_some_and(|r| r.arg() == p["arg"])
                    && offline_github::Read::parse(prior).is_some()
                    && diff::exact(p, &["arg", "feed", "ticket"])
                    && newer()
                    && (channel == prior || p["feed"] != old["feed"])
            }
        }
    }
}
