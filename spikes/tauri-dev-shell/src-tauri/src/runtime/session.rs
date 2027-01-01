//! Private lifecycle model. No renderer grants or native resources enter this prototype.
use super::{
    reads,
    storage::{Storage, Store},
    Backend,
};
use crate::broker::DevShellError;
use crate::protocol::{
    MAX_REQUEST_FRAME_BYTES, MAX_RESPONSE_BUFFER_BYTES, MAX_RESPONSE_FRAME_BYTES,
};
use serde::Deserialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    panic::{catch_unwind, AssertUnwindSafe},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc::{self, Receiver, Sender, SyncSender, TrySendError},
        Arc, Condvar, Mutex, MutexGuard,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const QUEUE_CAPACITY: usize = 4;
const MAX_ACTIVE: usize = 32;
const MAX_STREAMS_PER_OWNER: usize = 4;
const GENERATION_LIMIT: u64 = 4096;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Fault {
    Invalid,
    Unavailable,
    Stale,
    Overloaded,
    Cancelled,
    Failed,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Phase {
    Starting,
    Ready,
    Draining,
    Failed,
    Stopped,
}

// Only the trusted session issues scopes. No Deserialize implementation.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct Scope {
    session: u64,
    generation: u64,
    document: u64,
    feed: u64,
    checkout: u64,
}

#[derive(Debug)]
pub(crate) enum Operation {
    Ping,
    Stream,
    Service(&'static str, Value),
    // Synthetic jobs are deliberately unreachable from parsing.
    Commit(Arc<AtomicUsize>),
    Block {
        entered: Sender<()>,
        release: Receiver<()>,
    },
    Crash,
}

impl Operation {
    pub(crate) fn parse(raw: &[u8]) -> Result<Self, Fault> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Request<'a> {
            channel: &'a str,
            #[serde(rename = "payload")]
            _payload: (),
        }
        // Serde also accepts a positional sequence for a derived struct.
        if raw.len() > MAX_REQUEST_FRAME_BYTES || !raw.trim_ascii_start().starts_with(b"{") {
            return Err(Fault::Invalid);
        }
        let request: Request = serde_json::from_slice(raw).map_err(|_| Fault::Invalid)?;
        match request.channel {
            "app:ping" => Ok(Self::Ping),
            _ => Err(Fault::Invalid),
        }
    }
}

type Reply = Result<&'static str, Fault>;

fn admit_reply(buffered: usize, bytes: usize) -> Result<(), Fault> {
    if bytes > MAX_RESPONSE_FRAME_BYTES {
        Err(Fault::Invalid)
    } else if buffered > MAX_RESPONSE_BUFFER_BYTES - bytes {
        Err(Fault::Overloaded)
    } else {
        Ok(())
    }
}

#[derive(Debug)]
struct Pending {
    checkout_revision: Option<u64>,
    access: Access,
    stream: bool,
    result: Option<Reply>,
    service: Option<reads::Result<reads::Reply>>,
    bytes: usize,
    settings: Option<(usize, bool)>,
    selector: Option<service::Selector>,
}

#[derive(Debug)]
struct State {
    listed: Option<u64>,
    latest_diff: u64,
    preview_ready: bool,
    phase: Phase,
    scope: Scope,
    issued: u64,
    pending: HashMap<u64, Pending>,
    unconfirmed: [Option<u64>; 2],
    queued: usize,
}

impl State {
    fn authorize(&self, scope: Scope) -> Result<(), Fault> {
        if self.phase != Phase::Ready {
            return Err(Fault::Unavailable);
        }
        if scope != self.scope {
            return Err(Fault::Stale);
        }
        Ok(())
    }

    fn buffered_bytes(&self) -> usize {
        self.pending.values().map(|p| p.bytes).sum()
    }

    fn revoke(&mut self, phase: Phase) {
        self.phase = phase;
        self.pending.clear();
        self.clear_grants();
    }
}

#[derive(Debug)]
struct Shared {
    state: Mutex<State>,
    changed: Condvar,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| {
            let mut state = e.into_inner();
            state.revoke(Phase::Failed);
            state
        })
    }

    fn fail(&self) {
        self.lock().revoke(Phase::Failed);
        self.changed.notify_all();
    }
}

#[derive(Debug)]
pub(crate) struct Ticket {
    service: bool,
    owner: Arc<Shared>,
    scope: Scope,
    id: u64,
}

impl Drop for Ticket {
    fn drop(&mut self) {
        let mut state = self.owner.lock();
        if self.scope == state.scope {
            state.pending.remove(&self.id);
        }
    }
}

struct Job {
    id: u64,
    scope: Scope,
    operation: Operation,
}

fn work(shared: &Shared, rx: Receiver<Job>, mut store: Option<Store>) {
    let mut document = None;
    while let Ok(job) = rx.recv() {
        {
            let mut state = shared.lock();
            if !matches!(job.operation, Operation::Stream | Operation::Crash) {
                state.queued -= 1;
            }
            if state.authorize(job.scope).is_err() || !state.pending.contains_key(&job.id) {
                continue;
            }
        }
        // A parked stream consumes an owner slot but never monopolizes a worker.
        // The uncancellable barrier exercises a stalled native call without holding
        // the ownership lock. Neither job can be submitted by a WebView.
        match &job.operation {
            Operation::Ping if store.as_ref().is_some_and(|db| db.ping().is_err()) => {
                shared.fail();
                return;
            }
            Operation::Stream => continue,
            Operation::Service(name, payload) => {
                if let Some(db) = store.as_mut() {
                    if document != Some(job.scope.document) {
                        db.retire();
                        document = Some(job.scope.document);
                    }
                    service(shared, &job, db, name, payload);
                } else {
                    shared.fail();
                    return;
                }
                continue;
            }
            Operation::Crash => panic!("synthetic worker fault"),
            Operation::Block { entered, release } => {
                let _ = entered.send(());
                let _ = release.recv();
            }
            _ => {}
        }
        // Keep final authorization, the simulated commit and publication atomic.
        // Database work must prepare its transaction outside this lock.
        let mut state = shared.lock();
        if state.authorize(job.scope).is_err() {
            continue;
        }
        let permit = admit_reply(state.buffered_bytes(), "ok".len());
        if let Some(pending) = state.pending.get_mut(&job.id) {
            pending.result = Some(permit.map(|()| {
                if let Operation::Commit(counter) = job.operation {
                    counter.fetch_add(1, Ordering::SeqCst);
                }
                pending.bytes = 2;
                "ok"
            }));
            shared.changed.notify_all();
        }
    }
}

pub(crate) struct Session {
    shared: Arc<Shared>,
    queues: Option<[SyncSender<Job>; 2]>,
    workers: Vec<JoinHandle<()>>,
    restart_allowed: bool,
    storage: Option<Arc<Storage>>,
}

pub(super) struct Candidate<'a> {
    session: &'a Session,
    scope: Scope,
}

impl Backend for Candidate<'_> {
    type Start = ();
    type Handle = Ticket;
    type Error = DevShellError;

    fn ping(&self) -> Result<Value, Self::Error> {
        let ticket = self.session.submit(self.scope, Operation::Ping)?;
        self.session
            .receive(ticket)
            .map(Value::from)
            .map_err(Into::into)
    }

    fn open(&self, (): ()) -> Result<Ticket, Self::Error> {
        self.session
            .submit(self.scope, Operation::Stream)
            .map_err(Into::into)
    }

    fn cancel(&self, handle: &Ticket) -> Result<(), Self::Error> {
        self.session.cancel(self.scope, handle).map_err(Into::into)
    }
}

impl Session {
    pub(super) fn backend(&self) -> Candidate<'_> {
        Candidate {
            session: self,
            scope: self.scope(),
        }
    }

    // Only the isolated helper creates a profile. Pure lifecycle unit tests
    // can still inject blocked workers without running Git.
    pub(super) fn development() -> Result<Self, Fault> {
        Storage::create().map(Self::with_storage)
    }

    pub(super) fn with_storage(storage: Storage) -> Self {
        let mut session = Self::new();
        session.storage = Some(Arc::new(storage));
        session
    }

    pub(crate) fn new() -> Self {
        Self {
            shared: Arc::new(Shared {
                state: Mutex::new(State {
                    listed: None,
                    latest_diff: 0,
                    preview_ready: false,
                    phase: Phase::Starting,
                    scope: Scope {
                        session: rand::random(),
                        generation: 1,
                        document: 1,
                        feed: 1,
                        checkout: 1,
                    },
                    issued: 0,
                    pending: HashMap::new(),
                    unconfirmed: [None; 2],
                    queued: 0,
                }),
                changed: Condvar::new(),
            }),
            queues: None,
            workers: Vec::new(),
            restart_allowed: true,
            storage: None,
        }
    }

    pub(crate) fn scope(&self) -> Scope {
        self.shared.lock().scope
    }
    pub(crate) fn phase(&self) -> Phase {
        self.shared.lock().phase
    }

    fn live_workers(&self) -> usize {
        self.workers.iter().filter(|w| !w.is_finished()).count()
    }

    fn buffered_bytes(&self) -> usize {
        self.shared.lock().buffered_bytes()
    }

    fn spawn(
        &mut self,
        name: &str,
        capacity: usize,
        storage: Option<Arc<Storage>>,
    ) -> Result<SyncSender<Job>, Fault> {
        let (tx, rx) = mpsc::sync_channel(capacity);
        let shared = Arc::clone(&self.shared);
        let (signal, initialized) = mpsc::sync_channel(1);
        let generation = self.scope().generation;
        let worker = thread::Builder::new()
            .name(name.into())
            .spawn(move || {
                let run = || {
                    let store = storage.map(|s| s.bootstrap(generation)).transpose()?;
                    signal.send(()).map_err(|_| Fault::Failed)?;
                    work(&shared, rx, store);
                    Ok::<(), Fault>(())
                };
                if !matches!(catch_unwind(AssertUnwindSafe(run)), Ok(Ok(()))) {
                    shared.fail();
                }
            })
            .map_err(|_| {
                self.shared.fail();
                Fault::Failed
            })?;
        self.workers.push(worker);
        if initialized.recv_timeout(Duration::from_secs(10)).is_err() {
            self.shared.fail();
            self.restart_allowed = false;
            return Err(Fault::Failed);
        }
        Ok(tx)
    }

    pub(crate) fn start(&mut self) -> Result<(), Fault> {
        if self.phase() != Phase::Starting {
            return Err(Fault::Unavailable);
        }
        let database = self.spawn("session-store", QUEUE_CAPACITY + 1, self.storage.clone())?;
        // Leave space for a fresh set of streams while the preceding cancelled
        // jobs are still being dequeued.
        let processes = self.spawn("session-processes", 2 * MAX_STREAMS_PER_OWNER, None)?;
        self.queues = Some([database, processes]);
        self.shared.lock().phase = Phase::Ready;
        Ok(())
    }

    pub(crate) fn submit(&self, scope: Scope, operation: Operation) -> Result<Ticket, Fault> {
        let mut state = self.shared.lock();
        state.authorize(scope)?;
        if let Operation::Service(name, payload) = &operation {
            if self.storage.is_none() || !reads::bounded(name, payload) {
                return Err(Fault::Invalid);
            }
        }
        let service_request = matches!(operation, Operation::Service(..));
        let stream = matches!(operation, Operation::Stream);
        let access = state.classify(&operation);
        // A Refresh must revoke the previous list even if the queue is full.
        // Admission also consumes one-use archive confirmation on failure.
        state.admit(access);
        if access != Access::None {
            self.shared.changed.notify_all();
        }
        let selector = service::Selector::from_job(&operation);
        let interrupt = selector.as_ref().is_some_and(|new| {
            state.pending.values().any(|p| {
                p.result.is_none() && p.selector.as_ref().is_some_and(|old| new.cancels(old))
            })
        });
        if state.pending.len() >= MAX_ACTIVE && !interrupt
            || state.issued >= GENERATION_LIMIT
            || (stream
                && state.pending.values().filter(|p| p.stream).count() >= MAX_STREAMS_PER_OWNER)
        {
            return Err(Fault::Overloaded);
        }
        let queues = self.queues.as_ref().ok_or(Fault::Unavailable)?;
        let lane = usize::from(matches!(operation, Operation::Stream | Operation::Crash));
        if lane == 0 && state.queued >= QUEUE_CAPACITY && !interrupt {
            return Err(Fault::Overloaded);
        }
        let id = state.issued + 1;
        match queues[lane].try_send(Job {
            id,
            scope,
            operation,
        }) {
            Ok(()) => {}
            Err(TrySendError::Full(_)) => return Err(Fault::Overloaded),
            Err(TrySendError::Disconnected(_)) => {
                state.revoke(Phase::Failed);
                self.shared.changed.notify_all();
                return Err(Fault::Failed);
            }
        }
        if lane == 0 {
            state.queued += 1;
        }
        if let Some(new) = &selector {
            state.pending.retain(|_, p| {
                !p.selector.as_ref().is_some_and(|old| {
                    new.replaces(old) || (p.result.is_none() && new.cancels(old))
                })
            });
            self.shared.changed.notify_all();
        }
        state.issued = id;
        state.pending.insert(
            id,
            Pending {
                checkout_revision: None,
                access,
                stream,
                result: None,
                service: None,
                bytes: 0,
                settings: None,
                selector,
            },
        );
        Ok(Ticket {
            service: service_request,
            owner: Arc::clone(&self.shared),
            scope,
            id,
        })
    }

    pub(crate) fn cancel(&self, scope: Scope, ticket: &Ticket) -> Result<(), Fault> {
        let mut state = self.shared.lock();
        state.authorize(scope)?;
        if ticket.scope != scope || !Arc::ptr_eq(&ticket.owner, &self.shared) {
            return Err(Fault::Stale);
        }
        let item = state.pending.get_mut(&ticket.id).ok_or(Fault::Stale)?;
        if !item.stream || item.result.is_some() {
            return Err(Fault::Stale);
        }
        item.result = Some(Err(Fault::Cancelled));
        self.shared.changed.notify_all();
        Ok(())
    }

    pub(crate) fn receive(&self, ticket: Ticket) -> Reply {
        self.receive_with_timeout(ticket, Duration::from_secs(5))
    }

    fn receive_with_timeout(&self, ticket: Ticket, timeout: Duration) -> Reply {
        if ticket.service {
            return Err(Fault::Invalid);
        }
        self.take(ticket, timeout).map(|_| "ok")
    }

    pub(super) fn request(
        &self,
        scope: Scope,
        name: &'static str,
        payload: Value,
    ) -> Result<reads::Result<reads::Reply>, Fault> {
        let ticket = self.submit(scope, Operation::Service(name, payload))?;
        self.take(ticket, Duration::from_secs(5))?
            .ok_or(Fault::Failed)
    }

    pub(super) fn take(
        &self,
        ticket: Ticket,
        timeout: Duration,
    ) -> Result<Option<reads::Result<reads::Reply>>, Fault> {
        let start = Instant::now();
        if !Arc::ptr_eq(&ticket.owner, &self.shared) {
            return Err(Fault::Stale);
        }
        let mut state = self.shared.lock();
        loop {
            if state.phase == Phase::Failed {
                return Err(Fault::Failed);
            }
            state.authorize(ticket.scope)?;
            let item = state.pending.get(&ticket.id).ok_or(Fault::Stale)?;
            if let Some(reply) = item.result {
                reply?;
                let item = state.pending.remove(&ticket.id).ok_or(Fault::Stale)?;
                if item.access != Access::None && matches!(item.service, Some(Ok(_))) {
                    if !self
                        .storage
                        .as_ref()
                        .is_some_and(|storage| storage.intact(item.checkout_revision))
                    {
                        return Err(Fault::Stale);
                    }
                    match item.access {
                        Access::List(ticket) => state.listed = Some(ticket),
                        Access::Preview => state.preview_ready = true,
                        _ => (),
                    }
                }
                if let Some((index, write)) = item.settings {
                    if matches!(item.service, Some(Ok(_)))
                        && state.unconfirmed[index]
                            .is_some_and(|id| id == ticket.id || (!write && id < ticket.id))
                    {
                        state.unconfirmed[index] = None;
                    }
                }
                return Ok(item.service);
            }
            let remaining = timeout.saturating_sub(start.elapsed());
            if remaining.is_zero() {
                // Expire the permit before releasing the commit lock. Never
                // retry a request whose completion may be ambiguous.
                state.pending.remove(&ticket.id);
                return Err(Fault::Unavailable);
            }
            state = self
                .shared
                .changed
                .wait_timeout(state, remaining)
                .map_err(|_| Fault::Failed)?
                .0;
        }
    }

    pub(crate) fn retire(&self) {
        let mut state = self.shared.lock();
        state.scope.document += 1;
        state.scope.feed += 1;
        state.pending.clear();
        state.clear_grants();
        self.shared.changed.notify_all();
    }

    fn drain(&mut self, timeout: Duration) -> Result<(), Fault> {
        self.shared.lock().revoke(Phase::Draining);
        self.shared.changed.notify_all();
        self.queues.take();
        let start = Instant::now();
        while self.live_workers() != 0 {
            if start.elapsed() >= timeout {
                self.restart_allowed = false;
                self.shared.fail();
                return Err(Fault::Failed);
            }
            thread::sleep(Duration::from_millis(1));
        }
        for worker in self.workers.drain(..) {
            if worker.join().is_err() {
                self.restart_allowed = false;
                self.shared.fail();
                return Err(Fault::Failed);
            }
        }
        Ok(())
    }

    pub(crate) fn recover(&mut self, timeout: Duration) -> Result<(), Fault> {
        if self.phase() != Phase::Failed {
            return Err(Fault::Unavailable);
        }
        let restart = std::mem::replace(&mut self.restart_allowed, false);
        self.drain(timeout)?;
        if !restart {
            self.shared.fail();
            return Err(Fault::Failed);
        }
        {
            let mut state = self.shared.lock();
            state.scope.generation += 1;
            state.clear_grants();
            state.issued = 0;
            state.queued = 0;
            state.unconfirmed = [Some(0); 2];
            state.phase = Phase::Starting;
        }
        self.start()
    }

    pub(crate) fn shutdown(&mut self, timeout: Duration) -> Result<(), Fault> {
        self.drain(timeout)?;
        self.shared.lock().phase = Phase::Stopped;
        Ok(())
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.shutdown(Duration::from_millis(100));
    }
}

#[cfg(test)]
mod tests;

mod grants;
use grants::Access;
mod service;
use service::service;
