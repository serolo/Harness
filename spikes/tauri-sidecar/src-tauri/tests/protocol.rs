use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use harness_tauri_sidecar_spike::protocol::{
    encode_authenticated_frame, FrameBody, FrameDecoder, MAX_BUFFER_BYTES, MAX_FRAME_BYTES,
    MAX_ID_BYTES, PROTOCOL_VERSION,
};
use serde::Deserialize;
use serde_json::{json, Value};

const KEY: [u8; 32] = [
    0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f,
    0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f,
];

fn frame(sequence: u64) -> FrameBody {
    FrameBody {
        version: PROTOCOL_VERSION,
        generation: 7,
        sequence,
        request_id: format!("request-{sequence}"),
        kind: "probe".into(),
        payload: json!({ "text": "synthetic-🙂-漢字", "bytes": "AAEC/w==" }),
    }
}

#[test]
fn fragmented_and_coalesced_reads_stay_synchronized() {
    let first = encode_authenticated_frame(&frame(1), &KEY).expect("encode first");
    let second = encode_authenticated_frame(&frame(2), &KEY).expect("encode second");

    for split in 1..first.len() {
        let mut decoder = FrameDecoder::new(KEY, 7, 1);
        assert!(decoder
            .push(&first[..split])
            .expect("first part")
            .is_empty());
        assert_eq!(
            decoder.push(&first[split..]).expect("second part"),
            vec![frame(1)]
        );
        decoder.finish().expect("complete frame");
    }

    let mut decoder = FrameDecoder::new(KEY, 7, 1);
    let coalesced = [first, second].concat();
    assert_eq!(
        decoder.push(&coalesced).expect("coalesced"),
        vec![frame(1), frame(2)]
    );
}

#[test]
fn rejects_authentication_generation_sequence_and_truncated_eof() {
    let encoded = encode_authenticated_frame(&frame(1), &KEY).expect("encode");
    let mut bad_mac = encoded.clone();
    bad_mac[4] ^= 0xff;
    assert_eq!(
        FrameDecoder::new(KEY, 7, 1)
            .push(&bad_mac)
            .expect_err("bad MAC")
            .category(),
        "authentication"
    );
    assert_eq!(
        FrameDecoder::new(KEY, 8, 1)
            .push(&encoded)
            .expect_err("old generation")
            .category(),
        "generation"
    );
    assert_eq!(
        FrameDecoder::new(KEY, 7, 2)
            .push(&encoded)
            .expect_err("stale sequence")
            .category(),
        "sequence"
    );

    let mut truncated = FrameDecoder::new(KEY, 7, 1);
    assert!(truncated
        .push(&encoded[..encoded.len() - 1])
        .expect("partial")
        .is_empty());
    assert_eq!(
        truncated.finish().expect_err("truncated EOF").category(),
        "truncated-frame"
    );
}

#[test]
fn enforces_frame_buffer_and_utf8_identifier_limits() {
    let mut oversized_prefix = (u32::try_from(MAX_FRAME_BYTES).unwrap() + 1)
        .to_be_bytes()
        .to_vec();
    assert_eq!(
        FrameDecoder::new(KEY, 7, 1)
            .push(&oversized_prefix)
            .expect_err("oversized frame")
            .category(),
        "frame-size"
    );

    oversized_prefix.resize(MAX_BUFFER_BYTES + 1, 0);
    assert_eq!(
        FrameDecoder::new(KEY, 7, 1)
            .push(&oversized_prefix)
            .expect_err("oversized buffer")
            .category(),
        "buffer-size"
    );

    let mut oversized_id = frame(1);
    oversized_id.request_id = "é".repeat(MAX_ID_BYTES / 2 + 1);
    assert_eq!(
        encode_authenticated_frame(&oversized_id, &KEY)
            .expect_err("UTF-8 byte overflow")
            .category(),
        "request-id"
    );
}

#[test]
fn rejects_unknown_frame_kinds() {
    let mut unknown = frame(1);
    unknown.kind = "not-in-the-closed-protocol".into();
    assert_eq!(
        encode_authenticated_frame(&unknown, &KEY)
            .expect_err("closed frame kind")
            .category(),
        "kind"
    );
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoldenVector {
    key_base64: String,
    body: FrameBody,
    encoded_base64: String,
}

#[test]
fn matches_the_typescript_golden_vector() {
    let vector: GoldenVector =
        serde_json::from_str(include_str!("../../fixtures/protocol-vectors.json"))
            .expect("valid vector fixture");
    let key: [u8; 32] = BASE64
        .decode(vector.key_base64)
        .expect("base64 key")
        .try_into()
        .expect("32-byte key");

    assert_eq!(
        BASE64.encode(encode_authenticated_frame(&vector.body, &key).expect("encode vector")),
        vector.encoded_base64
    );
    let mut decoder = FrameDecoder::new(key, vector.body.generation, vector.body.sequence);
    assert_eq!(
        decoder
            .push(&BASE64.decode(vector.encoded_base64).expect("base64 frame"))
            .expect("decode vector"),
        vec![vector.body]
    );
}

#[test]
fn error_categories_never_reflect_payload_content() {
    let secret = "do-not-reflect-this-content";
    let mut value = frame(1);
    value.payload = Value::String(secret.into());
    let mut encoded = encode_authenticated_frame(&value, &KEY).expect("encode");
    let last = encoded.len() - 1;
    encoded[last] ^= 0xff;
    let error = FrameDecoder::new(KEY, 7, 1)
        .push(&encoded)
        .expect_err("corrupt body");

    assert!(!error.to_string().contains(secret));
    assert!(!error.to_string().contains("00010203"));
}
