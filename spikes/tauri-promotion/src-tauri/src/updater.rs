use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct UpdateEnvelope {
    pub version: String,
    pub architecture: String,
    pub channel: String,
    pub artifact_sha256: String,
    pub signature: String,
}

#[derive(Debug, Eq, PartialEq)]
pub enum UpdateError {
    InvalidVersion,
    WrongArchitecture,
    WrongChannel,
    Downgrade,
    InvalidDigest,
    InvalidSignature,
}

/// Keep the exact Tauri updater implementation in the disposable runtime graph while the
/// loopback packaged-install rehearsal remains a promotion blocker.
pub fn tauri_updater_builder() -> tauri_plugin_updater::Builder {
    tauri_plugin_updater::Builder::new()
}

pub fn canonical_payload(envelope: &UpdateEnvelope) -> String {
    format!(
        "version={}\narchitecture={}\nchannel={}\nartifactSha256={}\n",
        envelope.version, envelope.architecture, envelope.channel, envelope.artifact_sha256
    )
}

pub fn verify_update(
    envelope: &UpdateEnvelope,
    artifact: &[u8],
    public_key: &[u8; 32],
    current_version: &str,
    expected_architecture: &str,
) -> Result<(), UpdateError> {
    if !is_semver(&envelope.version) || !is_semver(current_version) {
        return Err(UpdateError::InvalidVersion);
    }
    if envelope.architecture != expected_architecture {
        return Err(UpdateError::WrongArchitecture);
    }
    if envelope.channel != "promotion-proof" {
        return Err(UpdateError::WrongChannel);
    }
    if compare_versions(&envelope.version, current_version) <= 0 {
        return Err(UpdateError::Downgrade);
    }
    let digest = format!("{:x}", Sha256::digest(artifact));
    if digest != envelope.artifact_sha256 {
        return Err(UpdateError::InvalidDigest);
    }
    let signature_bytes = BASE64
        .decode(&envelope.signature)
        .map_err(|_| UpdateError::InvalidSignature)?;
    let signature =
        Signature::from_slice(&signature_bytes).map_err(|_| UpdateError::InvalidSignature)?;
    let key = VerifyingKey::from_bytes(public_key).map_err(|_| UpdateError::InvalidSignature)?;
    key.verify(canonical_payload(envelope).as_bytes(), &signature)
        .map_err(|_| UpdateError::InvalidSignature)
}

fn is_semver(value: &str) -> bool {
    let parts: Vec<_> = value.split('.').collect();
    parts.len() == 3
        && parts.iter().all(|part| {
            !part.is_empty()
                && part.bytes().all(|byte| byte.is_ascii_digit())
                && (part == &"0" || !part.starts_with('0'))
        })
}

fn compare_versions(left: &str, right: &str) -> i8 {
    let parse = |value: &str| {
        value
            .split('.')
            .map(|part| part.parse::<u64>().unwrap_or_default())
            .collect::<Vec<_>>()
    };
    match parse(left).cmp(&parse(right)) {
        std::cmp::Ordering::Less => -1,
        std::cmp::Ordering::Equal => 0,
        std::cmp::Ordering::Greater => 1,
    }
}
