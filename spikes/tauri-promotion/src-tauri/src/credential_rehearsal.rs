use std::{
    env, fs,
    fs::OpenOptions,
    io::{self, Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

use serde::Deserialize;
use tauri::{ActivationPolicy, Context, RunEvent, Wry};
use zeroize::{Zeroize, Zeroizing};

use crate::{
    credential_journal::{Checkpoint, CredentialError, CredentialJournal, ItemRef, Status, Vault},
    credential_keychain::{require_eligible_session, EligibleSession, Keychain, VaultRole},
    ownership_lease::native_temp_root,
};

const FLAG: &str = "--harness-credential-proof";
const FIXTURE_PREFIX: &str = "harness-tauri-credential-";
const APP_ID: &str = "com.serolo.harness.tauri-promotion-proof";
const EXECUTABLE: &str =
    "Harness Tauri Promotion Proof.app/Contents/MacOS/harness-tauri-promotion-spike";
const AUDIT: &str = "keychain-settings-baseline";
const MAX_FRAME: u64 = 2048;

#[derive(Deserialize)]
#[serde(transparent)]
struct PrivateValue(String);

impl PrivateValue {
    fn bounded(&self) -> Result<&[u8], CredentialError> {
        (self.0.len() == 64 && self.0.bytes().all(lower_hex))
            .then_some(self.0.as_bytes())
            .ok_or(CredentialError::InvalidCredential)
    }
}

impl Drop for PrivateValue {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

fn lower_hex(value: u8) -> bool {
    value.is_ascii_digit() || matches!(value, b'a'..=b'f')
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    root: PathBuf,
    fixture: String,
    generation: String,
    password: PrivateValue,
    action: Action,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Barrier {
    WriteIntent,
    ItemWritten,
    ConnectedPublished,
    RollbackIntent,
    ItemDeleted,
}

impl Barrier {
    fn name(self) -> &'static str {
        match self {
            Self::WriteIntent => "write_intent",
            Self::ItemWritten => "item_written",
            Self::ConnectedPublished => "connected_published",
            Self::RollbackIntent => "rollback_intent",
            Self::ItemDeleted => "item_deleted",
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Action {
    Initialize {},
    Status {},
    Cancel {},
    Connect {
        item: ItemRef,
        attempt: u32,
        replacement: PrivateValue,
        challenge: PrivateValue,
        confirmation: PrivateValue,
        barrier: Option<Barrier>,
    },
    Verify {
        expected: PrivateValue,
    },
    Rollback {
        barrier: Option<Barrier>,
    },
    Absent {
        item: ItemRef,
    },
    DecoySeed {
        item: ItemRef,
        replacement: PrivateValue,
    },
    DecoyVerify {
        item: ItemRef,
        expected: PrivateValue,
    },
    DecoyDelete {
        item: ItemRef,
    },
    Audit {
        item: ItemRef,
    },
    Lock {},
    MissingStore {},
    MissingItem {
        item: ItemRef,
    },
    Finish {},
}

pub(crate) fn run_if_requested(context: impl FnOnce() -> Context<Wry>) -> Option<i32> {
    let mut args = env::args_os().skip(1);
    let first = args.next()?;
    if first != FLAG {
        return args
            .any(|arg| arg == FLAG)
            .then(|| emit_exit("invalid_fixture"));
    }
    if args.next().is_some() {
        return Some(emit_exit("invalid_fixture"));
    }
    // Set before Security.framework can create any fixture file.
    unsafe { libc::umask(0o077) };
    // The OS login plus provisioner's attestation must pass before this mode may
    // inspect any keychain, including the default metadata.
    if let Err(error) = require_eligible_session() {
        return Some(emit_exit(error.category()));
    }
    let request = match read_request() {
        Ok(request) => request,
        Err(error) => return Some(emit_exit(error.category())),
    };
    let case = match fixture_path(&request.root, &request.fixture) {
        Ok(path) => path,
        Err(error) => return Some(emit_exit(error.category())),
    };
    let context = context();
    if context.config().identifier != APP_ID || !context.config().app.windows.is_empty() {
        return Some(emit_exit("invalid_fixture"));
    }
    // Resolve the Security session again on the proof worker.
    let app = tauri::Builder::default()
        .enable_macos_default_menu(false)
        .setup(move |app| {
            app.set_activation_policy(ActivationPolicy::Prohibited);
            let handle = app.handle().clone();
            thread::Builder::new()
                .name("credential-rehearsal".to_owned())
                .spawn(move || {
                    let result = require_eligible_session()
                        .and_then(|session| run(&session, &case, request));
                    handle.exit(emit_exit(result.unwrap_or_else(|error| error.category())));
                })?;
            Ok(())
        })
        .build(context);
    Some(match app {
        Ok(app) => app.run_return(|_, event| {
            if let RunEvent::ExitRequested {
                code: None, api, ..
            } = event
            {
                api.prevent_exit();
            }
        }),
        Err(_) => emit_exit("io"),
    })
}

fn read_request() -> Result<Request, CredentialError> {
    let mut frame = Zeroizing::new(Vec::new());
    io::stdin()
        .lock()
        .take(MAX_FRAME + 1)
        .read_to_end(&mut frame)
        .map_err(|_| CredentialError::Io)?;
    if frame.len() as u64 > MAX_FRAME {
        return Err(CredentialError::InvalidFixture);
    }
    serde_json::from_slice(&frame).map_err(|_| CredentialError::InvalidFixture)
}

fn private_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|file| {
        file.is_dir() && file.uid() == unsafe { libc::geteuid() } && file.mode() & 0o7777 == 0o700
    }) && fs::canonicalize(path).is_ok_and(|canonical| canonical == path)
}

fn fixture_path(root: &Path, fixture: &str) -> Result<PathBuf, CredentialError> {
    let temporary = native_temp_root().map_err(|_| CredentialError::InvalidFixture)?;
    let suffix = root
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix(FIXTURE_PREFIX));
    let executable = root.join(EXECUTABLE);
    let case = root.join(fixture);
    let valid = root.parent() == Some(temporary.as_path())
        && suffix.is_some_and(|value| {
            value.len() == 6 && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
        })
        && fixture.strip_prefix("case-").is_some_and(|number| {
            !number.is_empty()
                && number.len() <= 2
                && number.bytes().all(|byte| byte.is_ascii_digit())
        })
        && env::current_dir().is_ok_and(|cwd| cwd == root)
        && private_actor_paths(root)
        && env::current_exe().is_ok_and(|path| path == executable)
        && fs::canonicalize(&executable).is_ok_and(|path| path == executable)
        && fs::symlink_metadata(&executable).is_ok_and(|file| {
            file.is_file()
                && file.nlink() == 1
                && file.uid() == unsafe { libc::geteuid() }
                && file.mode() & 0o022 == 0
        })
        && [root, &case, &case.join("profile")]
            .into_iter()
            .all(private_dir);
    valid.then_some(case).ok_or(CredentialError::InvalidFixture)
}

fn private_actor_paths(root: &Path) -> bool {
    // Let Security.framework resolve the attested disposable login's real
    // account home. An override can redirect its login-keychain preferences.
    if env::var_os("HOME").is_some() {
        return false;
    }
    let Some(temporary) = env::var_os("TMPDIR") else {
        return false;
    };
    let temporary = Path::new(&temporary);
    let Some(actor) = temporary.parent() else {
        return false;
    };
    let actors = root.join("actors");
    actor.parent() == Some(actors.as_path())
        && actor
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| name.strip_prefix("actor-"))
            .is_some_and(|id| {
                !id.is_empty() && id.len() <= 4 && id.bytes().all(|byte| byte.is_ascii_digit())
            })
        && temporary == actor.join("tmp")
        && [actors.as_path(), actor, temporary]
            .into_iter()
            .all(private_dir)
}

fn store_baseline(case: &Path, hash: &[u8; 32]) -> Result<(), CredentialError> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(case.join(AUDIT))
        .map_err(|_| CredentialError::Io)?;
    file.write_all(hash)
        .and_then(|()| file.sync_all())
        .map_err(|_| CredentialError::Io)?;
    fs::File::open(case)
        .and_then(|file| file.sync_all())
        .map_err(|_| CredentialError::Io)
}

fn check_baseline(case: &Path, session: &EligibleSession) -> Result<(), CredentialError> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(case.join(AUDIT))
        .map_err(|_| CredentialError::InvalidFixture)?;
    let info = file.metadata().map_err(|_| CredentialError::Io)?;
    if !info.is_file()
        || info.len() != 32
        || info.nlink() != 1
        || info.uid() != unsafe { libc::geteuid() }
        || info.mode() & 0o7777 != 0o600
    {
        return Err(CredentialError::InvalidFixture);
    }
    let mut contents = [0; 32];
    (&file)
        .read_exact(&mut contents)
        .map_err(|_| CredentialError::Io)?;
    if contents == session.audit_baseline()? {
        Ok(())
    } else {
        Err(CredentialError::Conflict)
    }
}

fn check_default(session: &EligibleSession, item: &ItemRef) -> Result<(), CredentialError> {
    if session.default_has(item)? {
        Err(CredentialError::Conflict)
    } else {
        Ok(())
    }
}

fn run(
    session: &EligibleSession,
    case: &Path,
    request: Request,
) -> Result<&'static str, CredentialError> {
    let password = request.password.bounded()?;
    let profile = case.join("profile");
    if matches!(request.action, Action::MissingStore {}) {
        return match Keychain::open(
            session,
            case,
            VaultRole::Primary,
            &request.generation,
            password,
            false,
        ) {
            Err(CredentialError::Unavailable) => Ok("denied"),
            Err(error) => Err(error),
            Ok(_) => Err(CredentialError::InvalidState),
        };
    }
    if matches!(request.action, Action::Initialize {}) {
        let _lease = CredentialJournal::initialize(&profile, &request.generation)?;
        store_baseline(case, &session.audit_baseline()?)?;
        Keychain::open(
            session,
            case,
            VaultRole::Primary,
            &request.generation,
            password,
            true,
        )?;
        Keychain::open(
            session,
            case,
            VaultRole::Decoy,
            &request.generation,
            password,
            true,
        )?;
        check_baseline(case, session)?;
        return Ok("initialized");
    }
    // All operations, including decoys and audit, serialize with state transitions.
    let mut journal = CredentialJournal::open(&profile, &request.generation)?;
    if matches!(request.action, Action::Cancel {}) {
        return Ok("cancelled");
    }
    if let Action::Connect {
        attempt,
        item,
        replacement,
        challenge,
        confirmation,
        barrier,
    } = &request.action
    {
        if challenge.bounded()? != confirmation.bounded()? {
            return Ok("rejected");
        }
        if !item.is_valid() {
            return Err(CredentialError::InvalidCredential);
        }
        let replacement = replacement.bounded()?;
        journal.check_attempt(*attempt)?;
        if barrier
            .is_some_and(|value| matches!(value, Barrier::RollbackIntent | Barrier::ItemDeleted))
        {
            return Err(CredentialError::InvalidFixture);
        }
        let result = journal.connect_with(
            *attempt,
            item,
            replacement,
            || {
                check_baseline(case, session)?;
                check_default(session, item)?;
                Keychain::open(
                    session,
                    case,
                    VaultRole::Primary,
                    &request.generation,
                    password,
                    false,
                )
            },
            |point| pause_at(*barrier, point),
        );
        check_default(session, item)?;
        check_baseline(case, session)?;
        return result.map(|()| "connected");
    }
    check_baseline(case, session)?;
    let open = |role| Keychain::open(session, case, role, &request.generation, password, false);
    let result = match request.action {
        Action::Audit { item } => {
            check_default(session, &item)?;
            Ok("default_clean")
        }
        Action::DecoySeed { item, replacement } => {
            check_default(session, &item)?;
            open(VaultRole::Decoy)?.insert(&item, replacement.bounded()?)?;
            check_default(session, &item)?;
            Ok("decoy_seeded")
        }
        Action::DecoyVerify { item, expected } => {
            check_default(session, &item)?;
            let value = open(VaultRole::Decoy)?
                .lookup(&item)?
                .ok_or(CredentialError::Unavailable)?;
            if value.as_bytes() != expected.bounded()? {
                return Err(CredentialError::Conflict);
            }
            Ok("verified")
        }
        Action::DecoyDelete { item } => {
            let mut store = open(VaultRole::Decoy)?;
            store.delete(&item)?;
            if store.lookup(&item)?.is_some() {
                return Err(CredentialError::Conflict);
            }
            check_default(session, &item)?;
            Ok("decoy_deleted")
        }
        Action::Finish {} => {
            let mut primary = open(VaultRole::Primary)?;
            if !matches!(
                journal.reconcile(&mut primary)?,
                Status::ReauthenticationRequired
            ) {
                return Err(CredentialError::InvalidState);
            }
            open(VaultRole::Decoy)?.finish()?;
            primary.finish()?;
            Ok("finished")
        }
        action => run_primary(
            session,
            &mut journal,
            &mut open(VaultRole::Primary)?,
            action,
        ),
    };
    check_baseline(case, session)?;
    result
}

fn run_primary(
    session: &EligibleSession,
    journal: &mut CredentialJournal,
    vault: &mut Keychain,
    action: Action,
) -> Result<&'static str, CredentialError> {
    match action {
        Action::Status {} => Ok(match journal.reconcile(vault)? {
            Status::ReauthenticationRequired => "reauthentication_required",
            Status::Connected => "connected",
        }),
        Action::Verify { expected } => {
            if !journal.verify(vault, expected.bounded()?)? {
                return Err(CredentialError::Conflict);
            }
            Ok("verified")
        }
        Action::Rollback { barrier } => {
            if barrier.is_some_and(|value| {
                !matches!(value, Barrier::RollbackIntent | Barrier::ItemDeleted)
            }) {
                return Err(CredentialError::InvalidFixture);
            }
            journal.rollback(vault, |point| pause_at(barrier, point))?;
            Ok("reauthentication_required")
        }
        Action::Absent { item } => {
            if vault.lookup(&item)?.is_some() {
                return Err(CredentialError::Conflict);
            }
            check_default(session, &item)?;
            Ok("absent")
        }
        Action::Lock {} => {
            vault.lock()?;
            Ok("denied")
        }
        Action::MissingItem { item } => {
            vault.delete(&item)?;
            if vault.lookup(&item)?.is_some() {
                return Err(CredentialError::Conflict);
            }
            Ok("absent")
        }
        _ => Err(CredentialError::InvalidFixture),
    }
}

fn pause_at(barrier: Option<Barrier>, point: Checkpoint) -> Result<(), CredentialError> {
    let occurred = match point {
        Checkpoint::WriteIntent => Barrier::WriteIntent,
        Checkpoint::ItemWritten => Barrier::ItemWritten,
        Checkpoint::ConnectedPublished => Barrier::ConnectedPublished,
        Checkpoint::RollbackIntent => Barrier::RollbackIntent,
        Checkpoint::ItemDeleted => Barrier::ItemDeleted,
    };
    if barrier.is_some_and(|expected| expected.name() == occurred.name()) {
        emit(occurred.name()).map_err(|_| CredentialError::Io)?;
        thread::sleep(Duration::from_secs(12));
        return Err(CredentialError::Interrupted);
    }
    Ok(())
}

fn emit(status: &str) -> io::Result<()> {
    let mut output = io::stdout().lock();
    writeln!(output, "{{\"status\":\"{status}\"}}")?;
    output.flush()
}

fn emit_exit(status: &str) -> i32 {
    if emit(status).is_err() {
        1
    } else {
        0
    }
}
