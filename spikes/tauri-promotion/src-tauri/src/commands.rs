use std::{
    fs::{self, OpenOptions},
    io::Write,
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
};

use rand::{distributions::Alphanumeric, Rng};
use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, State};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use ed25519_dalek::{Signer, SigningKey};
use sha2::{Digest, Sha256};

use crate::{
    credentials::{CredentialTransition, FakeSecureStore, ReauthenticationState},
    ownership::{recover, OwnershipError, ProfileOwner, RecoveryEvidence, RuntimeOwner},
    supervisor::ManagedSidecar,
    updater::{canonical_payload, verify_update, UpdateEnvelope},
};

const SCENARIOS: &[&str] = &[
    "all",
    "db-ownership",
    "credential-reauth",
    "updater-all",
    "lifecycle",
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromotionStatus {
    schema_version: u8,
    architecture: &'static str,
    disposable: bool,
    production_profile_access: bool,
}

#[derive(Serialize)]
pub struct PromotionProofResult {
    status: &'static str,
    scenario: String,
    architecture: &'static str,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProofEvidence {
    pub ownership_exclusive: bool,
    pub stale_recovery_rejected: bool,
    pub legacy_credential_unchanged: bool,
    pub credential_rollback_clean: bool,
    pub updater_signature_model_accepted: bool,
    pub updater_failure_model_preserved_known_good: bool,
    pub real_updater_install_proven: bool,
    pub lifecycle_process_group: Option<i32>,
}

#[tauri::command]
pub fn promotion_status(
    renderer: State<'_, crate::benchmark::RendererReady>,
    terminal_mounted: Option<bool>,
) -> PromotionStatus {
    renderer.mark_ready(terminal_mounted.unwrap_or(false));
    PromotionStatus {
        schema_version: 1,
        architecture: architecture(),
        disposable: true,
        production_profile_access: false,
    }
}

#[tauri::command]
pub fn promotion_run_proof(
    app: AppHandle,
    sidecar: State<'_, ManagedSidecar>,
    scenario: String,
) -> Result<PromotionProofResult, String> {
    if !SCENARIOS.contains(&scenario.as_str()) {
        return Err("unsupported proof scenario".to_owned());
    }
    let root = create_private_root()?;
    let result = run_bounded_proof(&app, &sidecar, &root, &scenario);
    let _ = fs::remove_dir_all(&root);
    result?;
    Ok(PromotionProofResult {
        status: "passed",
        scenario,
        architecture: architecture(),
    })
}

pub(crate) fn run_bounded_proof(
    app: &AppHandle,
    sidecar: &ManagedSidecar,
    root: &Path,
    scenario: &str,
) -> Result<ProofEvidence, String> {
    let mut evidence = ProofEvidence::default();
    if scenario == "all" || scenario == "db-ownership" {
        let generation = random_hex(32);
        let owner = ProfileOwner::acquire(root, RuntimeOwner::Tauri, &generation)
            .map_err(|_| "ownership proof failed")?;
        if owner.generation() != generation {
            return Err("ownership proof failed".to_owned());
        }
        evidence.ownership_exclusive = matches!(
            ProfileOwner::acquire(root, RuntimeOwner::Electron, &random_hex(32)),
            Err(OwnershipError::AlreadyOwned)
        );
        drop(owner);
        evidence.stale_recovery_rejected = matches!(
            recover(
                root,
                &RecoveryEvidence {
                    previous_generation: generation,
                    deliberate_confirmation: true,
                },
            ),
            Err(OwnershipError::AlreadyOwned)
        );
    }
    if scenario == "all" || scenario == "credential-reauth" {
        let legacy = [0x8f_u8, 0x01, 0xa2, 0x7c];
        let legacy_path = root.join("legacy-ciphertext.bin");
        let reference_path = root.join("legacy-reference.txt");
        write_private_fixture(&legacy_path, &legacy)?;
        write_private_fixture(&reference_path, b"legacy-ref")?;
        let legacy_before = fs::read(&legacy_path).map_err(|_| "credential proof failed")?;
        let reference_before = fs::read(&reference_path).map_err(|_| "credential proof failed")?;

        let mut transition = CredentialTransition::discover("legacy-ref", &legacy_before)
            .map_err(|_| "credential proof failed")?;
        let mut store = FakeSecureStore::default();
        // Cancel is represented by leaving the required state untouched. A failed store write must
        // also leave that state and the external store empty before retry succeeds.
        if transition.state() != ReauthenticationState::ReauthenticationRequired {
            return Err("credential proof failed".to_owned());
        }
        store.fail_next_write();
        if transition
            .reconnect(&mut store, "promotion-ref", b"synthetic-value")
            .is_ok()
            || !store.is_empty()
            || transition.state() != ReauthenticationState::ReauthenticationRequired
        {
            return Err("credential proof failed".to_owned());
        }
        transition
            .reconnect(&mut store, "promotion-ref", b"synthetic-value")
            .map_err(|_| "credential proof failed")?;
        if transition.state() != ReauthenticationState::Connected
            || !transition.legacy_unchanged("legacy-ref", &legacy)
        {
            return Err("credential proof failed".to_owned());
        }
        drop(transition);
        let legacy_after_restart = fs::read(&legacy_path).map_err(|_| "credential proof failed")?;
        let reference_after_restart =
            fs::read(&reference_path).map_err(|_| "credential proof failed")?;
        let mut restarted = CredentialTransition::discover("legacy-ref", &legacy_after_restart)
            .map_err(|_| "credential proof failed")?;
        restarted
            .restore_connected(&store, "promotion-ref")
            .map_err(|_| "credential proof failed")?;
        restarted.rollback(&mut store);
        if !store.is_empty()
            || !restarted.legacy_unchanged("legacy-ref", &legacy)
            || legacy_before != legacy_after_restart
            || reference_before != reference_after_restart
        {
            return Err("credential proof failed".to_owned());
        }
        evidence.legacy_credential_unchanged = restarted.legacy_unchanged("legacy-ref", &legacy);
        evidence.credential_rollback_clean = store.is_empty();
    }
    if scenario == "all" || scenario == "updater-all" {
        let artifact = b"throwaway-version-two";
        let signing = SigningKey::from_bytes(&[7_u8; 32]);
        let mut envelope = UpdateEnvelope {
            version: "0.2.0".to_owned(),
            architecture: architecture().to_owned(),
            channel: "promotion-proof".to_owned(),
            artifact_sha256: format!("{:x}", Sha256::digest(artifact)),
            signature: String::new(),
        };
        envelope.signature = BASE64.encode(
            signing
                .sign(canonical_payload(&envelope).as_bytes())
                .to_bytes(),
        );
        evidence.updater_signature_model_accepted = verify_update(
            &envelope,
            artifact,
            &signing.verifying_key().to_bytes(),
            "0.1.0",
            architecture(),
        )
        .is_ok();
        evidence.updater_failure_model_preserved_known_good = verify_update(
            &envelope,
            b"tampered",
            &signing.verifying_key().to_bytes(),
            "0.1.0",
            architecture(),
        )
        .is_err();
        // This remains false until the manual two-version, plugin-driven, loopback-only install
        // and recovery rehearsal completes. The signature primitive is deliberately non-blocking.
        evidence.real_updater_install_proven = false;
    }
    if scenario == "all" || scenario == "lifecycle" {
        let probe = sidecar.probe(app)?;
        if probe
            != json!({
                "kind": "probe_result",
                "sqlite": true,
                "pty": true,
                "nodeVersion": "v22.12.0",
                "abi": "127",
                "architecture": architecture(),
            })
        {
            return Err("sidecar proof failed".to_owned());
        }
        evidence.lifecycle_process_group = Some(sidecar.process_group()?);
    }
    Ok(evidence)
}

fn write_private_fixture(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(path)
        .map_err(|_| "credential proof failed")?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|_| "credential proof failed".to_owned())
}

fn create_private_root() -> Result<PathBuf, String> {
    let root = std::env::temp_dir().join(format!("harness-tauri-promotion-{}", random_hex(24)));
    fs::create_dir(&root).map_err(|_| "proof root unavailable".to_owned())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700))
            .map_err(|_| "proof root unavailable".to_owned())?;
    }
    fs::canonicalize(&root).map_err(|_| "proof root unavailable".to_owned())
}

fn random_hex(length: usize) -> String {
    rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .filter(|character| character.is_ascii_hexdigit())
        .take(length)
        .map(char::from)
        .collect()
}

fn architecture() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "x64"
    }
}
