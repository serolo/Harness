use crate::{
    credential_journal::{CredentialError, ItemRef, Secret, Vault},
    ownership_lease::native_temp_root,
};
use sha2::{Digest, Sha256};
use std::{
    ffi::{c_char, c_void, CStr, CString, OsStr},
    fs::{self, Metadata, OpenOptions},
    io::{self, Read},
    mem::MaybeUninit,
    os::unix::{
        ffi::OsStrExt,
        fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
    ptr::{self, NonNull},
    slice,
};

type Result<T> = std::result::Result<T, CredentialError>;
type CfRef = *const c_void;

const LOGIN: &CStr = c"harness-credential-proof";
const LOGIN_HOME: &str = "/Users/harness-credential-proof";
const ATTESTATION: &str = "/private/var/db/harness-tauri-credential-proof";
const ROOT_PREFIX: &str = "harness-tauri-credential-";
const KEYCHAIN_NAME: &str = "credential-proof.keychain";
const KEYCHAIN_DB_NAME: &str = "credential-proof.keychain-db";
const SERVICE: &str = "com.serolo.harness.tauri-credential-proof";
const MAX_INPUT: usize = 4096;
const MAX_SEARCH_LIST: isize = 32;
const ADMIN_GID: u32 = 80; // Darwin local admin group.
const SESSION_ROOT: u32 = 0x0001;
const SESSION_GRAPHICAL: u32 = 0x0010;
const SESSION_REMOTE: u32 = 0x1000;
const UNLOCKED: u32 = 1;
const READABLE: u32 = 2;
const WRITABLE: u32 = 4;
const DUPLICATE: i32 = -25299;
const ITEM_NOT_FOUND: i32 = -25300;
const UTF8: u32 = 0x0800_0100;

#[derive(Clone, Copy, PartialEq, Eq)]
struct FileId {
    device: u64,
    inode: u64,
}

impl From<&Metadata> for FileId {
    fn from(metadata: &Metadata) -> Self {
        Self {
            device: metadata.dev(),
            inode: metadata.ino(),
        }
    }
}

pub struct EligibleSession {
    uid: u32,
}

pub fn require_eligible_session() -> Result<EligibleSession> {
    let uid = unsafe { libc::geteuid() };
    if uid < 501 || uid != unsafe { libc::getuid() } {
        return Err(CredentialError::Ineligible);
    }

    let mut passwd = MaybeUninit::<libc::passwd>::uninit();
    let mut record = ptr::null_mut();
    let mut buffer = [0 as c_char; 16_384];
    let status = unsafe {
        libc::getpwuid_r(
            uid,
            passwd.as_mut_ptr(),
            buffer.as_mut_ptr(),
            buffer.len(),
            &mut record,
        )
    };
    if status != 0 || record != passwd.as_mut_ptr() {
        return Err(CredentialError::Ineligible);
    }
    let passwd = unsafe { passwd.assume_init() };
    if passwd.pw_uid != uid
        || passwd.pw_name.is_null()
        || passwd.pw_dir.is_null()
        || unsafe { CStr::from_ptr(passwd.pw_name) } != LOGIN
        || unsafe { CStr::from_ptr(passwd.pw_dir) }.to_bytes() != LOGIN_HOME.as_bytes()
    {
        return Err(CredentialError::Ineligible);
    }
    verify_non_admin(passwd.pw_gid).map_err(|_| CredentialError::Ineligible)?;
    verify_attestation(uid).map_err(|_| CredentialError::Ineligible)?;
    let session = EligibleSession { uid };
    session
        .verify_context()
        .map_err(|_| CredentialError::Ineligible)?;
    os_result(unsafe { SecKeychainSetUserInteractionAllowed(0) })?;
    Ok(session)
}

fn verify_non_admin(primary_gid: u32) -> Result<()> {
    let mut groups = [0; 128];
    let mut group_count = groups.len() as i32;
    let primary = i32::try_from(primary_gid).map_err(|_| CredentialError::InvalidFixture)?;
    let status = unsafe {
        libc::getgrouplist(
            LOGIN.as_ptr(),
            primary,
            groups.as_mut_ptr(),
            &mut group_count,
        )
    };
    let mut active_groups = [0; 128];
    let active_count =
        unsafe { libc::getgroups(active_groups.len() as i32, active_groups.as_mut_ptr()) };
    let is_privileged = |group| matches!(group, 0 | ADMIN_GID);
    if status < 0
        || group_count <= 0
        || group_count as usize > groups.len()
        || active_count < 0
        || active_count as usize > active_groups.len()
        || is_privileged(primary_gid)
        || is_privileged(unsafe { libc::getegid() })
        || groups[..group_count as usize]
            .iter()
            .any(|&group| is_privileged(group as u32))
        || active_groups[..active_count as usize]
            .iter()
            .copied()
            .any(is_privileged)
    {
        return Err(CredentialError::InvalidFixture);
    }
    Ok(())
}

fn verify_attestation(uid: u32) -> Result<()> {
    let path = Path::new(ATTESTATION);
    let directory = path.parent().ok_or(CredentialError::InvalidFixture)?;
    let directory_meta =
        fs::symlink_metadata(directory).map_err(|_| CredentialError::InvalidFixture)?;
    if !directory_meta.is_dir()
        || directory_meta.uid() != 0
        || directory_meta.mode() & 0o022 != 0
        || fs::canonicalize(directory).ok().as_deref() != Some(directory)
    {
        return Err(CredentialError::InvalidFixture);
    }
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK)
        .open(path)
        .map_err(|_| CredentialError::InvalidFixture)?;
    let metadata = file
        .metadata()
        .map_err(|_| CredentialError::InvalidFixture)?;
    if !metadata.is_file()
        || metadata.uid() != 0
        || metadata.nlink() != 1
        || metadata.mode() & 0o022 != 0
    {
        return Err(CredentialError::InvalidFixture);
    }
    let mut content = Vec::new();
    file.take(128)
        .read_to_end(&mut content)
        .map_err(|_| CredentialError::InvalidFixture)?;
    if content != format!("harness-credential-proof-v1:{uid}\n").as_bytes() {
        return Err(CredentialError::InvalidFixture);
    }
    Ok(())
}

impl EligibleSession {
    fn verify_context(&self) -> Result<()> {
        let console = fs::metadata("/dev/console").map_err(|_| CredentialError::InvalidFixture)?;
        if unsafe { libc::geteuid() } != self.uid || console.uid() != self.uid {
            return Err(CredentialError::InvalidFixture);
        }
        let mut session = 0;
        let mut attributes = 0;
        // This queries the process's security session, not any keychain.
        let status = unsafe { SessionGetInfo(u32::MAX, &mut session, &mut attributes) };
        if status != 0
            || session == 0
            || attributes & SESSION_GRAPHICAL == 0
            || attributes & (SESSION_ROOT | SESSION_REMOTE) != 0
        {
            return Err(CredentialError::InvalidFixture);
        }
        Ok(())
    }

    fn disposable_default(&self) -> Result<(OwnedCf, PathBuf)> {
        self.verify_context()?;
        let mut reference = ptr::null();
        let raw_status = unsafe { SecKeychainCopyDefault(&mut reference) };
        let keychain = owned_result(raw_status, reference)?;
        let path = keychain_path(keychain.get())?;
        let parent = Path::new(LOGIN_HOME).join("Library/Keychains");
        if path.parent() != Some(parent.as_path())
            || !matches!(
                path.file_name().and_then(OsStr::to_str),
                Some("login.keychain" | "login.keychain-db")
            )
        {
            return Err(CredentialError::InvalidFixture);
        }
        private_file(&path, self.uid)?;
        Ok((keychain, path))
    }

    /// The digest contains configuration only and stays in the private fixture.
    pub fn audit_baseline(&self) -> Result<[u8; 32]> {
        let (default, path) = self.disposable_default()?;
        let mut settings = KeychainSettings {
            version: 1,
            lock_on_sleep: 0,
            use_lock_interval: 0,
            lock_interval: 0,
        };
        os_result(unsafe { SecKeychainCopySettings(default.get(), &mut settings) })?;
        let mut list = ptr::null();
        let status = unsafe { SecKeychainCopySearchList(&mut list) };
        let list = owned_result(status, list)?;
        if unsafe { CFGetTypeID(list.get()) != CFArrayGetTypeID() } {
            return Err(CredentialError::Unavailable);
        }
        let count = unsafe { CFArrayGetCount(list.get()) };
        if !(0..=MAX_SEARCH_LIST).contains(&count) {
            return Err(CredentialError::Unavailable);
        }
        let mut digest = Sha256::new();
        add_path_digest(&mut digest, &path);
        digest.update(settings.version.to_le_bytes());
        digest.update([settings.lock_on_sleep, settings.use_lock_interval]);
        digest.update(settings.lock_interval.to_le_bytes());
        digest.update((count as u32).to_le_bytes());
        for index in 0..count {
            let entry = unsafe { CFArrayGetValueAtIndex(list.get(), index) };
            let path = keychain_path(entry)?;
            add_path_digest(&mut digest, &path);
        }
        Ok(digest.finalize().into())
    }

    pub fn default_has(&self, item: &ItemRef) -> Result<bool> {
        validate_reference(item)?;
        let (keychain, path) = self.disposable_default()?;
        let Some(found) = find_account(keychain.get(), &item.account)? else {
            return Ok(false);
        };
        verify_item_keychain(found.get(), &path)?;
        // An account collision in the disposable default is evidence of misrouting,
        // regardless of its transaction label. Never request the default item's data.
        Ok(true)
    }
}

fn add_path_digest(digest: &mut Sha256, path: &Path) {
    let bytes = path.as_os_str().as_bytes();
    digest.update((bytes.len() as u32).to_le_bytes());
    digest.update(bytes);
}

#[derive(Clone, Copy)]
pub enum VaultRole {
    Primary,
    Decoy,
}

struct VaultPath {
    directories: [(PathBuf, FileId); 3],
    path: PathBuf,
    id: FileId,
    uid: u32,
}

pub struct Keychain<'a> {
    reference: OwnedCf,
    location: VaultPath,
    session: &'a EligibleSession,
    identity: ItemRef,
}

impl<'a> Keychain<'a> {
    pub fn open(
        session: &'a EligibleSession,
        case_root: &Path,
        role: VaultRole,
        generation: &str,
        password: &[u8],
        create: bool,
    ) -> Result<Self> {
        if password.len() < 32
            || password.len() > MAX_INPUT
            || !password.iter().all(|byte| byte.is_ascii_graphic())
        {
            return Err(CredentialError::InvalidCredential);
        }
        let identity = fixture_identity(role, generation)?;
        let [root, case, directory] = pin_directories(case_root, role, session.uid)?;
        let base = directory.0.join(KEYCHAIN_NAME);
        let db = directory.0.join(KEYCHAIN_DB_NAME);
        let existing = select_vault_file(&base, &db, session.uid)?;
        let (path_before, id_before) = match (create, existing) {
            (true, None) => (base.as_path(), None),
            (false, Some((path, id))) => (path, Some(id)),
            (true, Some(_)) => return Err(CredentialError::Conflict),
            (false, None) => return Err(CredentialError::Unavailable),
        };
        let path_c = CString::new(path_before.as_os_str().as_bytes())
            .map_err(|_| CredentialError::InvalidFixture)?;
        // Verify where the file-based API could fall back before any write.
        session.disposable_default()?;
        let mut reference = ptr::null();
        let status = unsafe {
            if create {
                SecKeychainCreate(
                    path_c.as_ptr(),
                    password.len() as u32,
                    password.as_ptr().cast(),
                    0,
                    ptr::null(),
                    &mut reference,
                )
            } else {
                SecKeychainOpen(path_c.as_ptr(), &mut reference)
            }
        };
        let reference = owned_result(status, reference)?;
        let path = keychain_path(reference.get())?;
        let Some((bound, id)) = select_vault_file(&base, &db, session.uid)? else {
            return Err(CredentialError::Unavailable);
        };
        if path != bound || id_before.is_some_and(|expected| id != expected || path != path_before)
        {
            return Err(CredentialError::Unavailable);
        }
        let mut keychain = Self {
            reference,
            location: VaultPath {
                directories: [root, case, directory],
                path,
                id,
                uid: session.uid,
            },
            session,
            identity,
        };
        keychain.verify()?; // Check before handing the password to the provider.
        keychain.lock()?;
        os_result(unsafe {
            SecKeychainUnlock(
                keychain.reference.get(),
                password.len() as u32,
                password.as_ptr().cast(),
                1,
            )
        })?;
        keychain.refresh_after_native_write()?;
        keychain.require_permissions(UNLOCKED | READABLE | WRITABLE)?;
        if session.default_has(&keychain.identity)? {
            return Err(CredentialError::Unavailable);
        }
        if create {
            let identity = keychain.identity.clone();
            keychain.add_exclusive(&identity, identity.owner.as_bytes())?;
        }
        keychain.verify_fixture_identity()?;
        Ok(keychain)
    }

    pub fn lock(&mut self) -> Result<()> {
        self.verify()?;
        os_result(unsafe { SecKeychainLock(self.reference.get()) })?;
        if self.status()? & UNLOCKED != 0 {
            return Err(CredentialError::Unavailable);
        }
        Ok(())
    }

    fn verify_location(&self) -> Result<FileId> {
        self.session.verify_context()?;
        for (path, expected) in &self.location.directories {
            if private_directory(path, self.location.uid)? != *expected {
                return Err(CredentialError::Unavailable);
            }
        }
        if keychain_path(self.reference.get())? != self.location.path {
            return Err(CredentialError::Unavailable);
        }
        let base = self.location.directories[2].0.join(KEYCHAIN_NAME);
        let db = self.location.directories[2].0.join(KEYCHAIN_DB_NAME);
        let Some((path, id)) = select_vault_file(&base, &db, self.location.uid)? else {
            return Err(CredentialError::Unavailable);
        };
        if path != self.location.path {
            return Err(CredentialError::Unavailable);
        }
        Ok(id)
    }

    fn verify(&self) -> Result<()> {
        if self.verify_location()? != self.location.id {
            return Err(CredentialError::Unavailable);
        }
        Ok(())
    }

    fn refresh_after_native_write(&mut self) -> Result<()> {
        // The file-based Keychain commits by atomic rename. Re-pin only after
        // our own call, without changing the protected directory or path.
        self.location.id = self.verify_location()?;
        Ok(())
    }

    fn status(&self) -> Result<u32> {
        let mut status = 0;
        os_result(unsafe { SecKeychainGetStatus(self.reference.get(), &mut status) })?;
        Ok(status)
    }

    fn require_permissions(&self, flags: u32) -> Result<()> {
        self.verify()?;
        if self.status()? & flags != flags {
            return Err(CredentialError::Unavailable);
        }
        Ok(())
    }

    fn locate_owned(&self, item: &ItemRef) -> Result<Option<OwnedCf>> {
        validate_reference(item)?;
        self.require_permissions(UNLOCKED | READABLE)?;
        let Some(reference) = find_account(self.reference.get(), &item.account)? else {
            self.verify()?;
            return Ok(None);
        };
        self.verify()?;
        verify_item_keychain(reference.get(), &self.location.path)?;
        verify_attributes(reference.get(), item)?;
        Ok(Some(reference))
    }

    fn verify_fixture_identity(&self) -> Result<()> {
        let reference = self
            .locate_owned(&self.identity)?
            .ok_or(CredentialError::InvalidFixture)?;
        if read_value(reference.get())?.as_bytes() != self.identity.owner.as_bytes() {
            return Err(CredentialError::InvalidFixture);
        }
        Ok(())
    }

    fn add_exclusive(&mut self, item: &ItemRef, secret: &[u8]) -> Result<()> {
        validate_reference(item)?;
        if secret.is_empty() || secret.len() > MAX_INPUT {
            return Err(CredentialError::InvalidCredential);
        }
        self.session.disposable_default()?;
        self.require_permissions(UNLOCKED | READABLE | WRITABLE)?;
        let service = string_cf(SERVICE)?;
        let account = string_cf(&item.account)?;
        let owner = data_cf(item.owner.as_bytes())?;
        let data = data_cf(secret)?;
        let keys = unsafe {
            [
                kSecClass,
                kSecAttrService,
                kSecAttrAccount,
                kSecAttrGeneric,
                kSecValueData,
                kSecUseKeychain,
                kSecReturnRef,
            ]
        };
        let values = unsafe {
            [
                kSecClassGenericPassword,
                service.get(),
                account.get(),
                owner.get(),
                data.get(),
                self.reference.get(),
                kCFBooleanTrue,
            ]
        };
        let dictionary = OwnedCf::new(unsafe {
            CFDictionaryCreate(
                ptr::null(),
                keys.as_ptr(),
                values.as_ptr(),
                keys.len() as isize,
                ptr::addr_of!(kCFTypeDictionaryKeyCallBacks).cast(),
                ptr::addr_of!(kCFTypeDictionaryValueCallBacks).cast(),
            )
        })?;
        self.require_permissions(UNLOCKED | READABLE | WRITABLE)?;
        let mut result = ptr::null();
        let status = unsafe { SecItemAdd(dictionary.get(), &mut result) };
        if status == DUPLICATE {
            drop(OwnedCf::from_raw(result));
            return Err(CredentialError::Conflict);
        }
        let result = owned_result(status, result)?;
        // A write with an unverified result stays pending. Conflict means that
        // the exclusive add definitively did not write.
        verify_item_keychain(result.get(), &self.location.path)
            .and_then(|()| verify_attributes(result.get(), item))
            .map_err(|_| CredentialError::Unavailable)?;
        self.refresh_after_native_write()?;
        Ok(())
    }

    fn delete_owned(&mut self, item: &ItemRef) -> Result<()> {
        self.require_permissions(UNLOCKED | READABLE | WRITABLE)?;
        if let Some(reference) = self.locate_owned(item)? {
            self.verify()?;
            os_result(unsafe { SecKeychainItemDelete(reference.get()) })?;
            self.refresh_after_native_write()?;
        }
        if self.locate_owned(item)?.is_some() {
            return Err(CredentialError::Unavailable);
        }
        Ok(())
    }

    /// Remove the fixture identity last, after the runner checks owned slots.
    pub fn finish(&mut self) -> Result<()> {
        self.verify_fixture_identity()?;
        self.delete_owned(&self.identity.clone())
    }
}

impl Vault for Keychain<'_> {
    fn lookup(&mut self, item: &ItemRef) -> Result<Option<Secret>> {
        self.verify_fixture_identity()?;
        let value = self
            .locate_owned(item)?
            .map(|reference| read_value(reference.get()))
            .transpose()?;
        self.verify()?;
        Ok(value)
    }

    fn insert(&mut self, item: &ItemRef, secret: &[u8]) -> Result<()> {
        self.verify_fixture_identity()?;
        if item.account == self.identity.account {
            return Err(CredentialError::Conflict);
        }
        self.add_exclusive(item, secret)?;
        self.verify_fixture_identity()
            .map_err(|_| CredentialError::Unavailable)
    }

    fn delete(&mut self, item: &ItemRef) -> Result<()> {
        self.verify_fixture_identity()?;
        if item.account == self.identity.account {
            return Err(CredentialError::Conflict);
        }
        self.delete_owned(item)?;
        self.verify_fixture_identity()
    }
}

fn pin_directories(case_root: &Path, role: VaultRole, uid: u32) -> Result<[(PathBuf, FileId); 3]> {
    let root = case_root.parent().ok_or(CredentialError::InvalidFixture)?;
    let temp = native_temp_root().map_err(|_| CredentialError::InvalidFixture)?;
    let fixture_suffix = root
        .file_name()
        .and_then(OsStr::to_str)
        .and_then(|name| name.strip_prefix(ROOT_PREFIX));
    let case_suffix = case_root
        .file_name()
        .and_then(OsStr::to_str)
        .and_then(|name| name.strip_prefix("case-"));
    if root.parent() != Some(temp.as_path())
        || !fixture_suffix.is_some_and(|suffix| {
            suffix.len() == 6 && suffix.bytes().all(|byte| byte.is_ascii_alphanumeric())
        })
        || !case_suffix.is_some_and(|suffix| {
            (1..=4).contains(&suffix.len()) && suffix.bytes().all(|byte| byte.is_ascii_digit())
        })
    {
        return Err(CredentialError::InvalidFixture);
    }
    let name = match role {
        VaultRole::Primary => "primary",
        VaultRole::Decoy => "decoy",
    };
    let directory = case_root.join(name);
    Ok([
        (root.to_owned(), private_directory(root, uid)?),
        (case_root.to_owned(), private_directory(case_root, uid)?),
        (directory.clone(), private_directory(&directory, uid)?),
    ])
}

fn private_directory(path: &Path, uid: u32) -> Result<FileId> {
    let stat = fs::symlink_metadata(path).map_err(|_| CredentialError::InvalidFixture)?;
    if !stat.is_dir()
        || stat.uid() != uid
        || stat.mode() & 0o777 != 0o700
        || fs::canonicalize(path).ok().as_deref() != Some(path)
    {
        return Err(CredentialError::InvalidFixture);
    }
    Ok(FileId::from(&stat))
}

fn validate_file(path: &Path, stat: Metadata, uid: u32) -> Result<FileId> {
    if !stat.is_file()
        || stat.uid() != uid
        || stat.nlink() != 1
        || stat.mode() & 0o777 != 0o600
        || fs::canonicalize(path).ok().as_deref() != Some(path)
    {
        return Err(CredentialError::InvalidFixture);
    }
    Ok(FileId::from(&stat))
}

fn private_file(path: &Path, uid: u32) -> Result<FileId> {
    let stat = fs::symlink_metadata(path).map_err(|_| CredentialError::Unavailable)?;
    validate_file(path, stat, uid)
}

fn select_vault_file<'a>(
    base: &'a Path,
    db: &'a Path,
    uid: u32,
) -> Result<Option<(&'a Path, FileId)>> {
    let mut existing = None;
    for path in [base, db] {
        match fs::symlink_metadata(path) {
            Ok(stat) => {
                let id = validate_file(path, stat, uid)?;
                if existing.replace((path, id)).is_some() {
                    return Err(CredentialError::InvalidFixture);
                }
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(_) => return Err(CredentialError::Unavailable),
        }
    }
    Ok(existing)
}

fn valid_opaque_id(value: &str) -> bool {
    value.len() == 32
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn fixture_identity(role: VaultRole, generation: &str) -> Result<ItemRef> {
    if !valid_opaque_id(generation) {
        return Err(CredentialError::InvalidState);
    }
    let mut digest = Sha256::new();
    digest.update(b"tauri-credential-proof-vault-v1");
    digest.update([match role {
        VaultRole::Primary => 0,
        VaultRole::Decoy => 1,
    }]);
    digest.update(generation.as_bytes());
    let id = format!("{:x}", digest.finalize());
    Ok(ItemRef {
        account: id[..32].to_owned(),
        owner: id[32..].to_owned(),
    })
}

fn validate_reference(item: &ItemRef) -> Result<()> {
    if !item.is_valid() {
        return Err(CredentialError::InvalidState);
    }
    Ok(())
}

fn find_account(keychain: CfRef, account: &str) -> Result<Option<OwnedCf>> {
    if keychain.is_null() {
        return Err(CredentialError::InvalidFixture);
    }
    let mut result = ptr::null();
    let status = unsafe {
        SecKeychainFindGenericPassword(
            keychain,
            SERVICE.len() as u32,
            SERVICE.as_ptr().cast(),
            account.len() as u32,
            account.as_ptr().cast(),
            ptr::null_mut(),
            ptr::null_mut(),
            &mut result,
        )
    };
    if status == ITEM_NOT_FOUND && result.is_null() {
        return Ok(None);
    }
    owned_result(status, result).map(Some)
}

fn verify_item_keychain(item: CfRef, path: &Path) -> Result<()> {
    if item.is_null() || unsafe { CFGetTypeID(item) != SecKeychainItemGetTypeID() } {
        return Err(CredentialError::Unavailable);
    }
    let mut reference = ptr::null();
    let status = unsafe { SecKeychainItemCopyKeychain(item, &mut reference) };
    let owner = owned_result(status, reference)?;
    if keychain_path(owner.get())? != path {
        return Err(CredentialError::Conflict);
    }
    Ok(())
}

fn verify_attributes(reference: CfRef, item: &ItemRef) -> Result<()> {
    const CLASS: u32 = u32::from_be_bytes(*b"genp");
    const TAGS: [u32; 3] = [
        u32::from_be_bytes(*b"svce"),
        u32::from_be_bytes(*b"acct"),
        u32::from_be_bytes(*b"gena"),
    ];
    let mut entries = TAGS.map(|tag| KeychainAttribute {
        tag,
        length: 0,
        data: ptr::null_mut(),
    });
    let mut attributes = KeychainAttributeList {
        count: entries.len() as u32,
        attributes: entries.as_mut_ptr(),
    };
    let mut item_class = 0;
    let status = unsafe {
        SecKeychainItemCopyContent(
            reference,
            &mut item_class,
            &mut attributes,
            ptr::null_mut(),
            ptr::null_mut(),
        )
    };
    let expected = [
        SERVICE.as_bytes(),
        item.account.as_bytes(),
        item.owner.as_bytes(),
    ];
    let matches = status == 0
        && item_class == CLASS
        && entries
            .iter()
            .zip(TAGS)
            .zip(expected)
            .all(|((entry, tag), value)| {
                if entry.tag != tag || entry.data.is_null() || entry.length as usize != value.len()
                {
                    return false;
                }
                unsafe { slice::from_raw_parts(entry.data.cast::<u8>(), value.len()) == value }
            });
    let free = unsafe { SecKeychainItemFreeContent(&mut attributes, ptr::null_mut()) };
    os_result(status)?;
    os_result(free)?;
    if !matches {
        return Err(CredentialError::Conflict);
    }
    Ok(())
}

fn read_value(reference: CfRef) -> Result<Secret> {
    let mut length = 0_u32;
    let mut buffer = ptr::null_mut();
    let status = unsafe {
        SecKeychainItemCopyContent(
            reference,
            ptr::null_mut(),
            ptr::null_mut(),
            &mut length,
            &mut buffer,
        )
    };
    let length = length as usize;
    let value = if status == 0 && !buffer.is_null() && (1..=MAX_INPUT).contains(&length) {
        let bytes = unsafe { slice::from_raw_parts_mut(buffer.cast::<u8>(), length) };
        let value = Secret::new(bytes.to_vec());
        for byte in bytes {
            unsafe { ptr::write_volatile(byte, 0) };
        }
        Ok(value)
    } else {
        Err(CredentialError::Unavailable)
    };
    if !buffer.is_null() {
        os_result(unsafe { SecKeychainItemFreeContent(ptr::null_mut(), buffer) })?;
    }
    value
}

fn keychain_path(reference: CfRef) -> Result<PathBuf> {
    if reference.is_null() || unsafe { CFGetTypeID(reference) != SecKeychainGetTypeID() } {
        return Err(CredentialError::Unavailable);
    }
    let mut bytes = [0_u8; 4096];
    let mut length = bytes.len() as u32;
    os_result(unsafe { SecKeychainGetPath(reference, &mut length, bytes.as_mut_ptr().cast()) })?;
    let length = length as usize;
    if length == 0 || length >= bytes.len() || bytes[length] != 0 || bytes[..length].contains(&0) {
        return Err(CredentialError::Unavailable);
    }
    let path = PathBuf::from(OsStr::from_bytes(&bytes[..length]));
    if !path.is_absolute() {
        return Err(CredentialError::Unavailable);
    }
    Ok(path)
}

struct OwnedCf(NonNull<c_void>);

impl OwnedCf {
    fn from_raw(reference: CfRef) -> Option<Self> {
        NonNull::new(reference.cast_mut()).map(Self)
    }

    fn new(reference: CfRef) -> Result<Self> {
        Self::from_raw(reference).ok_or(CredentialError::Unavailable)
    }

    fn get(&self) -> CfRef {
        self.0.as_ptr()
    }
}

impl Drop for OwnedCf {
    fn drop(&mut self) {
        // All wrapped references are returned under the Core Foundation create rule.
        unsafe { CFRelease(self.get()) };
    }
}

fn owned_result(status: i32, reference: CfRef) -> Result<OwnedCf> {
    let owned = OwnedCf::from_raw(reference);
    os_result(status)?;
    owned.ok_or(CredentialError::Unavailable)
}

fn os_result(status: i32) -> Result<()> {
    if status != 0 {
        return Err(CredentialError::Unavailable);
    }
    Ok(())
}

fn string_cf(value: &str) -> Result<OwnedCf> {
    OwnedCf::new(unsafe {
        CFStringCreateWithBytes(ptr::null(), value.as_ptr(), value.len() as isize, UTF8, 0)
    })
}

fn data_cf(value: &[u8]) -> Result<OwnedCf> {
    OwnedCf::new(unsafe { CFDataCreate(ptr::null(), value.as_ptr(), value.len() as isize) })
}

#[repr(C)]
struct KeychainSettings {
    version: u32,
    lock_on_sleep: u8,
    use_lock_interval: u8,
    lock_interval: u32,
}

#[repr(C)]
struct KeychainAttribute {
    tag: u32,
    length: u32,
    data: *mut c_void,
}

#[repr(C)]
struct KeychainAttributeList {
    count: u32,
    attributes: *mut KeychainAttribute,
}

// Keep the SDK surface explicit: there are no set-default/search-list imports,
// unscoped delete calls, or APIs that return a stored value from the default.
#[link(name = "Security", kind = "framework")]
unsafe extern "C" {
    fn SessionGetInfo(session: u32, session_id: *mut u32, attributes: *mut u32) -> i32;
    fn SecKeychainSetUserInteractionAllowed(state: u8) -> i32;
    fn SecKeychainGetTypeID() -> usize;
    fn SecKeychainCreate(
        path: *const c_char,
        password_length: u32,
        password: *const c_void,
        prompt: u8,
        access: CfRef,
        result: *mut CfRef,
    ) -> i32;
    fn SecKeychainOpen(path: *const c_char, result: *mut CfRef) -> i32;
    fn SecKeychainUnlock(
        keychain: CfRef,
        password_length: u32,
        password: *const c_void,
        use_password: u8,
    ) -> i32;
    fn SecKeychainLock(keychain: CfRef) -> i32;
    fn SecKeychainGetPath(keychain: CfRef, length: *mut u32, path: *mut c_char) -> i32;
    fn SecKeychainGetStatus(keychain: CfRef, status: *mut u32) -> i32;
    fn SecKeychainCopySettings(keychain: CfRef, settings: *mut KeychainSettings) -> i32;
    fn SecKeychainCopyDefault(result: *mut CfRef) -> i32;
    fn SecKeychainCopySearchList(result: *mut CfRef) -> i32;
    fn SecKeychainFindGenericPassword(
        keychain: CfRef,
        service_length: u32,
        service: *const c_char,
        account_length: u32,
        account: *const c_char,
        password_length: *mut u32,
        password: *mut *mut c_void,
        result: *mut CfRef,
    ) -> i32;
    fn SecKeychainItemGetTypeID() -> usize;
    fn SecKeychainItemCopyKeychain(item: CfRef, result: *mut CfRef) -> i32;
    fn SecKeychainItemCopyContent(
        item: CfRef,
        class: *mut u32,
        attributes: *mut KeychainAttributeList,
        length: *mut u32,
        data: *mut *mut c_void,
    ) -> i32;
    fn SecKeychainItemFreeContent(attributes: *mut KeychainAttributeList, data: *mut c_void)
        -> i32;
    fn SecKeychainItemDelete(item: CfRef) -> i32;
    fn SecItemAdd(attributes: CfRef, result: *mut CfRef) -> i32;
    static kSecClass: CfRef;
    static kSecClassGenericPassword: CfRef;
    static kSecAttrService: CfRef;
    static kSecAttrAccount: CfRef;
    static kSecAttrGeneric: CfRef;
    static kSecValueData: CfRef;
    static kSecUseKeychain: CfRef;
    static kSecReturnRef: CfRef;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFRelease(reference: CfRef);
    fn CFGetTypeID(reference: CfRef) -> usize;
    fn CFArrayGetTypeID() -> usize;
    fn CFArrayGetCount(reference: CfRef) -> isize;
    fn CFArrayGetValueAtIndex(reference: CfRef, index: isize) -> CfRef;
    fn CFStringCreateWithBytes(
        allocator: CfRef,
        bytes: *const u8,
        length: isize,
        encoding: u32,
        external: u8,
    ) -> CfRef;
    fn CFDataCreate(allocator: CfRef, bytes: *const u8, length: isize) -> CfRef;
    fn CFDictionaryCreate(
        allocator: CfRef,
        keys: *const CfRef,
        values: *const CfRef,
        count: isize,
        key_callbacks: CfRef,
        value_callbacks: CfRef,
    ) -> CfRef;
    static kCFBooleanTrue: CfRef;
    // Only the exported callback tables' addresses are passed to Core Foundation.
    static kCFTypeDictionaryKeyCallBacks: u8;
    static kCFTypeDictionaryValueCallBacks: u8;
}
