use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::Sha256;
use std::collections::VecDeque;

pub const PROTOCOL_VERSION: u32 = 1;
pub const MAX_FRAME_BYTES: usize = 64 * 1024;
pub const MAX_BUFFER_BYTES: usize = 128 * 1024;
pub const MAX_REQUEST_ID_BYTES: usize = 128;
pub const MAX_LIVE_REQUESTS: usize = 32;
const AUTH_TAG_BYTES: usize = 32;
const PREFIX_BYTES: usize = 4;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Frame {
    pub version: u32,
    pub generation: u64,
    pub sequence: u64,
    pub request_id: String,
    pub kind: String,
    pub payload: Value,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProtocolError(&'static str);

impl ProtocolError {
    pub const fn category(&self) -> &'static str {
        self.0
    }
}

fn validate(frame: &Frame) -> Result<(), ProtocolError> {
    if frame.version != PROTOCOL_VERSION {
        return Err(ProtocolError("version"));
    }
    if frame.generation == 0 || frame.sequence == 0 {
        return Err(ProtocolError("sequence"));
    }
    if frame.request_id.is_empty() || frame.request_id.len() > MAX_REQUEST_ID_BYTES {
        return Err(ProtocolError("request-id"));
    }
    if !matches!(
        frame.kind.as_str(),
        "ready" | "request" | "response" | "error" | "shutdown" | "shutdown_ack"
    ) {
        return Err(ProtocolError("kind"));
    }
    Ok(())
}

pub fn encode(frame: &Frame, key: &[u8; AUTH_TAG_BYTES]) -> Result<Vec<u8>, ProtocolError> {
    validate(frame)?;
    let body = serde_json::to_vec(frame).map_err(|_| ProtocolError("json"))?;
    let mut mac = HmacSha256::new_from_slice(key).map_err(|_| ProtocolError("key"))?;
    mac.update(&body);
    let mut payload = Vec::with_capacity(AUTH_TAG_BYTES + body.len());
    payload.extend_from_slice(&mac.finalize().into_bytes());
    payload.extend_from_slice(&body);
    if payload.len() > MAX_FRAME_BYTES {
        return Err(ProtocolError("frame-size"));
    }
    let length = u32::try_from(payload.len()).map_err(|_| ProtocolError("frame-size"))?;
    let mut encoded = Vec::with_capacity(PREFIX_BYTES + payload.len());
    encoded.extend_from_slice(&length.to_be_bytes());
    encoded.extend_from_slice(&payload);
    Ok(encoded)
}

pub struct Decoder {
    key: [u8; AUTH_TAG_BYTES],
    generation: u64,
    sequence: u64,
    buffer: VecDeque<u8>,
}

impl Decoder {
    pub fn new(key: [u8; AUTH_TAG_BYTES], generation: u64) -> Self {
        Self {
            key,
            generation,
            sequence: 1,
            buffer: VecDeque::new(),
        }
    }

    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<Frame>, ProtocolError> {
        if self.buffer.len() + chunk.len() > MAX_BUFFER_BYTES {
            return Err(ProtocolError("buffer-size"));
        }
        self.buffer.extend(chunk);
        let mut frames = Vec::new();
        loop {
            if self.buffer.len() < PREFIX_BYTES {
                break;
            }
            let prefix: Vec<_> = self.buffer.iter().take(PREFIX_BYTES).copied().collect();
            let length = u32::from_be_bytes(prefix.try_into().expect("four-byte prefix")) as usize;
            if length <= AUTH_TAG_BYTES || length > MAX_FRAME_BYTES {
                return Err(ProtocolError("frame-size"));
            }
            if self.buffer.len() < PREFIX_BYTES + length {
                break;
            }
            self.buffer.drain(..PREFIX_BYTES);
            let payload: Vec<_> = self.buffer.drain(..length).collect();
            let (tag, body) = payload.split_at(AUTH_TAG_BYTES);
            let mut mac =
                HmacSha256::new_from_slice(&self.key).map_err(|_| ProtocolError("key"))?;
            mac.update(body);
            mac.verify_slice(tag)
                .map_err(|_| ProtocolError("authentication"))?;
            let frame: Frame = serde_json::from_slice(body).map_err(|_| ProtocolError("json"))?;
            validate(&frame)?;
            if frame.generation != self.generation {
                return Err(ProtocolError("generation"));
            }
            if frame.sequence != self.sequence {
                return Err(ProtocolError("sequence"));
            }
            self.sequence = self
                .sequence
                .checked_add(1)
                .ok_or(ProtocolError("sequence"))?;
            frames.push(frame);
        }
        Ok(frames)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn request() -> Frame {
        Frame {
            version: 1,
            generation: 2,
            sequence: 1,
            request_id: "one".into(),
            kind: "request".into(),
            payload: json!({"route":"app:ping","request":null}),
        }
    }

    #[test]
    fn authenticated_round_trip_is_fragment_safe() {
        let key = [7_u8; 32];
        let encoded = encode(&request(), &key).expect("encode");
        let mut decoder = Decoder::new(key, 2);
        assert!(decoder.push(&encoded[..7]).expect("prefix").is_empty());
        assert_eq!(decoder.push(&encoded[7..]).expect("body"), vec![request()]);
    }

    #[test]
    fn bad_authentication_fails_closed() {
        let key = [7_u8; 32];
        let mut encoded = encode(&request(), &key).expect("encode");
        encoded[8] ^= 1;
        assert_eq!(
            Decoder::new(key, 2)
                .push(&encoded)
                .expect_err("reject")
                .category(),
            "authentication"
        );
    }
}
