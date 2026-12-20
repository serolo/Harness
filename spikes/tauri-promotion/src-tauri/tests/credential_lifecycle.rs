#![cfg(unix)]

use std::{
    collections::BTreeMap,
    fs::{self, OpenOptions},
    io::Write,
    os::unix::fs::{symlink, MetadataExt, OpenOptionsExt, PermissionsExt},
    path::Path,
};

use harness_tauri_promotion_spike::credential_journal::{
    Checkpoint, CredentialError, CredentialJournal, ItemRef, Secret, Status, Vault,
};
use tempfile::TempDir;

const GENERATION: &str = "11111111111111111111111111111111";
const OTHER_GENERATION: &str = "22222222222222222222222222222222";
const ACCOUNT: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OWNER: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const OTHER_OWNER: &str = "cccccccccccccccccccccccccccccccc";
const RETRY_ACCOUNT: &str = "dddddddddddddddddddddddddddddddd";
const REPLACEMENT: &[u8] = b"disposable-credential-replacement-from-test-only";
const RETRY_REPLACEMENT: &[u8] = b"disposable-credential-retry-different-test-value";
const JOURNAL: &str = "credential-state.json";
const LOCK: &str = "credential.lock";
const STAGING: &str = ".credential-state.pending";

struct Record {
    owner: String,
    value: Vec<u8>,
}

#[derive(Default)]
struct TestVault {
    records: BTreeMap<String, Record>,
    lookup_denied: bool,
    insert_denied: bool,
    insert_outcome_unknown: bool,
    delete_denied: bool,
    delete_claims_success: bool,
    lookups: usize,
    inserts: usize,
    deletes: usize,
}

impl TestVault {
    fn put_foreign(&mut self, account: &str) {
        self.records.insert(
            account.to_owned(),
            Record {
                owner: OTHER_OWNER.to_owned(),
                value: b"disposable-unrelated-entry".to_vec(),
            },
        );
    }

    fn holds(&self, item: &ItemRef, credential: &[u8]) -> bool {
        self.records
            .get(&item.account)
            .is_some_and(|record| record.owner == item.owner && record.value == credential)
    }

    fn provider_calls(&self) -> (usize, usize, usize) {
        (self.lookups, self.inserts, self.deletes)
    }
}

impl Vault for TestVault {
    fn lookup(&mut self, item: &ItemRef) -> Result<Option<Secret>, CredentialError> {
        self.lookups += 1;
        if self.lookup_denied {
            return Err(CredentialError::Unavailable);
        }
        match self.records.get(&item.account) {
            None => Ok(None),
            Some(record) if record.owner == item.owner => {
                Ok(Some(Secret::new(record.value.clone())))
            }
            Some(_) => Err(CredentialError::Conflict),
        }
    }

    fn insert(&mut self, item: &ItemRef, secret: &[u8]) -> Result<(), CredentialError> {
        self.inserts += 1;
        if self.insert_denied {
            return Err(CredentialError::Unavailable);
        }
        if self.records.contains_key(&item.account) {
            return Err(CredentialError::Conflict);
        }
        self.records.insert(
            item.account.clone(),
            Record {
                owner: item.owner.clone(),
                value: secret.to_vec(),
            },
        );
        if self.insert_outcome_unknown {
            return Err(CredentialError::Unavailable);
        }
        Ok(())
    }

    fn delete(&mut self, item: &ItemRef) -> Result<(), CredentialError> {
        self.deletes += 1;
        if self.delete_denied {
            return Err(CredentialError::Unavailable);
        }
        if let Some(record) = self.records.get(&item.account) {
            if record.owner != item.owner {
                return Err(CredentialError::Conflict);
            }
        }
        if !self.delete_claims_success {
            self.records.remove(&item.account);
        }
        Ok(())
    }
}

fn slot(account: &str) -> ItemRef {
    ItemRef {
        account: account.to_owned(),
        owner: OWNER.to_owned(),
    }
}

fn fixture() -> TempDir {
    let fixture = tempfile::Builder::new()
        .prefix("harness-tauri-credential-test-")
        .tempdir()
        .expect("private temporary credential fixture");
    fs::set_permissions(fixture.path(), fs::Permissions::from_mode(0o700))
        .expect("private fixture permissions");
    fixture
}

fn canonical(fixture: &TempDir) -> std::path::PathBuf {
    fixture.path().canonicalize().expect("canonical fixture")
}

fn find_state(path: &Path) -> String {
    let bytes = fs::read(path.join(JOURNAL)).expect("recorded journal");
    assert!(!bytes
        .windows(REPLACEMENT.len())
        .any(|part| part == REPLACEMENT));
    assert!(!bytes
        .windows(RETRY_REPLACEMENT.len())
        .any(|part| part == RETRY_REPLACEMENT));
    let journal: serde_json::Value = serde_json::from_slice(&bytes).expect("versioned journal");
    journal["state"]["kind"]
        .as_str()
        .expect("journal records a closed state")
        .to_owned()
}

fn private_file(path: &Path, contents: &[u8]) {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
        .expect("private synthetic file")
        .write_all(contents)
        .expect("write synthetic file");
}

fn interrupted_at(target: Checkpoint) -> impl FnMut(Checkpoint) -> Result<(), CredentialError> {
    move |point| {
        if point == target {
            return Err(CredentialError::Interrupted);
        }
        Ok(())
    }
}

#[test]
fn persists_only_the_committed_reference_and_keeps_a_successful_credential_across_relaunch() {
    let temporary = fixture();
    let path = canonical(&temporary);
    let mut journal = CredentialJournal::initialize(&path, GENERATION).expect("initialize journal");
    let mut vault = TestVault::default();
    let item = slot(ACCOUNT);
    assert_eq!(
        journal.reconcile(&mut vault).unwrap(),
        Status::ReauthenticationRequired
    );
    assert!(!matches!(journal.verify(&mut vault, REPLACEMENT), Ok(true)));
    assert_eq!(vault.inserts, 0);
    assert!(vault.records.is_empty());

    journal
        .connect(&mut vault, 1, &item, REPLACEMENT, |_| Ok(()))
        .expect("reauthenticate");
    assert!(vault.holds(&item, REPLACEMENT));
    assert_eq!(find_state(&path), "connected");
    let committed = fs::read(path.join(JOURNAL)).unwrap();
    let inode = fs::metadata(path.join(LOCK)).unwrap().ino();
    drop(journal);

    let mut relaunched = CredentialJournal::open(&path, GENERATION).expect("relaunch");
    assert_eq!(relaunched.reconcile(&mut vault).unwrap(), Status::Connected);
    assert!(relaunched.verify(&mut vault, REPLACEMENT).unwrap());
    assert!(!relaunched.verify(&mut vault, RETRY_REPLACEMENT).unwrap());
    assert!(relaunched
        .connect(&mut vault, 1, &item, RETRY_REPLACEMENT, |_| Ok(()))
        .is_err());
    assert_eq!(vault.inserts, 1);
    assert_eq!(vault.deletes, 0);
    assert_eq!(fs::read(path.join(JOURNAL)).unwrap(), committed);
    assert_eq!(fs::metadata(path.join(LOCK)).unwrap().ino(), inode);
    assert!(vault.holds(&item, REPLACEMENT));
}

#[test]
fn settles_each_store_or_journal_write_boundary_after_reopen() {
    for (boundary, persisted, has_item, connected) in [
        (Checkpoint::WriteIntent, "write_pending", false, false),
        (Checkpoint::ItemWritten, "write_pending", true, false),
        (Checkpoint::ConnectedPublished, "connected", true, true),
    ] {
        let temporary = fixture();
        let path = canonical(&temporary);
        let mut vault = TestVault::default();
        vault.put_foreign(RETRY_ACCOUNT);
        let item = slot(ACCOUNT);
        let mut journal = CredentialJournal::initialize(&path, GENERATION).unwrap();
        assert!(matches!(
            journal.connect(&mut vault, 1, &item, REPLACEMENT, interrupted_at(boundary)),
            Err(CredentialError::Interrupted)
        ));
        assert_eq!(find_state(&path), persisted);
        assert_eq!(vault.holds(&item, REPLACEMENT), has_item);
        drop(journal);

        let mut relaunched = CredentialJournal::open(&path, GENERATION).unwrap();
        let expected = if connected {
            Status::Connected
        } else {
            Status::ReauthenticationRequired
        };
        assert_eq!(relaunched.reconcile(&mut vault).unwrap(), expected);
        assert_eq!(relaunched.reconcile(&mut vault).unwrap(), expected);
        assert_eq!(vault.records.contains_key(ACCOUNT), connected);
        assert_eq!(vault.records.get(RETRY_ACCOUNT).unwrap().owner, OTHER_OWNER);
        if connected {
            assert!(relaunched.verify(&mut vault, REPLACEMENT).unwrap());
            assert_eq!(vault.inserts, 1);
            assert_eq!(vault.deletes, 0);
        } else {
            assert!(!matches!(
                relaunched.verify(&mut vault, REPLACEMENT),
                Ok(true)
            ));
            assert_eq!(find_state(&path), "reauthentication_required");
            let retry = slot(OTHER_GENERATION);
            relaunched
                .connect(&mut vault, 2, &retry, RETRY_REPLACEMENT, |_| Ok(()))
                .unwrap();
            assert!(vault.holds(&retry, RETRY_REPLACEMENT));
            assert!(!vault.records.contains_key(ACCOUNT));
        }
    }
}

#[test]
fn settles_both_rollback_crash_boundaries_without_deleting_an_unrelated_item() {
    for (boundary, still_present) in [
        (Checkpoint::RollbackIntent, true),
        (Checkpoint::ItemDeleted, false),
    ] {
        let temporary = fixture();
        let path = canonical(&temporary);
        let mut vault = TestVault::default();
        vault.put_foreign(RETRY_ACCOUNT);
        let item = slot(ACCOUNT);
        let mut journal = CredentialJournal::initialize(&path, GENERATION).unwrap();
        journal
            .connect(&mut vault, 1, &item, REPLACEMENT, |_| Ok(()))
            .unwrap();
        assert!(matches!(
            journal.rollback(&mut vault, interrupted_at(boundary)),
            Err(CredentialError::Interrupted)
        ));
        assert_eq!(find_state(&path), "rollback_pending");
        assert_eq!(vault.holds(&item, REPLACEMENT), still_present);
        drop(journal);

        let mut relaunched = CredentialJournal::open(&path, GENERATION).unwrap();
        assert_eq!(
            relaunched.reconcile(&mut vault).unwrap(),
            Status::ReauthenticationRequired
        );
        assert!(!vault.records.contains_key(ACCOUNT));
        assert_eq!(vault.records.get(RETRY_ACCOUNT).unwrap().owner, OTHER_OWNER);
        assert_eq!(find_state(&path), "reauthentication_required");
        let deletes = vault.deletes;
        relaunched.rollback(&mut vault, |_| Ok(())).unwrap();
        assert_eq!(vault.deletes, deletes);
    }
}

#[test]
fn a_consumed_callback_cannot_reconnect_after_rollback_or_interruption() {
    for interruption in [
        None,
        Some(Checkpoint::WriteIntent),
        Some(Checkpoint::ItemWritten),
    ] {
        let temporary = fixture();
        let path = canonical(&temporary);
        let item = slot(ACCOUNT);
        let mut vault = TestVault::default();
        let mut journal = CredentialJournal::initialize(&path, GENERATION).unwrap();
        if let Some(boundary) = interruption {
            assert!(matches!(
                journal.connect(&mut vault, 1, &item, REPLACEMENT, interrupted_at(boundary)),
                Err(CredentialError::Interrupted)
            ));
        } else {
            journal
                .connect(&mut vault, 1, &item, REPLACEMENT, |_| Ok(()))
                .unwrap();
            journal.rollback(&mut vault, |_| Ok(())).unwrap();
        }
        drop(journal);

        let mut relaunched = CredentialJournal::open(&path, GENERATION).unwrap();
        assert_eq!(
            relaunched.reconcile(&mut vault).unwrap(),
            Status::ReauthenticationRequired
        );
        assert!(vault.records.is_empty());
        let baseline = fs::read(path.join(JOURNAL)).unwrap();
        let calls = vault.provider_calls();
        for rejected_attempt in [1, 3, u32::MAX] {
            assert!(matches!(
                relaunched.connect(&mut vault, rejected_attempt, &item, REPLACEMENT, |_| Ok(())),
                Err(CredentialError::InvalidCredential)
            ));
        }
        assert_eq!(vault.provider_calls(), calls);
        assert!(vault.records.is_empty());
        assert!(fs::read(path.join(JOURNAL)).unwrap() == baseline);

        let retry_item = slot(RETRY_ACCOUNT);
        relaunched
            .connect(&mut vault, 2, &retry_item, RETRY_REPLACEMENT, |_| Ok(()))
            .unwrap();
        assert!(vault.holds(&retry_item, RETRY_REPLACEMENT));
        assert!(!vault.records.contains_key(ACCOUNT));
    }
}

#[test]
fn a_failed_provider_open_consumes_the_callback_before_any_provider_call() {
    let temporary = fixture();
    let path = canonical(&temporary);
    let mut journal = CredentialJournal::initialize(&path, GENERATION).unwrap();
    let item = slot(ACCOUNT);
    let mut opens = 0;
    assert!(matches!(
        journal.connect_with(
            1,
            &item,
            REPLACEMENT,
            || {
                opens += 1;
                Err::<TestVault, _>(CredentialError::Unavailable)
            },
            |_| Ok(())
        ),
        Err(CredentialError::Unavailable)
    ));
    assert_eq!(opens, 1);
    assert_eq!(find_state(&path), "reauthentication_required");
    let consumed = fs::read(path.join(JOURNAL)).unwrap();
    drop(journal);

    let mut relaunched = CredentialJournal::open(&path, GENERATION).unwrap();
    assert!(matches!(
        relaunched.connect_with(
            1,
            &item,
            REPLACEMENT,
            || {
                opens += 1;
                Ok(TestVault::default())
            },
            |_| Ok(())
        ),
        Err(CredentialError::InvalidCredential)
    ));
    assert_eq!(opens, 1);
    assert!(fs::read(path.join(JOURNAL)).unwrap() == consumed);

    let retry_item = slot(RETRY_ACCOUNT);
    relaunched
        .connect_with(
            2,
            &retry_item,
            RETRY_REPLACEMENT,
            || {
                opens += 1;
                Ok(TestVault::default())
            },
            |_| Ok(()),
        )
        .unwrap();
    assert_eq!(opens, 2);
    assert_eq!(find_state(&path), "connected");
}

#[test]
fn denied_and_ambiguous_provider_outcomes_never_publish_connected() {
    for ambiguous in [false, true] {
        let temporary = fixture();
        let path = canonical(&temporary);
        let item = slot(ACCOUNT);
        let mut vault = TestVault {
            insert_denied: !ambiguous,
            insert_outcome_unknown: ambiguous,
            ..TestVault::default()
        };
        let mut journal = CredentialJournal::initialize(&path, GENERATION).unwrap();
        assert!(journal
            .connect(&mut vault, 1, &item, REPLACEMENT, |_| Ok(()))
            .is_err());
        assert_ne!(find_state(&path), "connected");
        assert_eq!(vault.holds(&item, REPLACEMENT), ambiguous);
        drop(journal);
        let mut relaunched = CredentialJournal::open(&path, GENERATION).unwrap();

        if ambiguous {
            vault.lookup_denied = true;
            let pending = fs::read(path.join(JOURNAL)).unwrap();
            assert!(!matches!(
                relaunched.reconcile(&mut vault),
                Ok(Status::Connected)
            ));
            assert_eq!(fs::read(path.join(JOURNAL)).unwrap(), pending);
            assert_eq!(vault.deletes, 0);
            vault.lookup_denied = false;
        }
        assert_eq!(
            relaunched.reconcile(&mut vault).unwrap(),
            Status::ReauthenticationRequired
        );
        assert!(vault.records.is_empty());
        vault.insert_denied = false;
        vault.insert_outcome_unknown = false;
        let calls = vault.provider_calls();
        assert!(matches!(
            relaunched.connect(&mut vault, 1, &item, REPLACEMENT, |_| Ok(())),
            Err(CredentialError::InvalidCredential)
        ));
        assert_eq!(vault.provider_calls(), calls);
        let retry = slot(RETRY_ACCOUNT);
        relaunched
            .connect(&mut vault, 2, &retry, RETRY_REPLACEMENT, |_| Ok(()))
            .unwrap();
        assert!(vault.holds(&retry, RETRY_REPLACEMENT));
    }
}

#[test]
fn never_adopts_or_removes_a_foreign_item_even_when_its_account_matches() {
    let temporary = fixture();
    let path = canonical(&temporary);
    let item = slot(ACCOUNT);
    let mut vault = TestVault::default();
    let mut journal = CredentialJournal::initialize(&path, GENERATION).unwrap();
    assert!(matches!(
        journal.connect(
            &mut vault,
            1,
            &item,
            REPLACEMENT,
            interrupted_at(Checkpoint::WriteIntent)
        ),
        Err(CredentialError::Interrupted)
    ));
    drop(journal);
    vault.put_foreign(ACCOUNT);

    let mut relaunched = CredentialJournal::open(&path, GENERATION).unwrap();
    let before = fs::read(path.join(JOURNAL)).unwrap();
    assert!(relaunched.reconcile(&mut vault).is_err());
    assert!(relaunched.rollback(&mut vault, |_| Ok(())).is_err());
    assert_eq!(vault.deletes, 0);
    assert_eq!(vault.inserts, 0);
    assert_eq!(vault.records.get(ACCOUNT).unwrap().owner, OTHER_OWNER);
    assert_eq!(fs::read(path.join(JOURNAL)).unwrap(), before);
}

#[test]
fn holds_rollback_pending_until_the_provider_confirms_absence() {
    let temporary = fixture();
    let path = canonical(&temporary);
    let item = slot(ACCOUNT);
    let mut vault = TestVault::default();
    let mut journal = CredentialJournal::initialize(&path, GENERATION).unwrap();
    journal
        .connect(&mut vault, 1, &item, REPLACEMENT, |_| Ok(()))
        .unwrap();

    vault.delete_denied = true;
    assert!(journal.rollback(&mut vault, |_| Ok(())).is_err());
    assert_eq!(find_state(&path), "rollback_pending");
    assert!(vault.holds(&item, REPLACEMENT));
    drop(journal);
    let mut relaunched = CredentialJournal::open(&path, GENERATION).unwrap();

    vault.delete_denied = false;
    vault.delete_claims_success = true;
    assert!(!matches!(
        relaunched.reconcile(&mut vault),
        Ok(Status::ReauthenticationRequired)
    ));
    assert_eq!(find_state(&path), "rollback_pending");
    assert!(vault.holds(&item, REPLACEMENT));
    vault.delete_claims_success = false;
    assert_eq!(
        relaunched.reconcile(&mut vault).unwrap(),
        Status::ReauthenticationRequired
    );
    assert!(vault.records.is_empty());
}

#[test]
fn an_inaccessible_or_missing_committed_item_cannot_restore_connected() {
    let temporary = fixture();
    let path = canonical(&temporary);
    let item = slot(ACCOUNT);
    let mut vault = TestVault::default();
    let mut journal = CredentialJournal::initialize(&path, GENERATION).unwrap();
    journal
        .connect(&mut vault, 1, &item, REPLACEMENT, |_| Ok(()))
        .unwrap();
    drop(journal);

    let mut relaunched = CredentialJournal::open(&path, GENERATION).unwrap();
    vault.lookup_denied = true;
    assert!(!matches!(
        relaunched.reconcile(&mut vault),
        Ok(Status::Connected)
    ));
    assert!(!matches!(
        relaunched.verify(&mut vault, REPLACEMENT),
        Ok(true)
    ));
    vault.lookup_denied = false;
    assert_eq!(relaunched.reconcile(&mut vault).unwrap(), Status::Connected);
    vault.records.remove(ACCOUNT);
    assert!(!matches!(
        relaunched.reconcile(&mut vault),
        Ok(Status::Connected)
    ));
    assert!(!matches!(
        relaunched.verify(&mut vault, REPLACEMENT),
        Ok(true)
    ));
    assert_eq!(vault.inserts, 1);
    assert_eq!(vault.deletes, 0);
    assert_eq!(find_state(&path), "connected");
}

#[test]
fn refuses_empty_oversized_and_invalid_reference_inputs_before_a_provider_write() {
    let temporary = fixture();
    let path = canonical(&temporary);
    let mut vault = TestVault::default();
    let mut journal = CredentialJournal::initialize(&path, GENERATION).unwrap();
    for credential in [Vec::new(), vec![b't'; 128 * 1024]] {
        assert!(journal
            .connect(&mut vault, 1, &slot(ACCOUNT), &credential, |_| Ok(()))
            .is_err());
    }
    for account in ["", "../escaped", "EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE"] {
        assert!(journal
            .connect(&mut vault, 1, &slot(account), REPLACEMENT, |_| Ok(()))
            .is_err());
    }
    for owner in ["", "not-hex-💠", ".."] {
        let mut invalid = slot(ACCOUNT);
        invalid.owner = owner.to_owned();
        assert!(journal
            .connect(&mut vault, 1, &invalid, REPLACEMENT, |_| Ok(()))
            .is_err());
    }
    assert_eq!(vault.inserts, 0);
    assert!(vault.records.is_empty());
    assert_eq!(find_state(&path), "reauthentication_required");
}

#[test]
fn serializes_openers_and_rejects_wrong_or_malformed_generation_without_resetting() {
    let temporary = fixture();
    let path = canonical(&temporary);
    assert!(CredentialJournal::open(&path, GENERATION).is_err());
    assert!(!path.join(JOURNAL).exists());
    assert!(!path.join(LOCK).exists());
    assert!(CredentialJournal::initialize(&path, "../invalid").is_err());
    assert!(!path.join(JOURNAL).exists());

    let held = CredentialJournal::initialize(&path, GENERATION).unwrap();
    assert!(matches!(
        CredentialJournal::open(&path, GENERATION),
        Err(CredentialError::Busy)
    ));
    assert!(CredentialJournal::initialize(&path, GENERATION).is_err());
    let present = fs::read(path.join(JOURNAL)).unwrap();
    drop(held);
    assert!(CredentialJournal::open(&path, OTHER_GENERATION).is_err());
    assert!(CredentialJournal::open(&path, "123").is_err());
    assert!(CredentialJournal::initialize(&path, OTHER_GENERATION).is_err());
    assert_eq!(fs::read(path.join(JOURNAL)).unwrap(), present);
    let _same_generation = CredentialJournal::open(&path, GENERATION).unwrap();
}

#[test]
fn rejects_corrupt_unknown_or_missing_state_without_recreation() {
    let temporary = fixture();
    let path = canonical(&temporary);
    drop(CredentialJournal::initialize(&path, GENERATION).unwrap());
    let journal = path.join(JOURNAL);
    let initial = fs::read(&journal).unwrap();
    let mut unknown_version: serde_json::Value = serde_json::from_slice(&initial).unwrap();
    unknown_version["version"] = 99.into();
    let mut unknown_field: serde_json::Value = serde_json::from_slice(&initial).unwrap();
    unknown_field["state"]["unexpected"] = true.into();
    for malformed in [
        b"{\"version\":".to_vec(),
        serde_json::to_vec(&unknown_version).unwrap(),
        serde_json::to_vec(&unknown_field).unwrap(),
        vec![b' '; 128 * 1024],
    ] {
        fs::write(&journal, &malformed).unwrap();
        assert!(CredentialJournal::open(&path, GENERATION).is_err());
        assert!(fs::read(&journal).unwrap() == malformed);
    }
    fs::remove_file(&journal).unwrap();
    assert!(CredentialJournal::open(&path, GENERATION).is_err());
    assert!(!journal.exists());
}

#[test]
fn rejects_linked_journal_or_lock_without_touching_the_disposable_target() {
    for name in [JOURNAL, LOCK] {
        let temporary = fixture();
        let path = canonical(&temporary);
        drop(CredentialJournal::initialize(&path, GENERATION).unwrap());
        let protected = path.join(name);
        let target = path.join("unrelated-file");
        private_file(&target, b"unrelated synthetic sentinel");
        fs::remove_file(&protected).unwrap();

        symlink(&target, &protected).unwrap();
        assert!(CredentialJournal::open(&path, GENERATION).is_err());
        fs::remove_file(&protected).unwrap();
        fs::hard_link(&target, &protected).unwrap();
        assert!(CredentialJournal::open(&path, GENERATION).is_err());
        assert!(fs::read(&target).unwrap() == b"unrelated synthetic sentinel");
    }
}

#[test]
fn a_replaced_lock_cannot_authorize_a_contender_or_the_previous_owner() {
    let temporary = fixture();
    let path = canonical(&temporary);
    let mut held = CredentialJournal::initialize(&path, GENERATION).unwrap();
    let initial = fs::read(path.join(JOURNAL)).unwrap();
    fs::rename(path.join(LOCK), path.join("retired-synthetic-lock")).unwrap();
    private_file(&path.join(LOCK), b"");
    assert!(CredentialJournal::open(&path, GENERATION).is_err());

    let mut vault = TestVault::default();
    assert!(held
        .connect(&mut vault, 1, &slot(ACCOUNT), REPLACEMENT, |_| Ok(()))
        .is_err());
    assert_eq!(vault.inserts, 0);
    assert!(vault.records.is_empty());
    assert!(fs::read(path.join(JOURNAL)).unwrap() == initial);
}

#[test]
fn resumes_from_the_published_journal_and_discards_a_torn_staging_file() {
    let temporary = fixture();
    let path = canonical(&temporary);
    drop(CredentialJournal::initialize(&path, GENERATION).unwrap());
    private_file(&path.join(STAGING), b"{\"state\":\"torn partial write");

    let mut relaunched = CredentialJournal::open(&path, GENERATION).unwrap();
    let mut vault = TestVault::default();
    assert_eq!(
        relaunched.reconcile(&mut vault).unwrap(),
        Status::ReauthenticationRequired
    );
    let item = slot(ACCOUNT);
    relaunched
        .connect(&mut vault, 1, &item, REPLACEMENT, |_| Ok(()))
        .unwrap();
    assert!(vault.holds(&item, REPLACEMENT));
    assert_eq!(find_state(&path), "connected");
    assert!(!path.join(STAGING).exists());
}

#[test]
fn a_journal_publication_guard_failure_prevents_the_provider_write() {
    let temporary = fixture();
    let path = canonical(&temporary);
    let mut journal = CredentialJournal::initialize(&path, GENERATION).unwrap();
    let initial = fs::read(path.join(JOURNAL)).unwrap();
    let target = path.join("staging-link-target");
    private_file(&target, b"unrelated synthetic sentinel");
    symlink(&target, path.join(STAGING)).unwrap();

    let mut vault = TestVault::default();
    assert!(journal
        .connect(&mut vault, 1, &slot(ACCOUNT), REPLACEMENT, |_| Ok(()))
        .is_err());
    assert_eq!(vault.inserts, 0);
    assert!(vault.records.is_empty());
    assert!(fs::read(path.join(JOURNAL)).unwrap() == initial);
    assert!(fs::read(&target).unwrap() == b"unrelated synthetic sentinel");
}
