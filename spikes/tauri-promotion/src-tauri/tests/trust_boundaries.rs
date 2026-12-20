use std::{
    fs::{self, OpenOptions},
    io::Write,
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    process::Command,
};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use ed25519_dalek::{Signer, SigningKey};
use harness_tauri_promotion_spike::{
    credentials::{CredentialError, CredentialTransition, FakeSecureStore, ReauthenticationState},
    ownership::{
        process_start_identity, recover, OwnershipError, ProfileOwner, RecoveryEvidence,
        RuntimeOwner,
    },
    updater::{canonical_payload, verify_update, UpdateEnvelope, UpdateError},
};
use sha2::{Digest, Sha256};
use tempfile::{tempdir, TempDir};

const GENERATION_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GENERATION_B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

fn secure_profile_root() -> (TempDir, std::path::PathBuf) {
    let profile = tempdir().expect("synthetic profile");
    fs::set_permissions(profile.path(), fs::Permissions::from_mode(0o700))
        .expect("private profile permissions");
    let root = profile.path().canonicalize().expect("canonical profile");
    (profile, root)
}

#[test]
fn electron_and_tauri_owners_are_mutually_exclusive_and_marker_is_private() {
    let (_profile, root) = secure_profile_root();
    let electron =
        ProfileOwner::acquire(&root, RuntimeOwner::Electron, GENERATION_A).expect("first owner");

    assert!(matches!(
        ProfileOwner::acquire(&root, RuntimeOwner::Tauri, GENERATION_B),
        Err(OwnershipError::AlreadyOwned)
    ));
    assert_eq!(electron.generation(), GENERATION_A);
    let marker = electron.marker_path().to_owned();
    assert_eq!(
        fs::metadata(&marker)
            .expect("owner marker")
            .permissions()
            .mode()
            & 0o777,
        0o600
    );
    let contents = fs::read_to_string(marker).expect("bounded marker");
    assert!(!contents.contains(root.to_string_lossy().as_ref()));
    electron.release().expect("clean release");
}

#[test]
fn dropped_owner_releases_advisory_lock_but_recovery_requires_matching_generation() {
    let (_profile, root) = secure_profile_root();
    let crashed =
        ProfileOwner::acquire(&root, RuntimeOwner::Electron, GENERATION_A).expect("first owner");
    drop(crashed);

    let wrong_generation = RecoveryEvidence {
        previous_generation: GENERATION_B.to_owned(),
        deliberate_confirmation: true,
    };
    assert!(recover(&root, &wrong_generation).is_err());

    let recovery = RecoveryEvidence {
        previous_generation: GENERATION_A.to_owned(),
        deliberate_confirmation: true,
    };
    assert!(matches!(
        recover(&root, &recovery),
        Err(OwnershipError::AlreadyOwned)
    ));
    assert!(matches!(
        ProfileOwner::acquire(&root, RuntimeOwner::Tauri, GENERATION_B),
        Err(OwnershipError::RecoveryRequired)
    ));
}

#[test]
fn recovery_fails_without_deliberate_confirmation() {
    let (_profile, root) = secure_profile_root();

    assert!(recover(
        &root,
        &RecoveryEvidence {
            previous_generation: GENERATION_A.to_owned(),
            deliberate_confirmation: false,
        }
    )
    .is_err());
}

#[test]
fn recovery_verifies_dead_process_identity_and_persists_an_audit_marker() {
    let (_profile, root) = secure_profile_root();
    let mut former_owner = Command::new("/bin/sleep")
        .arg("30")
        .spawn()
        .expect("temporary owner process");
    let former_pid = former_owner.id();
    let former_start = process_start_identity(former_pid)
        .expect("identity query")
        .expect("live identity");
    former_owner.kill().expect("kill temporary owner");
    former_owner.wait().expect("reap temporary owner");
    write_owned_marker(&root, GENERATION_A, former_pid, &former_start);

    recover(
        &root,
        &RecoveryEvidence {
            previous_generation: GENERATION_A.to_owned(),
            deliberate_confirmation: true,
        },
    )
    .expect("verified explicit recovery");
    let marker = fs::read_to_string(root.join(".harness-runtime-owner")).expect("audit marker");
    assert!(marker.contains("state=recovered"));
    assert!(marker.contains(&format!("previousOwnerPid={former_pid}")));

    ProfileOwner::acquire(&root, RuntimeOwner::Tauri, GENERATION_B)
        .expect("ownership after recovery")
        .release()
        .expect("clean release");
}

#[test]
fn recovery_does_not_confuse_a_reused_pid_with_the_recorded_process() {
    let (_profile, root) = secure_profile_root();
    let current_identity = process_start_identity(std::process::id())
        .expect("identity query")
        .expect("current identity");
    let stale_identity = if current_identity.starts_with("macos:") {
        "macos:0:0"
    } else {
        "linux:0"
    };
    write_owned_marker(&root, GENERATION_A, std::process::id(), stale_identity);

    recover(
        &root,
        &RecoveryEvidence {
            previous_generation: GENERATION_A.to_owned(),
            deliberate_confirmation: true,
        },
    )
    .expect("PID reuse is distinguished by start identity");
}

fn write_owned_marker(root: &std::path::Path, generation: &str, pid: u32, identity: &str) {
    let marker = root.join(".harness-runtime-owner");
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(marker)
        .expect("marker fixture");
    write!(
        file,
        "version=1\nruntime=electron\ngeneration={generation}\nownerPid={pid}\nstartIdentity={identity}\nstate=owned\n"
    )
    .expect("marker contents");
    file.sync_all().expect("durable marker fixture");
}

#[test]
fn invalid_roots_generations_and_symlink_markers_fail_closed() {
    let (_profile, root) = secure_profile_root();
    assert!(ProfileOwner::acquire(&root, RuntimeOwner::Tauri, "short").is_err());

    let outside = tempdir().expect("outside");
    std::os::unix::fs::symlink(outside.path(), root.join(".harness-runtime-owner"))
        .expect("symlink marker");
    assert!(matches!(
        ProfileOwner::acquire(&root, RuntimeOwner::Tauri, GENERATION_A),
        Err(OwnershipError::InvalidRoot)
    ));

    let (_hardlink_profile, hardlink_root) = secure_profile_root();
    let hardlink_source = outside.path().join("marker-source");
    fs::write(&hardlink_source, b"untrusted").expect("hardlink source");
    fs::hard_link(
        &hardlink_source,
        hardlink_root.join(".harness-runtime-owner"),
    )
    .expect("hardlink marker");
    assert!(matches!(
        ProfileOwner::acquire(&hardlink_root, RuntimeOwner::Tauri, GENERATION_A),
        Err(OwnershipError::InvalidMarker)
    ));

    let broad_profile = tempdir().expect("broad profile");
    let broad_root = broad_profile
        .path()
        .canonicalize()
        .expect("canonical broad profile");
    fs::set_permissions(&broad_root, fs::Permissions::from_mode(0o755))
        .expect("broaden fixture mode");
    assert!(matches!(
        ProfileOwner::acquire(&broad_root, RuntimeOwner::Tauri, GENERATION_A),
        Err(OwnershipError::InvalidRoot)
    ));
}

#[test]
fn replacement_commits_only_after_store_success_and_rollback_preserves_legacy() {
    let legacy_reference = "legacy-reference";
    let legacy = b"opaque-electron-ciphertext";
    let mut transition =
        CredentialTransition::discover(legacy_reference, legacy).expect("legacy inventory");
    let mut store = FakeSecureStore::default();
    assert_eq!(
        transition.state(),
        ReauthenticationState::ReauthenticationRequired
    );

    store.fail_next_write();
    assert_eq!(
        transition.reconnect(&mut store, "replacement", b"synthetic-secret"),
        Err(CredentialError::StoreUnavailable)
    );
    assert_eq!(
        transition.state(),
        ReauthenticationState::ReauthenticationRequired
    );
    assert!(store.is_empty());
    assert!(transition.legacy_unchanged(legacy_reference, legacy));

    transition
        .reconnect(&mut store, "replacement", b"synthetic-secret")
        .expect("replacement stored");
    assert_eq!(transition.state(), ReauthenticationState::Connected);
    assert!(!store.is_empty());
    assert!(transition.legacy_unchanged(legacy_reference, legacy));

    drop(transition);
    let mut restarted =
        CredentialTransition::discover(legacy_reference, legacy).expect("restart inventory");
    restarted
        .restore_connected(&store, "replacement")
        .expect("restore injected store connection");
    assert_eq!(restarted.state(), ReauthenticationState::Connected);

    restarted.rollback(&mut store);
    assert!(store.is_empty());
    assert_eq!(
        restarted.state(),
        ReauthenticationState::ReauthenticationRequired
    );
    assert!(restarted.legacy_unchanged(legacy_reference, legacy));
}

#[test]
fn credential_boundaries_reject_empty_oversized_and_non_ascii_values() {
    assert!(CredentialTransition::discover("", b"opaque").is_err());
    assert!(CredentialTransition::discover("référence", b"opaque").is_err());
    assert!(CredentialTransition::discover(&"r".repeat(129), b"opaque").is_err());

    let mut transition =
        CredentialTransition::discover("legacy", b"opaque").expect("valid inventory");
    let mut store = FakeSecureStore::default();
    assert_eq!(
        transition.reconnect(&mut store, "replacement", b""),
        Err(CredentialError::EmptyCredential)
    );
    assert_eq!(
        transition.reconnect(&mut store, "replacement", &vec![b'x'; 16 * 1024 + 1]),
        Err(CredentialError::EmptyCredential)
    );
    assert!(store.is_empty());
    assert!(transition.legacy_unchanged("legacy", b"opaque"));
}

fn signed_update(artifact: &[u8]) -> (UpdateEnvelope, [u8; 32]) {
    let signing = SigningKey::from_bytes(&[7_u8; 32]);
    let mut envelope = UpdateEnvelope {
        version: "2.0.0".to_owned(),
        architecture: "arm64".to_owned(),
        channel: "promotion-proof".to_owned(),
        artifact_sha256: format!("{:x}", Sha256::digest(artifact)),
        signature: String::new(),
    };
    envelope.signature = BASE64.encode(
        signing
            .sign(canonical_payload(&envelope).as_bytes())
            .to_bytes(),
    );
    (envelope, signing.verifying_key().to_bytes())
}

#[test]
fn updater_accepts_only_a_correctly_signed_forward_artifact() {
    let artifact = b"throwaway-version-two";
    let (envelope, public_key) = signed_update(artifact);
    assert_eq!(
        verify_update(&envelope, artifact, &public_key, "1.0.0", "arm64"),
        Ok(())
    );
}

#[test]
fn updater_rejects_tamper_wrong_key_arch_channel_and_downgrade() {
    let artifact = b"throwaway-version-two";
    let (envelope, public_key) = signed_update(artifact);
    assert_eq!(
        verify_update(&envelope, b"tampered", &public_key, "1.0.0", "arm64"),
        Err(UpdateError::InvalidDigest)
    );
    assert_eq!(
        verify_update(&envelope, artifact, &[9_u8; 32], "1.0.0", "arm64"),
        Err(UpdateError::InvalidSignature)
    );
    assert_eq!(
        verify_update(&envelope, artifact, &public_key, "1.0.0", "x64"),
        Err(UpdateError::WrongArchitecture)
    );

    let (mut wrong_channel, public_key) = signed_update(artifact);
    wrong_channel.channel = "stable".to_owned();
    assert_eq!(
        verify_update(&wrong_channel, artifact, &public_key, "1.0.0", "arm64"),
        Err(UpdateError::WrongChannel)
    );
    assert_eq!(
        verify_update(&envelope, artifact, &public_key, "2.0.0", "arm64"),
        Err(UpdateError::Downgrade)
    );
    assert_eq!(
        verify_update(&envelope, artifact, &public_key, "3.0.0", "arm64"),
        Err(UpdateError::Downgrade)
    );
}

#[test]
fn updater_rejects_signature_over_mutated_metadata_and_invalid_versions() {
    let artifact = b"throwaway-version-two";
    let (mut envelope, public_key) = signed_update(artifact);
    envelope.version = "2.0.1".to_owned();
    assert_eq!(
        verify_update(&envelope, artifact, &public_key, "1.0.0", "arm64"),
        Err(UpdateError::InvalidSignature)
    );

    let (mut invalid_version, public_key) = signed_update(artifact);
    invalid_version.version = "02.0.0".to_owned();
    assert_eq!(
        verify_update(&invalid_version, artifact, &public_key, "1.0.0", "arm64"),
        Err(UpdateError::InvalidVersion)
    );
}
