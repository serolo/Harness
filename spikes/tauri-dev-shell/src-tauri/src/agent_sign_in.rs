use serde_json::{Map, Value};

pub(crate) const ENABLE_ENV: &str = "HARNESS_TAURI_DEV_SHELL_AGENT_SIGN_IN";
pub(crate) const DISCOVER: &str = "__harness:agentSignInEnabled";
pub(crate) const STATUS: &str = "harness:list";
pub(crate) const DISCONNECT: &str = "__harness:disconnectDisposableAgent";
pub(crate) const LOGIN: &str = "onboarding:login";

#[derive(Clone, Copy)]
pub(crate) enum Provider {
    Claude,
    Codex,
}

impl Provider {
    fn parse(value: &Value) -> Option<Self> {
        match value.as_str()? {
            "claude" => Some(Self::Claude),
            "codex" => Some(Self::Codex),
            _ => None,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        }
    }
}

pub(crate) fn mode_requested() -> Result<bool, &'static str> {
    match std::env::var_os(ENABLE_ENV) {
        None if reserved_account() => Err("the disposable login requires agent sign-in mode"),
        None => Ok(false),
        Some(flag) if flag == "1" => {
            let mode = std::env::var_os(crate::supervisor::PROFILE_MODE_ENV);
            if mode.as_deref().is_some_and(|mode| mode != "synthetic")
                || [
                    "HARNESS_TAURI_DEV_SHELL_PROJECT_REGISTRATION",
                    "HARNESS_TAURI_DEV_SHELL_GITHUB_FIXTURE_B64",
                    "HARNESS_TAURI_INSPECT_REPOSITORY",
                    "HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT",
                    "HARNESS_TAURI_DEV_SHELL_PID_LEDGER",
                ]
                .iter()
                .any(|key| std::env::var_os(key).is_some())
                || !preflight_ready()
            {
                return Err("disposable agent sign-in session unavailable");
            }
            Ok(true)
        }
        _ => Err("disposable agent sign-in session unavailable"),
    }
}

pub(crate) fn preflight_ready() -> bool {
    eligible_account() && keychain_available() && no_forced_codex_preferences()
}

#[cfg(target_os = "macos")]
fn no_forced_codex_preferences() -> bool {
    use std::ffi::{c_char, c_void, CStr};
    type Reference = *const c_void;

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithCString(
            allocator: Reference,
            text: *const c_char,
            encoding: u32,
        ) -> Reference;
        fn CFPreferencesAppValueIsForced(key: Reference, application: Reference) -> u8;
        fn CFRelease(reference: Reference);
    }

    let string = |text: &CStr| unsafe {
        CFStringCreateWithCString(std::ptr::null(), text.as_ptr(), 0x0800_0100)
    };
    let domain = string(c"com.openai.codex");
    if domain.is_null() {
        return false;
    }
    let permitted = [c"config_toml_base64", c"requirements_toml_base64"]
        .iter()
        .all(|name| {
            let key = string(name);
            if key.is_null() {
                return false;
            }
            // Query policy presence only. Preference values can contain private configuration.
            let forced = unsafe { CFPreferencesAppValueIsForced(key, domain) } != 0;
            unsafe { CFRelease(key) };
            !forced
        });
    unsafe { CFRelease(domain) };
    permitted
}

#[cfg(not(target_os = "macos"))]
fn no_forced_codex_preferences() -> bool {
    false
}

#[cfg(target_os = "macos")]
const DISPOSABLE_LOGIN: &std::ffi::CStr = c"harness-credential-proof";

#[cfg(target_os = "macos")]
fn account_record() -> Option<(u32, u32, bool)> {
    use std::{ffi::CStr, mem::MaybeUninit};
    let mut password = MaybeUninit::<libc::passwd>::uninit();
    let mut buffer = [0i8; 4096];
    let mut result = std::ptr::null_mut();
    if unsafe {
        libc::getpwnam_r(
            DISPOSABLE_LOGIN.as_ptr(),
            password.as_mut_ptr(),
            buffer.as_mut_ptr(),
            buffer.len(),
            &mut result,
        )
    } != 0
        || result.is_null()
    {
        return None;
    }
    let user = unsafe { password.assume_init() };
    let home_matches = !user.pw_dir.is_null()
        && unsafe { CStr::from_ptr(user.pw_dir) } == c"/Users/harness-credential-proof";
    Some((user.pw_uid, user.pw_gid, home_matches))
}

#[cfg(target_os = "macos")]
fn reserved_account() -> bool {
    account_record().is_some_and(|(uid, _, _)| unsafe { libc::getuid() } == uid)
}

#[cfg(not(target_os = "macos"))]
fn reserved_account() -> bool {
    false
}

#[cfg(target_os = "macos")]
pub(crate) fn eligible_account() -> bool {
    use std::{
        fs::{self, OpenOptions},
        io::Read,
        os::unix::fs::{MetadataExt, OpenOptionsExt},
        path::Path,
    };

    #[link(name = "Security", kind = "framework")]
    extern "C" {
        fn SessionGetInfo(session: u32, actual: *mut u32, attributes: *mut u32) -> i32;
    }
    let uid = unsafe { libc::getuid() };
    if uid < 501
        || unsafe { libc::geteuid() } != uid
        || !fs::metadata("/dev/console").is_ok_and(|metadata| metadata.uid() == uid)
    {
        return false;
    }
    let Some((_, primary_group, _)) = account_record().filter(|user| user.0 == uid && user.2)
    else {
        return false;
    };
    let privileged = |group: u32| matches!(group, 0 | 80);
    let mut configured = [0; 128];
    let mut configured_count = configured.len() as i32;
    let configured_status = unsafe {
        libc::getgrouplist(
            DISPOSABLE_LOGIN.as_ptr(),
            primary_group as i32,
            configured.as_mut_ptr(),
            &mut configured_count,
        )
    };
    let mut active = [0; 128];
    let active_count = unsafe { libc::getgroups(active.len() as i32, active.as_mut_ptr()) };
    if configured_status < 0
        || !(1..=128).contains(&configured_count)
        || !(0..=128).contains(&active_count)
        || privileged(primary_group)
        || privileged(unsafe { libc::getegid() })
        || configured[..configured_count as usize]
            .iter()
            .any(|&group| privileged(group as u32))
        || active[..active_count as usize]
            .iter()
            .copied()
            .any(privileged)
    {
        return false;
    }
    let mut session = 0;
    let mut attributes = 0;
    if unsafe { SessionGetInfo(u32::MAX, &mut session, &mut attributes) } != 0
        || session == 0
        || attributes & 0x10 == 0
        || attributes & (0x1 | 0x1000) != 0
    {
        return false;
    }
    let directory = Path::new("/private/var/db");
    if !fs::symlink_metadata(directory).is_ok_and(|metadata| {
        metadata.is_dir() && metadata.uid() == 0 && metadata.mode() & 0o022 == 0
    }) || fs::canonicalize(directory).ok().as_deref() != Some(directory)
    {
        return false;
    }
    let path = directory.join("harness-tauri-credential-proof");
    let Ok(file) = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK)
        .open(path)
    else {
        return false;
    };
    let expected = format!("harness-credential-proof-v1:{uid}\n");
    if !file.metadata().is_ok_and(|metadata| {
        metadata.is_file()
            && metadata.uid() == 0
            && metadata.mode() & 0o022 == 0
            && metadata.nlink() == 1
            && metadata.len() == expected.len() as u64
    }) {
        return false;
    }
    let mut contents = Vec::new();
    file.take(64).read_to_end(&mut contents).is_ok() && contents == expected.as_bytes()
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn eligible_account() -> bool {
    false
}

#[cfg(target_os = "macos")]
pub(crate) fn keychain_available() -> bool {
    use std::{
        ffi::{c_char, c_void, OsStr},
        fs,
        os::unix::{ffi::OsStrExt, fs::MetadataExt},
        path::Path,
        ptr,
    };

    type Reference = *const c_void;
    #[link(name = "Security", kind = "framework")]
    extern "C" {
        fn SecKeychainCopyDefault(result: *mut Reference) -> i32;
        fn SecKeychainGetPath(keychain: Reference, length: *mut u32, path: *mut c_char) -> i32;
        fn SecKeychainGetStatus(keychain: Reference, status: *mut u32) -> i32;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(reference: Reference);
    }
    let mut keychain = ptr::null();
    if unsafe { SecKeychainCopyDefault(&mut keychain) } != 0 || keychain.is_null() {
        return false;
    }
    let mut status = 0;
    let mut bytes = [0_u8; 4096];
    let mut length = bytes.len() as u32;
    let found = unsafe { SecKeychainGetPath(keychain, &mut length, bytes.as_mut_ptr().cast()) }
        == 0
        && (1..bytes.len()).contains(&(length as usize))
        && unsafe { SecKeychainGetStatus(keychain, &mut status) } == 0;
    unsafe { CFRelease(keychain) };
    // Security.framework's unlock, read, and write permission bits.
    const ACCESSIBLE: u32 = 1 | 2 | 4;
    if !found || status & ACCESSIBLE != ACCESSIBLE {
        return false;
    }
    let bytes = &bytes[..length as usize];
    let path = Path::new(OsStr::from_bytes(bytes.strip_suffix(&[0]).unwrap_or(bytes)));
    let directory = Path::new("/Users/harness-credential-proof/Library/Keychains");
    path.parent() == Some(directory)
        && matches!(
            path.file_name().and_then(OsStr::to_str),
            Some("login.keychain" | "login.keychain-db")
        )
        && fs::canonicalize(path).ok().as_deref() == Some(path)
        && fs::symlink_metadata(path).is_ok_and(|item| {
            item.is_file()
                && item.uid() == unsafe { libc::geteuid() }
                && item.nlink() == 1
                && item.mode() & 0o077 == 0
        })
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn keychain_available() -> bool {
    false
}

#[cfg(target_os = "macos")]
pub(crate) fn valid_launcher(root: &std::path::Path) -> bool {
    use serde::Deserialize;
    use std::{
        ffi::{CStr, OsStr},
        fs::{self, OpenOptions},
        io::Read,
        mem::MaybeUninit,
        os::unix::{
            ffi::OsStrExt,
            fs::{MetadataExt, OpenOptionsExt},
        },
        path::Path,
    };

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct Recovery {
        version: u8,
        directory: String,
        root_identity: String,
        profile_identity: String,
        authentication_identity: String,
    }

    const LOCK_FD: i32 = 3;
    let Some(parent) = root.parent() else {
        return false;
    };
    let mut temporary = [0i8; 4096];
    let length = unsafe {
        libc::confstr(
            libc::_CS_DARWIN_USER_TEMP_DIR,
            temporary.as_mut_ptr(),
            temporary.len(),
        )
    };
    if length <= 1 || length > temporary.len() {
        return false;
    }
    let temporary = Path::new(OsStr::from_bytes(
        unsafe { CStr::from_ptr(temporary.as_ptr()) }.to_bytes(),
    ));
    if fs::canonicalize(temporary).ok().as_deref() != Some(parent) {
        return false;
    }
    let lock = parent.join(".harness-tauri-agent-sign-in.lock");
    let uid = unsafe { libc::geteuid() };
    let identity = |path: &Path| {
        let item = fs::symlink_metadata(path).ok()?;
        (item.is_dir()
            && item.uid() == uid
            && item.mode() & 0o077 == 0
            && fs::canonicalize(path).ok().as_deref() == Some(path))
        .then(|| format!("{}:{}", item.dev(), item.ino()))
    };
    let recovery = parent.join(".harness-tauri-agent-sign-in.json");
    let Ok(file) = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK)
        .open(recovery)
    else {
        return false;
    };
    if !file.metadata().is_ok_and(|item| {
        item.is_file()
            && item.uid() == uid
            && item.nlink() == 1
            && item.mode() & 0o077 == 0
            && item.len() <= 512
    }) {
        return false;
    }
    let mut contents = Vec::new();
    if file.take(513).read_to_end(&mut contents).is_err() || contents.len() > 512 {
        return false;
    }
    let Ok(record) = serde_json::from_slice::<Recovery>(&contents) else {
        return false;
    };
    let profile = root.join("runtime-profile");
    if record.version != 1
        || root.file_name() != Some(OsStr::new(&record.directory))
        || !record
            .directory
            .strip_prefix("harness-tauri-dev-shell-")
            .is_some_and(|suffix| {
                suffix.len() == 6 && suffix.bytes().all(|byte| byte.is_ascii_alphanumeric())
            })
        || identity(root).as_deref() != Some(&record.root_identity)
        || identity(&profile).as_deref() != Some(&record.profile_identity)
        || identity(&profile.join("agent-auth")).as_deref() != Some(&record.authentication_identity)
    {
        return false;
    }
    let Ok(path) = fs::symlink_metadata(lock) else {
        return false;
    };
    if !path.is_file() || path.uid() != uid || path.nlink() != 1 || path.mode() & 0o077 != 0 {
        return false;
    }
    let mut opened = MaybeUninit::<libc::stat>::uninit();
    if unsafe { libc::fstat(LOCK_FD, opened.as_mut_ptr()) } != 0 {
        return false;
    }
    let opened = unsafe { opened.assume_init() };
    // Keep the inherited lease alive until app exit, without passing it to the sidecar.
    opened.st_ino == path.ino()
        && opened.st_dev as u64 == path.dev()
        && unsafe { libc::flock(LOCK_FD, libc::LOCK_EX | libc::LOCK_NB) } == 0
        && unsafe { libc::fcntl(LOCK_FD, libc::F_SETFD, libc::FD_CLOEXEC) } == 0
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn valid_launcher(_root: &std::path::Path) -> bool {
    false
}

fn exact<'a>(payload: &'a Value, keys: &[&str]) -> Option<&'a Map<String, Value>> {
    let map = payload.as_object()?;
    (map.len() == keys.len() && keys.iter().all(|key| map.contains_key(*key))).then_some(map)
}

pub(crate) fn login_provider(payload: &Value) -> Option<Provider> {
    let fields = exact(payload, &["provider", "method"])?;
    (fields["method"] == "cli").then(|| Provider::parse(&fields["provider"]))?
}

pub(crate) fn valid_stream_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    bytes.len() == 36
        && bytes[14] == b'4'
        && matches!(bytes[19], b'8' | b'9' | b'a' | b'b')
        && bytes.iter().enumerate().all(|(index, &byte)| match index {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte),
        })
}

pub(crate) fn permits_command(route: &str, payload: &Value) -> bool {
    match route {
        STATUS => payload.is_null(),
        DISCONNECT => exact(payload, &["provider"])
            .is_some_and(|fields| Provider::parse(&fields["provider"]).is_some()),
        _ => false,
    }
}

pub(crate) fn permitted_regular_command(route: &str) -> bool {
    matches!(
        route,
        "app:ping" | "project:list" | "workspace:list" | "workspace:get"
    ) || crate::settings_boundary::ROUTES.contains(&route)
}

fn version(value: &Value) -> bool {
    value.as_str().is_some_and(|value| {
        value.len() <= 24
            && value.split('.').count() == 3
            && value
                .split('.')
                .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
    })
}

pub(crate) fn valid_status(payload: &Value) -> bool {
    let Some(entries) = payload.as_array().filter(|entries| entries.len() == 2) else {
        return false;
    };
    entries[0]["id"] != entries[1]["id"]
        && entries.iter().all(|entry| {
            exact(entry, &["id", "capabilities", "detect"]).is_some_and(|fields| {
                matches!(fields["id"].as_str(), Some("claude_code" | "codex"))
                    && exact(
                        &fields["capabilities"],
                        &[
                            "supportsResume",
                            "supportsMcp",
                            "supportsPlanMode",
                            "rawTerminalFallback",
                        ],
                    )
                    .is_some_and(|flags| flags.values().all(|flag| *flag == false))
                    && fields["detect"].as_object().is_some_and(|detect| {
                        detect.get("installed").is_some_and(Value::is_boolean)
                            && detect.get("authenticated").is_some_and(Value::is_boolean)
                            && (detect["installed"] == true || detect["authenticated"] == false)
                            && detect.iter().all(|(key, value)| match key.as_str() {
                                "installed" | "authenticated" => true,
                                "authMethod" => *value == "cli" && detect["authenticated"] == true,
                                "version" => version(value) && detect["installed"] == true,
                                _ => false,
                            })
                    })
            })
        })
}

pub(crate) fn valid_finished(provider: Provider, payload: &Value) -> bool {
    exact(payload, &["kind", "provider", "authenticated"]).is_some_and(|fields| {
        fields["kind"] == "finished"
            && fields["provider"] == provider.name()
            && fields["authenticated"].is_boolean()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn auth_contract_rejects_terminal_io_foreign_providers_and_extra_fields() {
        assert!(login_provider(&json!({"provider":"claude","method":"cli"})).is_some());
        for request in [
            json!({"provider":"claude","method":"cli","cols":80}),
            json!({"provider":"codex","method":"api_key"}),
            json!({"provider":"github","method":"cli"}),
            json!({"provider":"codex","method":"cli","url":"https://example.invalid"}),
        ] {
            assert!(login_provider(&request).is_none());
        }
        for route in [
            "pty:open",
            "pty:write",
            "workspace:create",
            "workspace:restore",
            "project:add",
            "notifications:previewSound",
        ] {
            assert!(!permitted_regular_command(route));
        }
        assert!(permits_command(DISCONNECT, &json!({"provider":"codex"})));
        assert!(!permits_command(
            DISCONNECT,
            &json!({"provider":"codex","path":"secret"})
        ));
        assert!(!valid_finished(
            Provider::Claude,
            &json!({"kind":"data","data":"secret"})
        ));
        assert!(!valid_finished(
            Provider::Claude,
            &json!({"kind":"finished","provider":"codex","authenticated":true})
        ));
        assert!(valid_finished(
            Provider::Codex,
            &json!({"kind":"finished","provider":"codex","authenticated":true})
        ));
    }

    #[test]
    fn status_responds_with_no_identity_or_execution_permissions() {
        let entry = |id| json!({"id":id,"capabilities":{"supportsResume":false,"supportsMcp":false,"supportsPlanMode":false,"rawTerminalFallback":false},"detect":{"installed":true,"authenticated":true,"authMethod":"cli","version":"2.1.318"}});
        let mut response = json!([entry("claude_code"), entry("codex")]);
        assert!(valid_status(&response));
        response[0]["detect"]["accountLabel"] = json!("private@example.invalid");
        assert!(!valid_status(&response));
        response[0] = entry("codex");
        assert!(!valid_status(&response));
        response[0] = entry("claude_code");
        response[0]["capabilities"]["rawTerminalFallback"] = json!(true);
        assert!(!valid_status(&response));
    }
}
