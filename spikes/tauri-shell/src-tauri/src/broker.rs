use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard,
    },
    thread,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{ipc::Channel, AppHandle, Emitter, State, WebviewWindow};

pub const MAX_ID_BYTES: usize = 128;
pub const MAX_PAYLOAD_BYTES: usize = 64 * 1024;
pub const MAX_FRAME_BYTES: usize = 256 * 1024;
pub const MAX_STREAM_BYTES: usize = 8 * 1024 * 1024;
pub const MIN_FRAME_BYTES: usize = 4 * 1024;
pub const MAX_SUBSCRIPTIONS_PER_OWNER: usize = 16;
pub const MAX_SUBSCRIPTIONS_GLOBAL: usize = 32;
pub const MAX_PRODUCERS_PER_OWNER: usize = 4;
pub const MAX_PRODUCERS_GLOBAL: usize = 8;
const MAX_PING_BYTES: usize = 256;
const TEST_OWNER: &str = "test";
const BROADCAST_EVENT: &str = "spike:broadcast";
const BYTE_STREAM: &str = "spike:bytes";
const SMOKE_MARKER_ENV: &str = "HARNESS_TAURI_SPIKE_SMOKE_RESULT";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpikeError {
    #[serde(rename = "__appError")]
    app_error: bool,
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

impl SpikeError {
    pub fn new(code: &str, message: &str) -> Self {
        Self {
            app_error: true,
            code: code.to_owned(),
            message: message.to_owned(),
            details: None,
        }
    }

    pub fn with_details(mut self, details: Value) -> Self {
        self.details = Some(details);
        self
    }

    fn invalid(message: &str) -> Self {
        Self::new("invalid_input", message)
    }

    fn conflict(message: &str) -> Self {
        Self::new("conflict", message)
    }

    fn internal(message: &str) -> Self {
        Self::new("internal", message)
    }
}

#[derive(Clone, Debug)]
struct Subscription {
    owner: String,
    event: String,
    event_name: String,
}

#[derive(Clone, Debug)]
struct Producer {
    owner: String,
    generation: u64,
    cancelled: Arc<AtomicBool>,
}

#[derive(Clone, Debug)]
struct WorkerReservation {
    owner: String,
}

#[derive(Default)]
struct BrokerInner {
    subscriptions: HashMap<String, Subscription>,
    producers: HashMap<String, Producer>,
    workers: HashMap<u64, WorkerReservation>,
    next_generation: u64,
}

#[derive(Clone)]
pub struct ProducerHandle {
    generation: u64,
    cancelled: Arc<AtomicBool>,
}

impl ProducerHandle {
    pub fn generation(&self) -> u64 {
        self.generation
    }
}

impl std::ops::Deref for ProducerHandle {
    type Target = AtomicBool;

    fn deref(&self) -> &Self::Target {
        &self.cancelled
    }
}

#[derive(Clone, Default)]
pub struct BrokerState {
    inner: Arc<Mutex<BrokerInner>>,
}

impl BrokerState {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> Result<MutexGuard<'_, BrokerInner>, SpikeError> {
        self.inner
            .lock()
            .map_err(|_| SpikeError::internal("broker state unavailable"))
    }

    pub fn counts(&self) -> (usize, usize) {
        self.lock()
            .map(|inner| (inner.subscriptions.len(), inner.producers.len()))
            .unwrap_or_default()
    }

    pub fn active_worker_count(&self) -> usize {
        self.lock()
            .map(|inner| inner.workers.len())
            .unwrap_or_default()
    }

    pub fn subscribe(&self, id: &str, event: &str, event_name: &str) -> Result<(), SpikeError> {
        self.subscribe_for_owner(TEST_OWNER, id, event, event_name)
    }

    fn subscribe_for_owner(
        &self,
        owner: &str,
        id: &str,
        event: &str,
        event_name: &str,
    ) -> Result<(), SpikeError> {
        validate_id(id)?;
        if event != BROADCAST_EVENT {
            return Err(SpikeError::invalid("unknown event route"));
        }
        let expected_name = event_name_for(id);
        if event_name != expected_name {
            return Err(SpikeError::invalid("invalid event target"));
        }
        let mut inner = self.lock()?;
        if inner.subscriptions.contains_key(id) {
            return Err(SpikeError::conflict("subscription id is already active"));
        }
        if inner.subscriptions.len() >= MAX_SUBSCRIPTIONS_GLOBAL
            || inner
                .subscriptions
                .values()
                .filter(|subscription| subscription.owner == owner)
                .count()
                >= MAX_SUBSCRIPTIONS_PER_OWNER
        {
            return Err(SpikeError::conflict("subscription capacity reached"));
        }
        inner.subscriptions.insert(
            id.to_owned(),
            Subscription {
                owner: owner.to_owned(),
                event: event.to_owned(),
                event_name: event_name.to_owned(),
            },
        );
        Ok(())
    }

    pub fn unsubscribe(&self, id: &str) -> Result<bool, SpikeError> {
        validate_id(id)?;
        Ok(self.lock()?.subscriptions.remove(id).is_some())
    }

    fn unsubscribe_for_owner(&self, owner: &str, id: &str) -> Result<bool, SpikeError> {
        validate_id(id)?;
        let mut inner = self.lock()?;
        let owned = inner
            .subscriptions
            .get(id)
            .is_some_and(|subscription| subscription.owner == owner);
        Ok(owned && inner.subscriptions.remove(id).is_some())
    }

    pub fn insert_producer(&self, id: &str) -> Result<ProducerHandle, SpikeError> {
        self.insert_producer_for_owner(TEST_OWNER, id)
    }

    fn insert_producer_for_owner(
        &self,
        owner: &str,
        id: &str,
    ) -> Result<ProducerHandle, SpikeError> {
        validate_id(id)?;
        let mut inner = self.lock()?;
        if inner.producers.contains_key(id) {
            return Err(SpikeError::conflict("stream id is already active"));
        }
        if inner.workers.len() >= MAX_PRODUCERS_GLOBAL
            || inner
                .workers
                .values()
                .filter(|worker| worker.owner == owner)
                .count()
                >= MAX_PRODUCERS_PER_OWNER
        {
            return Err(SpikeError::conflict("producer capacity reached"));
        }
        let generation = inner
            .next_generation
            .checked_add(1)
            .ok_or_else(|| SpikeError::internal("producer generation exhausted"))?;
        inner.next_generation = generation;
        let cancelled = Arc::new(AtomicBool::new(false));
        inner.producers.insert(
            id.to_owned(),
            Producer {
                owner: owner.to_owned(),
                generation,
                cancelled: Arc::clone(&cancelled),
            },
        );
        inner.workers.insert(
            generation,
            WorkerReservation {
                owner: owner.to_owned(),
            },
        );
        Ok(ProducerHandle {
            generation,
            cancelled,
        })
    }

    pub fn cancel_producer(&self, id: &str) -> Result<bool, SpikeError> {
        validate_id(id)?;
        let producer = self.lock()?.producers.remove(id);
        Ok(producer.is_some_and(|producer| !producer.cancelled.swap(true, Ordering::AcqRel)))
    }

    fn cancel_producer_for_owner(&self, owner: &str, id: &str) -> Result<bool, SpikeError> {
        validate_id(id)?;
        let mut inner = self.lock()?;
        let owned = inner
            .producers
            .get(id)
            .filter(|producer| producer.owner == owner)
            .is_some();
        let producer = owned.then(|| inner.producers.remove(id)).flatten();
        Ok(producer.is_some_and(|producer| !producer.cancelled.swap(true, Ordering::AcqRel)))
    }

    pub fn finish_producer_generation(&self, id: &str, generation: u64) -> bool {
        if let Ok(mut inner) = self.lock() {
            let is_current = inner
                .producers
                .get(id)
                .is_some_and(|producer| producer.generation == generation);
            if is_current {
                inner.producers.remove(id);
            }
            let worker_removed = inner.workers.remove(&generation).is_some();
            return is_current || worker_removed;
        }
        false
    }

    pub fn cancel_owner(&self, owner: &str) {
        if let Ok(mut inner) = self.lock() {
            inner
                .subscriptions
                .retain(|_, subscription| subscription.owner != owner);
            let owned_ids: Vec<String> = inner
                .producers
                .iter()
                .filter(|(_, producer)| producer.owner == owner)
                .map(|(id, _)| id.clone())
                .collect();
            for id in owned_ids {
                if let Some(producer) = inner.producers.remove(&id) {
                    producer.cancelled.store(true, Ordering::Release);
                }
            }
        }
    }

    pub fn cancel_all(&self) {
        if let Ok(mut inner) = self.lock() {
            for producer in inner.producers.values() {
                producer.cancelled.store(true, Ordering::Release);
            }
            inner.producers.clear();
            inner.workers.clear();
            inner.subscriptions.clear();
        }
    }

    fn subscriptions_for_owner(&self, owner: &str) -> Result<Vec<Subscription>, SpikeError> {
        Ok(self
            .lock()?
            .subscriptions
            .values()
            .filter(|subscription| {
                subscription.owner == owner && subscription.event == BROADCAST_EVENT
            })
            .cloned()
            .collect())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BrokerInvokeRequest {
    channel: String,
    payload: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EventSubscribeRequest {
    id: String,
    event: String,
    event_name: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IdRequest {
    id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StreamStartRequest {
    id: String,
    channel: String,
    arg: StreamArgument,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StreamArgument {
    total_bytes: i64,
    chunk_bytes: i64,
    fail_after_chunks: Option<i64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PingRequest {
    value: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FailRequest {
    code: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BroadcastRequest {
    sequence: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BroadcastPayload {
    sequence: u64,
    source: &'static str,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SmokeResult {
    schema_version: u8,
    command: bool,
    typed_error: bool,
    broadcast: bool,
    stream: bool,
    stream_error: bool,
    cancellation: bool,
    hardening: bool,
    stream_bytes: u64,
    stream_checksum: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamChunk {
    sequence: u64,
    bytes: usize,
    checksum: u64,
    data: String,
}

#[derive(Clone, Serialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum StreamFrame {
    Chunk { chunk: StreamChunk },
    End,
    Error { error: SpikeError },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ValidatedStream {
    pub total_bytes: usize,
    pub chunk_bytes: usize,
    pub fail_after_chunks: Option<usize>,
}

pub fn validate_invoke(channel: &str, payload: &Value) -> Result<Value, SpikeError> {
    let payload_bytes =
        serde_json::to_vec(payload).map_err(|_| SpikeError::invalid("invalid command payload"))?;
    if payload_bytes.len() > MAX_PAYLOAD_BYTES {
        return Err(SpikeError::invalid("command payload is too large"));
    }

    match channel {
        "spike:ping" => {
            let request: PingRequest = decode_payload(payload)?;
            if request.value.is_empty() || request.value.len() > MAX_PING_BYTES {
                return Err(SpikeError::invalid("ping value is out of bounds"));
            }
            Ok(json!({ "value": request.value, "runtime": "tauri" }))
        }
        "spike:fail" => {
            let request: FailRequest = decode_payload(payload)?;
            if !is_error_code(&request.code) {
                return Err(SpikeError::invalid("unknown error code"));
            }
            Err(SpikeError::new(&request.code, "synthetic spike failure")
                .with_details(json!({ "kind": "synthetic" })))
        }
        "spike:broadcast" => {
            let _: BroadcastRequest = decode_payload(payload)?;
            Ok(Value::Null)
        }
        "spike:state" => {
            if !payload.is_null() {
                return Err(SpikeError::invalid("state request must be empty"));
            }
            Ok(Value::Null)
        }
        "spike:smokeComplete" => {
            let result: SmokeResult = decode_payload(payload)?;
            validate_smoke_result(&result)?;
            Ok(Value::Null)
        }
        _ => Err(SpikeError::invalid("unknown command route")),
    }
}

pub fn validate_stream_request(
    id: &str,
    channel: &str,
    total_bytes: i64,
    chunk_bytes: i64,
    fail_after_chunks: Option<i64>,
) -> Result<ValidatedStream, SpikeError> {
    validate_id(id)?;
    if channel != BYTE_STREAM {
        return Err(SpikeError::invalid("unknown stream route"));
    }
    if total_bytes <= 0 || total_bytes as usize > MAX_STREAM_BYTES {
        return Err(SpikeError::invalid("stream byte count is out of bounds"));
    }
    if chunk_bytes < MIN_FRAME_BYTES as i64 || chunk_bytes as usize > MAX_FRAME_BYTES {
        return Err(SpikeError::invalid("stream frame size is out of bounds"));
    }
    if chunk_bytes > total_bytes {
        return Err(SpikeError::invalid("stream frame exceeds total size"));
    }
    if fail_after_chunks.is_some_and(|value| value < 0) {
        return Err(SpikeError::invalid("failure index is out of bounds"));
    }
    let chunk_count = (total_bytes + chunk_bytes - 1) / chunk_bytes;
    if fail_after_chunks.is_some_and(|value| value >= chunk_count) {
        return Err(SpikeError::invalid("failure index is out of bounds"));
    }
    Ok(ValidatedStream {
        total_bytes: total_bytes as usize,
        chunk_bytes: chunk_bytes as usize,
        fail_after_chunks: fail_after_chunks.map(|value| value as usize),
    })
}

#[tauri::command]
pub fn spike_broker_invoke(
    app: AppHandle,
    webview: WebviewWindow,
    state: State<'_, BrokerState>,
    request: BrokerInvokeRequest,
) -> Result<Value, SpikeError> {
    let response = validate_invoke(&request.channel, &request.payload)?;
    match request.channel.as_str() {
        "spike:broadcast" => {
            let request: BroadcastRequest = decode_payload(&request.payload)?;
            let payload = BroadcastPayload {
                sequence: request.sequence,
                source: "rust",
            };
            for subscription in state.subscriptions_for_owner(webview.label())? {
                webview
                    .emit(&subscription.event_name, payload.clone())
                    .map_err(|_| SpikeError::internal("broadcast delivery failed"))?;
            }
        }
        "spike:state" => {
            let (active_subscriptions, _) = state.counts();
            let active_producers = state.active_worker_count();
            return Ok(json!({
                "activeSubscriptions": active_subscriptions,
                "activeProducers": active_producers
            }));
        }
        "spike:smokeComplete" => {
            let result: SmokeResult = decode_payload(&request.payload)?;
            if write_smoke_result(&result)? {
                thread::spawn(move || {
                    // Let the successful command response cross the WebView boundary before exit.
                    thread::sleep(Duration::from_millis(100));
                    app.exit(0);
                });
            }
        }
        _ => {}
    }
    Ok(response)
}

#[tauri::command]
pub fn spike_event_subscribe(
    webview: WebviewWindow,
    state: State<'_, BrokerState>,
    request: EventSubscribeRequest,
) -> Result<(), SpikeError> {
    state.subscribe_for_owner(
        webview.label(),
        &request.id,
        &request.event,
        &request.event_name,
    )
}

#[tauri::command]
pub fn spike_event_unsubscribe(
    webview: WebviewWindow,
    state: State<'_, BrokerState>,
    request: IdRequest,
) -> Result<(), SpikeError> {
    state.unsubscribe_for_owner(webview.label(), &request.id)?;
    Ok(())
}

#[tauri::command]
pub fn spike_stream_start(
    webview: WebviewWindow,
    state: State<'_, BrokerState>,
    request: StreamStartRequest,
    on_event: Channel<StreamFrame>,
) -> Result<(), SpikeError> {
    let stream = validate_stream_request(
        &request.id,
        &request.channel,
        request.arg.total_bytes,
        request.arg.chunk_bytes,
        request.arg.fail_after_chunks,
    )?;
    let producer = state.insert_producer_for_owner(webview.label(), &request.id)?;
    let producer_state = state.inner().clone();
    let producer_id = request.id;

    thread::spawn(move || {
        let mut offset = 0usize;
        let mut sequence = 0usize;
        while offset < stream.total_bytes && !producer.cancelled.load(Ordering::Acquire) {
            if stream.fail_after_chunks == Some(sequence) {
                let _ = on_event.send(StreamFrame::Error {
                    error: SpikeError::internal("synthetic stream failure")
                        .with_details(json!({ "kind": "synthetic" })),
                });
                producer_state.finish_producer_generation(&producer_id, producer.generation);
                return;
            }
            let bytes = stream.chunk_bytes.min(stream.total_bytes - offset);
            let byte = b'A' + (sequence % 26) as u8;
            let data = String::from_utf8(vec![byte; bytes])
                .expect("synthetic ASCII stream data must be valid UTF-8");
            let checksum = u64::from(byte) * bytes as u64;
            if on_event
                .send(StreamFrame::Chunk {
                    chunk: StreamChunk {
                        sequence: sequence as u64,
                        bytes,
                        checksum,
                        data,
                    },
                })
                .is_err()
            {
                producer.cancelled.store(true, Ordering::Release);
                producer_state.finish_producer_generation(&producer_id, producer.generation);
                return;
            }
            offset += bytes;
            sequence += 1;
            thread::sleep(Duration::from_millis(1));
        }

        if !producer.cancelled.load(Ordering::Acquire) {
            let _ = on_event.send(StreamFrame::End);
        }
        producer_state.finish_producer_generation(&producer_id, producer.generation);
    });

    Ok(())
}

#[tauri::command]
pub fn spike_stream_cancel(
    webview: WebviewWindow,
    state: State<'_, BrokerState>,
    request: IdRequest,
) -> Result<(), SpikeError> {
    state.cancel_producer_for_owner(webview.label(), &request.id)?;
    Ok(())
}

fn validate_id(id: &str) -> Result<(), SpikeError> {
    if id.is_empty()
        || id.len() > MAX_ID_BYTES
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err(SpikeError::invalid("invalid transport id"));
    }
    Ok(())
}

fn event_name_for(id: &str) -> String {
    format!("harness-spike:{BROADCAST_EVENT}:{id}")
}

fn decode_payload<T>(payload: &Value) -> Result<T, SpikeError>
where
    T: for<'de> Deserialize<'de>,
{
    serde_json::from_value(payload.clone())
        .map_err(|_| SpikeError::invalid("malformed command payload"))
}

fn is_error_code(code: &str) -> bool {
    matches!(
        code,
        "io" | "db"
            | "git"
            | "harness"
            | "integration"
            | "settings"
            | "not_found"
            | "conflict"
            | "invalid_input"
            | "internal"
    )
}

fn validate_smoke_result(result: &SmokeResult) -> Result<(), SpikeError> {
    if result.schema_version != 1
        || !result.command
        || !result.typed_error
        || !result.broadcast
        || !result.stream
        || !result.stream_error
        || !result.cancellation
        || !result.hardening
        || result.stream_bytes == 0
        || result.stream_checksum == 0
    {
        return Err(SpikeError::invalid("smoke result is incomplete"));
    }
    Ok(())
}

fn write_smoke_result(result: &SmokeResult) -> Result<bool, SpikeError> {
    let Some(path) = smoke_marker_path()? else {
        return Ok(false);
    };
    let encoded = serde_json::to_vec_pretty(result)
        .map_err(|_| SpikeError::internal("smoke result serialization failed"))?;
    fs::write(path, encoded)
        .map(|()| true)
        .map_err(|_| SpikeError::internal("smoke result write failed"))
}

fn smoke_marker_path() -> Result<Option<PathBuf>, SpikeError> {
    let Some(raw_path) = std::env::var_os(SMOKE_MARKER_ENV) else {
        return Ok(None);
    };
    let path = PathBuf::from(raw_path);
    if !path.is_absolute() || path.file_name().is_none_or(|name| name != "result.json") {
        return Err(SpikeError::invalid("invalid smoke marker target"));
    }
    let parent = path
        .parent()
        .ok_or_else(|| SpikeError::invalid("invalid smoke marker target"))?;
    let canonical_parent = parent
        .canonicalize()
        .map_err(|_| SpikeError::invalid("invalid smoke marker parent"))?;
    let canonical_temp = canonical_temp_dir()?;
    if !canonical_parent.starts_with(&canonical_temp) || canonical_parent == canonical_temp {
        return Err(SpikeError::invalid(
            "smoke marker is outside its temporary directory",
        ));
    }
    Ok(Some(canonical_parent.join("result.json")))
}

fn canonical_temp_dir() -> Result<PathBuf, SpikeError> {
    canonical_existing_path(&std::env::temp_dir())
}

fn canonical_existing_path(path: &Path) -> Result<PathBuf, SpikeError> {
    path.canonicalize()
        .map_err(|_| SpikeError::internal("temporary directory unavailable"))
}
