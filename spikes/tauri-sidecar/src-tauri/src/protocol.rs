use std::collections::VecDeque;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::Sha256;

pub const PROTOCOL_VERSION: u32 = 1;
pub const MAX_FRAME_BYTES: usize = 64 * 1024;
pub const MAX_BUFFER_BYTES: usize = 128 * 1024;
pub const MAX_ID_BYTES: usize = 128;
pub const MAX_LIVE_REQUESTS: usize = 32;
const AUTH_TAG_BYTES: usize = 32;
const LENGTH_BYTES: usize = 4;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FrameBody {
    pub version: u32,
    pub generation: u64,
    pub sequence: u64,
    pub request_id: String,
    pub kind: String,
    pub payload: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Bootstrap {
    pub generation: u64,
    pub key_base64: String,
    pub temp_root: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProtocolError {
    category: &'static str,
}

impl ProtocolError {
    pub const fn new(category: &'static str) -> Self {
        Self { category }
    }

    pub const fn category(&self) -> &'static str {
        self.category
    }
}

impl std::fmt::Display for ProtocolError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "sidecar protocol rejected ({})", self.category)
    }
}

impl std::error::Error for ProtocolError {}

fn validate_body(body: &FrameBody) -> Result<(), ProtocolError> {
    if body.version != PROTOCOL_VERSION {
        return Err(ProtocolError::new("version"));
    }
    if body.generation == 0 || body.sequence == 0 {
        return Err(ProtocolError::new("sequence"));
    }
    if body.request_id.is_empty() || body.request_id.len() > MAX_ID_BYTES {
        return Err(ProtocolError::new("request-id"));
    }
    if !matches!(
        body.kind.as_str(),
        "ready"
            | "request"
            | "response"
            | "error"
            | "shutdown"
            | "shutdown_ack"
            | "probe"
            | "stream_chunk"
            | "stream_start"
            | "stream_credit"
            | "stream_end"
            | "stream_cancel"
    ) {
        return Err(ProtocolError::new("kind"));
    }
    Ok(())
}

pub fn encode_bootstrap(bootstrap: &Bootstrap) -> Result<Vec<u8>, ProtocolError> {
    if bootstrap.generation == 0
        || bootstrap.temp_root.is_empty()
        || bootstrap.temp_root.contains('\0')
        || BASE64
            .decode(bootstrap.key_base64.as_bytes())
            .map_err(|_| ProtocolError::new("bootstrap"))?
            .len()
            != AUTH_TAG_BYTES
    {
        return Err(ProtocolError::new("bootstrap"));
    }
    let body = serde_json::to_vec(bootstrap).map_err(|_| ProtocolError::new("bootstrap-json"))?;
    encode_length_prefixed(&body)
}

pub fn encode_authenticated_frame(
    body: &FrameBody,
    key: &[u8; AUTH_TAG_BYTES],
) -> Result<Vec<u8>, ProtocolError> {
    validate_body(body)?;
    let body_bytes = serde_json::to_vec(body).map_err(|_| ProtocolError::new("body-json"))?;
    let mut mac = HmacSha256::new_from_slice(key).map_err(|_| ProtocolError::new("key-size"))?;
    mac.update(&body_bytes);
    let tag = mac.finalize().into_bytes();
    let mut authenticated = Vec::with_capacity(AUTH_TAG_BYTES + body_bytes.len());
    authenticated.extend_from_slice(&tag);
    authenticated.extend_from_slice(&body_bytes);
    encode_length_prefixed(&authenticated)
}

fn encode_length_prefixed(payload: &[u8]) -> Result<Vec<u8>, ProtocolError> {
    if payload.is_empty() || payload.len() > MAX_FRAME_BYTES {
        return Err(ProtocolError::new("frame-size"));
    }
    let length = u32::try_from(payload.len()).map_err(|_| ProtocolError::new("frame-size"))?;
    let mut encoded = Vec::with_capacity(LENGTH_BYTES + payload.len());
    encoded.extend_from_slice(&length.to_be_bytes());
    encoded.extend_from_slice(payload);
    Ok(encoded)
}

pub struct FrameDecoder {
    key: [u8; AUTH_TAG_BYTES],
    generation: u64,
    next_sequence: u64,
    buffer: VecDeque<u8>,
}

impl FrameDecoder {
    pub fn new(key: [u8; AUTH_TAG_BYTES], generation: u64, next_sequence: u64) -> Self {
        Self {
            key,
            generation,
            next_sequence,
            buffer: VecDeque::new(),
        }
    }

    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<FrameBody>, ProtocolError> {
        if self.buffer.len() + chunk.len() > MAX_BUFFER_BYTES {
            return Err(ProtocolError::new("buffer-size"));
        }
        self.buffer.extend(chunk);
        let mut frames = Vec::new();
        loop {
            if self.buffer.len() < LENGTH_BYTES {
                break;
            }
            let prefix: Vec<u8> = self.buffer.iter().take(LENGTH_BYTES).copied().collect();
            let length = u32::from_be_bytes(prefix.try_into().expect("four-byte prefix")) as usize;
            if length == 0 || length > MAX_FRAME_BYTES {
                return Err(ProtocolError::new("frame-size"));
            }
            if self.buffer.len() < LENGTH_BYTES + length {
                break;
            }
            self.buffer.drain(..LENGTH_BYTES);
            let payload: Vec<u8> = self.buffer.drain(..length).collect();
            frames.push(self.decode_payload(&payload)?);
        }
        Ok(frames)
    }

    pub fn finish(&self) -> Result<(), ProtocolError> {
        if self.buffer.is_empty() {
            Ok(())
        } else {
            Err(ProtocolError::new("truncated-frame"))
        }
    }

    fn decode_payload(&mut self, payload: &[u8]) -> Result<FrameBody, ProtocolError> {
        if payload.len() <= AUTH_TAG_BYTES {
            return Err(ProtocolError::new("frame-size"));
        }
        let (supplied_tag, body_bytes) = payload.split_at(AUTH_TAG_BYTES);
        let mut mac =
            HmacSha256::new_from_slice(&self.key).map_err(|_| ProtocolError::new("key-size"))?;
        mac.update(body_bytes);
        mac.verify_slice(supplied_tag)
            .map_err(|_| ProtocolError::new("authentication"))?;
        let body: FrameBody =
            serde_json::from_slice(body_bytes).map_err(|_| ProtocolError::new("body-json"))?;
        validate_body(&body)?;
        if body.generation != self.generation {
            return Err(ProtocolError::new("generation"));
        }
        if body.sequence != self.next_sequence {
            return Err(ProtocolError::new("sequence"));
        }
        self.next_sequence = self
            .next_sequence
            .checked_add(1)
            .ok_or_else(|| ProtocolError::new("sequence"))?;
        Ok(body)
    }
}
