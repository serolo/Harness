use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::Sha256;
use std::collections::VecDeque;

pub const PROTOCOL_VERSION: u32 = 1;
/// Rust-to-Node requests retain the original tight WebView-side bound.
pub const MAX_REQUEST_FRAME_BYTES: usize = 64 * 1024;
/// Rich, authenticated GitHub snapshots are the sole reason Node responses need more room.
pub const MAX_RESPONSE_FRAME_BYTES: usize = 1024 * 1024;
pub const MAX_RESPONSE_BUFFER_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_REQUEST_ID_BYTES: usize = 128;
const AUTH_TAG_BYTES: usize = 32;
const PREFIX_BYTES: usize = 4;
pub(crate) const FRAME_OVERHEAD: usize = PREFIX_BYTES + AUTH_TAG_BYTES;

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
        "ready"
            | "request"
            | "response"
            | "staging_scratch"
            | "error"
            | "stream_start"
            | "stream_chunk"
            | "stream_credit"
            | "stream_end"
            | "stream_cancel"
            | "workspace_retire"
            | "event"
            | "shutdown"
            | "shutdown_ack"
    ) {
        return Err(ProtocolError("kind"));
    }
    Ok(())
}

pub fn encode(frame: &Frame, key: &[u8; AUTH_TAG_BYTES]) -> Result<Vec<u8>, ProtocolError> {
    encode_bounded(frame, key, MAX_REQUEST_FRAME_BYTES)
}

fn encode_bounded(
    frame: &Frame,
    key: &[u8; AUTH_TAG_BYTES],
    maximum: usize,
) -> Result<Vec<u8>, ProtocolError> {
    validate(frame)?;
    let body = serde_json::to_vec(frame).map_err(|_| ProtocolError("json"))?;
    let mut mac = HmacSha256::new_from_slice(key).map_err(|_| ProtocolError("key"))?;
    mac.update(&body);
    let mut payload = Vec::with_capacity(AUTH_TAG_BYTES + body.len());
    payload.extend_from_slice(&mac.finalize().into_bytes());
    payload.extend_from_slice(&body);
    if payload.len() > maximum {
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
    maximum_frame_bytes: usize,
    maximum_buffer_bytes: usize,
}

impl Decoder {
    pub fn new(key: [u8; AUTH_TAG_BYTES], generation: u64) -> Self {
        Self {
            key,
            generation,
            sequence: 1,
            buffer: VecDeque::new(),
            maximum_frame_bytes: MAX_RESPONSE_FRAME_BYTES,
            maximum_buffer_bytes: MAX_RESPONSE_BUFFER_BYTES,
        }
    }

    // Only the isolated Rust worker receives request frames in this checkout.
    #[cfg(all(test, target_os = "macos"))]
    pub(crate) fn requests(key: [u8; AUTH_TAG_BYTES], generation: u64) -> Self {
        Self {
            maximum_frame_bytes: MAX_REQUEST_FRAME_BYTES,
            maximum_buffer_bytes: 2 * MAX_REQUEST_FRAME_BYTES,
            ..Self::new(key, generation)
        }
    }

    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<Frame>, ProtocolError> {
        if self.buffer.len() + chunk.len() > self.maximum_buffer_bytes {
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
            if length <= AUTH_TAG_BYTES || length > self.maximum_frame_bytes {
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

    #[test]
    fn authenticated_stream_frame_round_trips() {
        let key = [3_u8; 32];
        let frame = Frame {
            version: 1,
            generation: 4,
            sequence: 1,
            request_id: "stream".into(),
            kind: "stream_chunk".into(),
            payload: json!({"kind":"data","data":"bounded"}),
        };
        let encoded = encode(&frame, &key).expect("encode");
        let mut decoder = Decoder::new(key, 4);
        assert!(decoder.push(&encoded[..9]).expect("prefix").is_empty());
        assert_eq!(decoder.push(&encoded[9..]).expect("body"), vec![frame]);
    }

    #[test]
    fn authenticated_event_frame_round_trips_without_weakening_bounds() {
        let key = [5_u8; 32];
        let frame = Frame {
            version: PROTOCOL_VERSION,
            generation: 2,
            sequence: 1,
            request_id: "event-1".into(),
            kind: "event".into(),
            payload: json!({
                "event":"workspace:status",
                "payload":{"workspaceId":"dev-workspace","status":"idle"}
            }),
        };
        let encoded = encode(&frame, &key).expect("bounded event");
        assert!(encoded.len() <= MAX_REQUEST_FRAME_BYTES + PREFIX_BYTES);
        let mut decoder = Decoder::new(key, 2);
        assert_eq!(decoder.push(&encoded).expect("decode event"), vec![frame]);
    }

    #[test]
    fn response_decoder_accepts_one_megabyte_but_request_encoder_stays_small() {
        let key = [7_u8; 32];
        let frame = Frame {
            version: 1,
            generation: 9,
            sequence: 1,
            request_id: "github-response".into(),
            kind: "response".into(),
            payload: json!({"body":"x".repeat(128 * 1024)}),
        };
        assert_eq!(
            encode(&frame, &key).expect_err("request encoder must remain bounded"),
            ProtocolError("frame-size")
        );
        let encoded = encode_bounded(&frame, &key, MAX_RESPONSE_FRAME_BYTES).expect("response");
        let mut decoder = Decoder::new(key, 9);
        assert_eq!(decoder.push(&encoded).expect("decode"), vec![frame]);
    }

    #[test]
    fn response_decoder_rejects_frames_and_buffers_beyond_directional_limits() {
        let key = [11_u8; 32];
        let mut decoder = Decoder::new(key, 1);
        let mut oversized_prefix = Vec::from(
            u32::try_from(MAX_RESPONSE_FRAME_BYTES + 1)
                .expect("bounded test length")
                .to_be_bytes(),
        );
        oversized_prefix.extend_from_slice(&[0_u8; AUTH_TAG_BYTES]);
        assert_eq!(
            decoder
                .push(&oversized_prefix)
                .expect_err("oversized response must fail"),
            ProtocolError("frame-size")
        );

        let mut decoder = Decoder::new(key, 1);
        assert_eq!(
            decoder
                .push(&vec![0_u8; MAX_RESPONSE_BUFFER_BYTES + 1])
                .expect_err("oversized buffer must fail"),
            ProtocolError("buffer-size")
        );
    }
}
