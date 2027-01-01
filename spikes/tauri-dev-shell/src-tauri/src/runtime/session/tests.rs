use super::*;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    mpsc, Arc,
};
use std::time::{Duration, Instant};

// Timeouts bound a broken implementation. No ordering depends on a sleep.
const DEADLINE: Duration = Duration::from_secs(5);

fn ready() -> Session {
    let mut session = Session::new();
    session.start().unwrap();
    assert_eq!(session.phase(), Phase::Ready);
    assert_eq!(session.live_workers(), 2);
    session
}

fn park_worker(session: &mut Session) -> (Ticket, mpsc::Sender<()>) {
    let (entered, started) = mpsc::channel();
    let (resume, release) = mpsc::channel();
    let ticket = session
        .submit(session.scope(), Operation::Block { entered, release })
        .unwrap();
    started
        .recv_timeout(DEADLINE)
        .expect("worker entered blocking job");
    (ticket, resume)
}

fn eventually(mut condition: impl FnMut() -> bool) {
    let until = Instant::now() + DEADLINE;
    while !condition() {
        assert!(
            Instant::now() < until,
            "lifecycle transition failed to complete"
        );
        std::thread::yield_now();
    }
}

#[test]
fn ping_requires_active_session_and_closes_permanently_on_shutdown() {
    let mut session = Session::new();
    assert_eq!(session.phase(), Phase::Starting);
    assert_eq!(
        session
            .submit(session.scope(), Operation::Ping)
            .unwrap_err(),
        Fault::Unavailable
    );
    session.start().unwrap();
    let owner = session.scope();
    let ping = Operation::parse(br#"{"channel":"app:ping","payload":null}"#).unwrap();
    let ticket = session.submit(owner, ping).unwrap();
    assert_eq!(session.receive(ticket), Ok("ok"));
    assert_eq!(session.buffered_bytes(), 0);
    session.shutdown(DEADLINE).unwrap();
    assert_eq!(session.phase(), Phase::Stopped);
    assert_eq!(session.live_workers(), 0);
    assert!(session.submit(owner, Operation::Ping).is_err());
    assert!(session.start().is_err());
    assert!(session.recover(DEADLINE).is_err());
}

#[test]
fn ping_parser_rejects_unknown_fields_non_null_arguments_and_private_controls() {
    for arg in [
        "",
        "null",
        r#"["app:ping",null]"#,
        r#"{"channel":"app:ping"}"#,
        r#"{"channel":"app:ping","payload":{}}"#,
        r#"{"channel":"app:ping","payload":null,"checkout":7}"#,
        r#"{"channel":"app:ping","payload":null,"payload":null}"#,
        r#"{"channel":"crash","payload":null}"#,
        r#"{"channel":"app:ping","payload":null} {}"#,
    ] {
        assert!(
            matches!(Operation::parse(arg.as_bytes()), Err(Fault::Invalid)),
            "{arg}"
        );
    }
    let mut max = br#"{"channel":"app:ping","payload":null}"#.to_vec();
    max.resize(64 * 1024, b' ');
    assert!(matches!(Operation::parse(&max), Ok(Operation::Ping)));
    max.push(b' ');
    assert!(matches!(Operation::parse(&max), Err(Fault::Invalid)));
}

#[test]
fn reply_limits_apply_individually_and_across_pending_deliveries() {
    let mib = 1024 * 1024;
    assert_eq!(admit_reply(mib, mib), Ok(()));
    assert_eq!(admit_reply(0, mib + 1), Err(Fault::Invalid));
    assert_eq!(admit_reply(mib + 1, mib), Err(Fault::Overloaded));
    assert_eq!(admit_reply(usize::MAX, 1), Err(Fault::Overloaded));
}

#[test]
fn every_identity_component_is_required_for_admission_and_cancellation() {
    let mut session = ready();
    let owner = session.scope();
    let stream = session.submit(owner, Operation::Stream).unwrap();
    for wrong in [
        Scope {
            session: owner.session ^ 1,
            ..owner
        },
        Scope {
            document: owner.document ^ 1,
            ..owner
        },
        Scope {
            generation: owner.generation ^ 1,
            ..owner
        },
        Scope {
            feed: owner.feed ^ 1,
            ..owner
        },
        Scope {
            checkout: owner.checkout ^ 1,
            ..owner
        },
    ] {
        assert_eq!(
            session.submit(wrong, Operation::Ping).unwrap_err(),
            Fault::Stale
        );
        assert_eq!(session.cancel(wrong, &stream), Err(Fault::Stale));
    }
    session.cancel(owner, &stream).unwrap();
    assert_eq!(session.cancel(owner, &stream), Err(Fault::Stale));
    assert_eq!(session.receive(stream), Err(Fault::Cancelled));
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn saturated_serial_worker_refuses_overflow_without_losing_accepted_jobs() {
    let mut session = ready();
    let (blocker, resume) = park_worker(&mut session);
    let owner = session.scope();
    let writes = Arc::new(AtomicUsize::new(0));
    let mut accepted = Vec::new();
    for _ in 0..QUEUE_CAPACITY {
        accepted.push(
            session
                .submit(owner, Operation::Commit(writes.clone()))
                .unwrap(),
        );
    }
    assert_eq!(
        session
            .submit(owner, Operation::Commit(writes.clone()))
            .unwrap_err(),
        Fault::Overloaded
    );
    assert_eq!(writes.load(Ordering::SeqCst), 0);
    resume.send(()).unwrap();
    assert_eq!(session.receive(blocker), Ok("ok"));
    for ticket in accepted {
        assert_eq!(session.receive(ticket), Ok("ok"));
    }
    assert_eq!(writes.load(Ordering::SeqCst), QUEUE_CAPACITY);
    assert_eq!(session.buffered_bytes(), 0);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn retirement_revokes_a_queued_write_before_it_can_commit() {
    let mut session = ready();
    let (blocker, resume) = park_worker(&mut session);
    let owner = session.scope();
    let writes = Arc::new(AtomicUsize::new(0));
    let write = session
        .submit(owner, Operation::Commit(writes.clone()))
        .unwrap();
    session.retire();
    let replacement = session.scope();
    assert_ne!(replacement.document, owner.document);
    assert_ne!(replacement.feed, owner.feed);
    assert_eq!(
        session.submit(owner, Operation::Ping).unwrap_err(),
        Fault::Stale
    );
    resume.send(()).unwrap();
    assert_eq!(session.receive(blocker), Err(Fault::Stale));
    assert_eq!(session.receive(write), Err(Fault::Stale));
    // The serial queue must have passed the rejected commit before checking its effects.
    let fresh = session.submit(replacement, Operation::Ping).unwrap();
    assert_eq!(session.receive(fresh), Ok("ok"));
    assert_eq!(writes.load(Ordering::SeqCst), 0);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn completed_reply_is_not_delivered_to_a_replacement_document() {
    let mut session = ready();
    let reply = session.submit(session.scope(), Operation::Ping).unwrap();
    eventually(|| session.buffered_bytes() > 0);
    session.retire();
    assert_eq!(session.receive(reply), Err(Fault::Stale));
    assert_eq!(session.buffered_bytes(), 0);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn stream_slots_are_bounded_and_cancellation_is_per_owner_and_ticket() {
    let mut session = ready();
    let owner = session.scope();
    let mut other = ready();
    let foreign = other.submit(other.scope(), Operation::Stream).unwrap();
    let streams: Vec<_> = (0..4)
        .map(|_| session.submit(owner, Operation::Stream).unwrap())
        .collect();
    assert_eq!(
        session.submit(owner, Operation::Stream).unwrap_err(),
        Fault::Overloaded
    );
    assert_eq!(session.cancel(owner, &foreign), Err(Fault::Stale));
    // The independent serial worker should still progress under stream pressure.
    let ping = session.submit(owner, Operation::Ping).unwrap();
    assert_eq!(session.receive(ping), Ok("ok"));
    for stream in streams {
        session.cancel(owner, &stream).unwrap();
        assert_eq!(session.receive(stream), Err(Fault::Cancelled));
    }
    other.cancel(other.scope(), &foreign).unwrap();
    assert_eq!(other.receive(foreign), Err(Fault::Cancelled));
    let _pending = other.submit(other.scope(), Operation::Stream).unwrap();
    other.shutdown(DEADLINE).unwrap();
    assert_eq!(other.live_workers(), 0);

    session.shutdown(DEADLINE).unwrap();
    assert_eq!(session.live_workers(), 0);
}

#[test]
fn a_lost_reply_is_not_replayed_after_the_single_allowed_recovery() {
    let mut session = ready();
    let owner = session.scope();
    let writes = Arc::new(AtomicUsize::new(0));
    let ambiguous = session
        .submit(owner, Operation::Commit(writes.clone()))
        .unwrap();
    eventually(|| session.buffered_bytes() > 0);
    assert_eq!(writes.load(Ordering::SeqCst), 1);
    let crash = session.submit(owner, Operation::Crash).unwrap();
    assert_eq!(session.receive(crash), Err(Fault::Failed));
    assert_eq!(session.phase(), Phase::Failed);
    assert_eq!(
        session.submit(owner, Operation::Ping).unwrap_err(),
        Fault::Unavailable
    );
    session.recover(DEADLINE).unwrap();
    let next = session.scope();
    assert_eq!(next.generation, owner.generation + 1);
    assert_eq!(session.live_workers(), 2);
    assert_eq!(
        session.submit(owner, Operation::Ping).unwrap_err(),
        Fault::Stale
    );
    assert_eq!(session.receive(ambiguous), Err(Fault::Stale));
    let ping = session.submit(next, Operation::Ping).unwrap();
    assert_eq!(session.receive(ping), Ok("ok"));
    assert_eq!(writes.load(Ordering::SeqCst), 1);

    let second = session.submit(next, Operation::Crash).unwrap();
    assert_eq!(session.receive(second), Err(Fault::Failed));
    assert_eq!(session.recover(DEADLINE), Err(Fault::Failed));
    assert_eq!(session.phase(), Phase::Failed);
    assert!(session.start().is_err());
    assert_eq!(
        session.submit(next, Operation::Ping).unwrap_err(),
        Fault::Unavailable
    );
    assert_eq!(session.scope().generation, next.generation);
}

#[test]
fn failed_shutdown_blocks_replacement_even_after_the_old_worker_exits() {
    let mut session = ready();
    let owner = session.scope();
    let (pending, resume) = park_worker(&mut session);
    assert_eq!(session.shutdown(Duration::ZERO), Err(Fault::Failed));
    assert_eq!(session.phase(), Phase::Failed);
    assert_eq!(
        session.submit(owner, Operation::Ping).unwrap_err(),
        Fault::Unavailable
    );
    resume.send(()).unwrap();
    assert_eq!(session.receive(pending), Err(Fault::Failed));
    eventually(|| session.live_workers() == 0);
    assert_eq!(session.recover(DEADLINE), Err(Fault::Failed));
    assert!(session.start().is_err());
    assert_eq!(session.scope().generation, owner.generation);
}

#[test]
fn crash_does_not_start_a_new_generation_while_a_prior_worker_is_stuck() {
    let mut session = ready();
    let owner = session.scope();
    let (_blocking_job, resume) = park_worker(&mut session);
    let writes = Arc::new(AtomicUsize::new(0));
    let _queued = session
        .submit(owner, Operation::Commit(writes.clone()))
        .unwrap();
    let crash = session.submit(owner, Operation::Crash).unwrap();
    assert_eq!(session.receive(crash), Err(Fault::Failed));
    assert_eq!(session.recover(Duration::ZERO), Err(Fault::Failed));
    assert_eq!(session.scope().generation, owner.generation);
    assert_eq!(
        session.submit(owner, Operation::Ping).unwrap_err(),
        Fault::Unavailable
    );
    resume.send(()).unwrap();
    eventually(|| session.live_workers() == 0);
    assert_eq!(writes.load(Ordering::SeqCst), 0);
    assert_eq!(session.recover(DEADLINE), Err(Fault::Failed));
    assert_eq!(session.phase(), Phase::Failed);
}

#[test]
fn undelivered_results_count_toward_the_live_limit_until_consumed() {
    let mut session = ready();
    let owner = session.scope();
    let mut pending = Vec::new();
    for count in 1..=32 {
        pending.push(session.submit(owner, Operation::Ping).unwrap());
        eventually(|| session.buffered_bytes() == count * "ok".len());
    }
    assert_eq!(
        session.submit(owner, Operation::Ping).unwrap_err(),
        Fault::Overloaded
    );
    assert_eq!(session.receive(pending.pop().unwrap()), Ok("ok"));
    let replacement = session.submit(owner, Operation::Ping).unwrap();
    assert_eq!(session.cancel(owner, &replacement), Err(Fault::Stale));
    assert_eq!(session.receive(replacement), Ok("ok"));
    drop(pending);
    assert_eq!(session.buffered_bytes(), 0);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn document_replacement_cannot_reset_the_generation_request_limit() {
    let mut session = ready();
    let owner = session.scope();
    for _ in 0..4096 {
        let ping = session.submit(owner, Operation::Ping).unwrap();
        assert_eq!(session.receive(ping), Ok("ok"));
    }
    session.retire();
    assert_eq!(
        session
            .submit(session.scope(), Operation::Ping)
            .unwrap_err(),
        Fault::Overloaded
    );
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn backend_cannot_rebind_after_retirement_and_returns_sanitized_errors() {
    let session = ready();
    let backend = session.backend();
    assert_eq!(backend.ping().unwrap(), "ok");
    let stream = backend.open(()).unwrap();
    session.retire();
    let denied = serde_json::json!({
        "__appError":true, "code":"conflict", "message":"development shell request unavailable"
    });
    for error in [
        backend.ping().unwrap_err(),
        backend.open(()).unwrap_err(),
        backend.cancel(&stream).unwrap_err(),
    ] {
        assert_eq!(serde_json::to_value(error).unwrap(), denied);
    }
    assert_eq!(session.backend().ping().unwrap(), "ok");
}

#[test]
fn timed_out_wait_revokes_a_queued_commit_and_does_not_block_shutdown() {
    let mut session = ready();
    let (barrier, release) = park_worker(&mut session);
    let writes = Arc::new(AtomicUsize::new(0));
    let job = session
        .submit(session.scope(), Operation::Commit(writes.clone()))
        .unwrap();
    assert_eq!(
        session.receive_with_timeout(job, Duration::from_millis(5)),
        Err(Fault::Unavailable)
    );
    release.send(()).unwrap();
    assert_eq!(session.receive(barrier), Ok("ok"));
    // FIFO ping fences the earlier commit attempt.
    assert_eq!(session.backend().ping().unwrap(), "ok");
    assert_eq!(writes.load(Ordering::SeqCst), 0);
    session.shutdown(DEADLINE).unwrap();
    assert_eq!(session.live_workers(), 0);
}

mod settings_delivery {
    use super::*;
    use serde_json::json;

    fn start() -> Session {
        let mut session = Session::development().unwrap();
        session.start().unwrap();
        session
    }

    fn theme(value: &str) -> Value {
        json!({"layer":"user","keyPath":"appearance.theme","value":value})
    }

    fn call(session: &Session, name: &'static str, payload: Value) -> reads::Result<reads::Reply> {
        session.request(session.scope(), name, payload).unwrap()
    }

    fn read_theme(session: &Session) -> Value {
        let reply = call(session, "settings:getEffective", Value::Null).unwrap();
        assert!(reply.events.is_empty());
        reply.value["appearance"]["theme"].clone()
    }

    #[test]
    fn retirement_loses_the_reply_but_preserves_the_commit_until_a_fresh_read() {
        let mut session = start();
        let owner = session.scope();
        let lost = session
            .submit(owner, Operation::Service("settings:set", theme("light")))
            .unwrap();
        eventually(|| session.buffered_bytes() > 0);
        session.retire();
        assert_eq!(session.take(lost, DEADLINE), Err(Fault::Stale));
        assert_eq!(session.buffered_bytes(), 0);
        assert_eq!(
            session.request(owner, "settings:getEffective", Value::Null),
            Err(Fault::Stale)
        );

        // A project snapshot or invalid user read cannot acknowledge a user write.
        call(
            &session,
            "settings:getProject",
            json!({"projectId":"dev-project"}),
        )
        .unwrap();
        assert_eq!(
            call(&session, "settings:getEffective", json!({"extra":true})),
            Err(reads::Error::Invalid)
        );
        assert_eq!(
            call(&session, "settings:set", theme("dark")),
            Err(reads::Error::Conflict)
        );
        assert_eq!(read_theme(&session), "light");
        let update = call(&session, "settings:set", theme("dark")).unwrap();
        assert_eq!(update.value["appearance"]["theme"], "dark");
        assert_eq!(
            update.events,
            vec![json!({"channel":"settings:changed","payload":{}})]
        );
        assert!(call(&session, "settings:set", theme("dark"))
            .unwrap()
            .events
            .is_empty());
        session.shutdown(DEADLINE).unwrap();
    }

    #[test]
    fn recovery_requires_independent_user_and_project_reads_before_writing() {
        let mut session = start();
        let owner = session.scope();
        let project = json!({"projectId":"dev-project"});
        let write = json!({"projectId":"dev-project","keyPath":"delegation.bulkReader.minLines","value":550});
        call(&session, "settings:set", theme("light")).unwrap();
        let lost = session
            .submit(
                owner,
                Operation::Service("settings:setProject", write.clone()),
            )
            .unwrap();
        eventually(|| session.buffered_bytes() > 0);
        let crash = session.submit(owner, Operation::Crash).unwrap();
        assert_eq!(session.receive(crash), Err(Fault::Failed));
        session.recover(DEADLINE).unwrap();
        assert_eq!(session.take(lost, DEADLINE), Err(Fault::Stale));
        assert_eq!(
            call(&session, "settings:set", theme("dark")),
            Err(reads::Error::Conflict)
        );
        assert_eq!(read_theme(&session), "light");
        assert_eq!(
            call(&session, "settings:setProject", write.clone()),
            Err(reads::Error::Conflict)
        );
        let reply = call(&session, "settings:getProject", project).unwrap();
        assert_eq!(
            reply.value["settings"]["delegation"]["bulkReader"]["minLines"],
            550
        );
        assert!(reply.events.is_empty());
        assert!(call(&session, "settings:setProject", write)
            .unwrap()
            .events
            .is_empty());
        session.shutdown(DEADLINE).unwrap();
    }

    #[test]
    fn collecting_an_older_read_does_not_acknowledge_a_later_lost_write() {
        let mut session = start();
        let owner = session.scope();
        let earlier = session
            .submit(
                owner,
                Operation::Service("settings:getEffective", Value::Null),
            )
            .unwrap();
        eventually(|| session.buffered_bytes() > 0);
        let first_bytes = session.buffered_bytes();
        let lost = session
            .submit(owner, Operation::Service("settings:set", theme("light")))
            .unwrap();
        eventually(|| session.buffered_bytes() > first_bytes);
        drop(lost);
        let old = session.take(earlier, DEADLINE).unwrap().unwrap().unwrap();
        assert_eq!(old.value["appearance"]["theme"], "dark");
        assert_eq!(
            call(&session, "settings:set", theme("dark")),
            Err(reads::Error::Conflict)
        );
        assert_eq!(read_theme(&session), "light");
        session.shutdown(DEADLINE).unwrap();
    }

    #[test]
    fn retirement_before_dispatch_revokes_a_queued_settings_change() {
        let mut session = start();
        let (blocker, resume) = park_worker(&mut session);
        let write = session
            .submit(
                session.scope(),
                Operation::Service("settings:set", theme("light")),
            )
            .unwrap();
        session.retire();
        resume.send(()).unwrap();
        assert_eq!(session.take(blocker, DEADLINE), Err(Fault::Stale));
        assert_eq!(session.take(write, DEADLINE), Err(Fault::Stale));
        // This read and the queued write share the serial store worker.
        assert_eq!(read_theme(&session), "dark");
        session.shutdown(DEADLINE).unwrap();
    }
}

#[test]
fn matching_cancel_supersedes_queued_completion_at_capacity() {
    use serde_json::json;
    let mut session = Session::development().unwrap();
    session.start().unwrap();
    let owner = session.scope();
    let route = crate::offline_agents::ROUTE;
    let request = |state: &Value, action: &str| json!({"action":action,"provider":"codex","token":state["token"],"revision":state["revision"]});
    let initial = session
        .request(owner, route, json!({"action":"read","provider":"codex"}))
        .unwrap()
        .unwrap();
    let begun = session
        .request(owner, route, request(&initial.value, "begin"))
        .unwrap()
        .unwrap();
    let (_barrier, release) = park_worker(&mut session);
    let complete = session
        .submit(
            owner,
            Operation::Service(route, request(&begun.value, "complete")),
        )
        .unwrap();
    let _fill: Vec<_> = (1..QUEUE_CAPACITY)
        .map(|_| session.submit(owner, Operation::Ping).unwrap())
        .collect();
    assert_eq!(
        session.submit(owner, Operation::Ping).unwrap_err(),
        Fault::Overloaded
    );
    let cancel = session
        .submit(
            owner,
            Operation::Service(route, request(&begun.value, "cancel")),
        )
        .unwrap();
    release.send(()).unwrap();
    assert_eq!(session.take(complete, DEADLINE), Err(Fault::Stale));
    let reply = session.take(cancel, DEADLINE).unwrap().unwrap().unwrap();
    assert_eq!(reply.value["pending"], false);
    assert_eq!(reply.value["revision"], 0);
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn newer_preview_retires_buffered_reply_and_legacy_receive_rejects_services() {
    use serde_json::json;
    let mut session = Session::development().unwrap();
    session.start().unwrap();
    let owner = session.scope();
    let request = |ticket| {
        Operation::Service(
            "github:listPrs",
            json!({"feed":1,"ticket":ticket,"arg":{"projectId":"dev-project"}}),
        )
    };
    let older = session.submit(owner, request(1)).unwrap();
    eventually(|| session.buffered_bytes() > 0);
    let current = session.submit(owner, request(2)).unwrap();
    assert_eq!(session.take(older, DEADLINE), Err(Fault::Stale));
    assert_eq!(
        session
            .take(current, DEADLINE)
            .unwrap()
            .unwrap()
            .unwrap()
            .value[0]["number"],
        12
    );
    let unknown = session
        .submit(owner, Operation::Service("run:start", Value::Null))
        .unwrap();
    assert_eq!(session.receive(unknown), Err(Fault::Invalid));
    session.shutdown(DEADLINE).unwrap();
}

#[test]
fn workspace_grants_require_collection_and_revoke_buffered_lists() {
    use crate::diff;
    use serde_json::json;
    let mut s = Session::development().unwrap();
    s.start().unwrap();
    let scope = s.scope();
    let query = |ticket| json!({"feed":1,"ticket":ticket,"arg":{"workspaceId":diff::WORKSPACE,"targetRef":"main","scope":{"kind":"uncommitted"}}});
    let id = json!({"id":diff::WORKSPACE});
    let pending = |route, p| {
        let t = s.submit(scope, Operation::Service(route, p)).unwrap();
        eventually(|| s.buffered_bytes() > 0);
        t
    };
    let call = |route, p| s.request(scope, route, p).unwrap();
    call(
        "settings:set",
        json!({"layer":"user","keyPath":"git.deleteWorktreeOnArchive","value":false}),
    )
    .unwrap();
    drop(pending("workspace:archivePreview", id.clone()));
    assert_eq!(
        call("workspace:archive", id.clone()),
        Err(reads::Error::Conflict)
    );
    let first = pending(diff::QUERY, query(1));
    let reply = call(diff::QUERY, query(2)).unwrap();
    assert_eq!(
        reply.value,
        json!({"files":[],"headRef":"HEAD","baseRef":"HEAD"})
    );
    assert_eq!(s.take(first, DEADLINE), Err(Fault::Stale));
    let mut wrong = query(3);
    wrong["feed"] = json!(2);
    assert_eq!(call(diff::QUERY, wrong), Err(reads::Error::Conflict));
    drop(pending(diff::QUERY, query(3)));
    assert_eq!(s.shared.lock().listed, None);
    call("workspace:archivePreview", id.clone()).unwrap();
    let buffered = pending(diff::QUERY, query(4));
    call("workspace:archive", id).unwrap();
    assert_eq!(s.take(buffered, DEADLINE), Err(Fault::Stale));
    assert_eq!(call(diff::QUERY, query(5)), Err(reads::Error::Conflict));
    s.shutdown(DEADLINE).unwrap();
}

#[test]
fn overloaded_workspace_refresh_revokes_the_prior_list() {
    use serde_json::json;
    let mut s = Session::development().unwrap();
    s.start().unwrap();
    let owner = s.scope();
    let query = |ticket| json!({"feed":1,"ticket":ticket,"arg":{"workspaceId":"dev-workspace","targetRef":"main","scope":{"kind":"uncommitted"}}});
    s.request(owner, crate::diff::QUERY, query(1))
        .unwrap()
        .unwrap();
    assert_eq!(s.shared.lock().listed, Some(1));
    let (_parked, release) = park_worker(&mut s);
    let _full: Vec<_> = (0..QUEUE_CAPACITY)
        .map(|_| s.submit(owner, Operation::Ping).unwrap())
        .collect();
    assert_eq!(
        s.request(owner, crate::diff::QUERY, query(2)),
        Err(Fault::Overloaded)
    );
    let listed = s.shared.lock().listed;
    release.send(()).unwrap();
    s.shutdown(DEADLINE).unwrap();
    assert_eq!(listed, None);
}
