use std::{
    ffi::{CStr, OsStr},
    fs,
    io::{self, Read, Write},
    os::unix::{ffi::OsStrExt, fs::MetadataExt},
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};

use serde::Deserialize;
use serde_json::json;
use tauri::{AppHandle, Manager, Url};
use tauri_plugin_updater::UpdaterExt;

use crate::benchmark::RendererReady;

const FLAG: &str = "--harness-tauri-update-rehearsal";
const ROOT_PREFIX: &str = "harness-tauri-real-update-";
const EXECUTABLE: &str =
    "Harness Tauri Promotion Proof.app/Contents/MacOS/harness-tauri-promotion-spike";
const MAX_BOOTSTRAP: u64 = 256;
const V1: &str = "0.1.0";
const V2: &str = "0.2.0";

#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "kebab-case", deny_unknown_fields)]
enum Request {
    Boot,
    Update { port: u16 },
}

pub(crate) fn start(app: AppHandle) -> bool {
    if !std::env::args_os().any(|argument| argument == FLAG) {
        return false;
    }
    thread::spawn(move || {
        let version = app.package_info().version.to_string();
        let outcome = run(&app, &version);
        let mut output = io::stdout().lock();
        let write = writeln!(
            output,
            "{}",
            json!({"schemaVersion": 1, "version": version, "outcome": outcome})
        );
        let _ = output.flush();
        app.exit(if write.is_ok() && outcome != "fixture-rejected" {
            0
        } else {
            2
        });
    });
    true
}

fn native_temp_root() -> io::Result<PathBuf> {
    let mut name = [0_u8; 4096];
    // This Darwin path is independent of TMPDIR, which confines the plugin's extraction.
    let length = unsafe {
        libc::confstr(
            libc::_CS_DARWIN_USER_TEMP_DIR,
            name.as_mut_ptr().cast(),
            name.len(),
        )
    };
    if length == 0 || length > name.len() {
        return Err(io::Error::other("native temporary directory unavailable"));
    }
    let value = CStr::from_bytes_with_nul(&name[..length]).map_err(io::Error::other)?;
    fs::canonicalize(Path::new(OsStr::from_bytes(value.to_bytes())))
}

fn private_directory(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| {
        metadata.is_dir()
            && metadata.uid() == unsafe { libc::geteuid() }
            && metadata.mode() & 0o077 == 0
    })
}

fn valid_fixture(executable: &Path, native_temp: &Path, plugin_temp: &Path) -> bool {
    let Some(root) = executable.ancestors().nth(4) else {
        return false;
    };
    let Some(suffix) = root
        .file_name()
        .and_then(OsStr::to_str)
        .and_then(|name| name.strip_prefix(ROOT_PREFIX))
    else {
        return false;
    };
    root.parent() == Some(native_temp)
        && suffix.len() == 6
        && suffix.bytes().all(|value| value.is_ascii_alphanumeric())
        && private_directory(root)
        && executable == root.join(EXECUTABLE)
        && fs::canonicalize(executable).is_ok_and(|canonical| canonical == executable)
        && plugin_temp == root.join("plugin-tmp")
        && private_directory(plugin_temp)
        && fs::canonicalize(plugin_temp).is_ok_and(|canonical| canonical == plugin_temp)
}

fn validate_running_fixture(app: &AppHandle) -> bool {
    if app.config().identifier != "com.serolo.harness.tauri-promotion-proof" {
        return false;
    }
    let (Ok(executable), Ok(root)) = (std::env::current_exe(), native_temp_root()) else {
        return false;
    };
    valid_fixture(&executable, &root, &std::env::temp_dir())
}

fn run(app: &AppHandle, version: &str) -> &'static str {
    let mut bytes = Vec::new();
    if !matches!(version, V1 | V2)
        || !validate_running_fixture(app)
        || io::stdin()
            .lock()
            .take(MAX_BOOTSTRAP + 1)
            .read_to_end(&mut bytes)
            .is_err()
        || bytes.len() as u64 > MAX_BOOTSTRAP
    {
        return "fixture-rejected";
    }
    let Ok(request) = serde_json::from_slice::<Request>(&bytes) else {
        return "fixture-rejected";
    };
    let deadline = Instant::now() + Duration::from_secs(15);
    while !app.state::<RendererReady>().is_ready() {
        if Instant::now() >= deadline {
            return "renderer-unavailable";
        }
        thread::sleep(Duration::from_millis(20));
    }
    match request {
        Request::Boot => "booted",
        Request::Update { port } if port != 0 => tauri::async_runtime::block_on(update(app, port)),
        Request::Update { .. } => "fixture-rejected",
    }
}

async fn update(app: &AppHandle, port: u16) -> &'static str {
    let (Ok(feed), Ok(asset)) = (
        Url::parse(&format!("http://127.0.0.1:{port}/manifest.json")),
        Url::parse(&format!("http://127.0.0.1:{port}/update.app.tar.gz")),
    ) else {
        return "fixture-rejected";
    };
    let Ok(updater) = app
        .updater_builder()
        .no_proxy()
        .configure_client(|client| client.redirect(reqwest::redirect::Policy::none()))
        .timeout(Duration::from_secs(12))
        .endpoints(vec![feed])
        .and_then(|builder| builder.build())
    else {
        return "check-rejected";
    };
    let update = match updater.check().await {
        Ok(Some(update)) => update,
        Ok(None) => return "no-update",
        Err(_) => return "check-rejected",
    };
    if update.version != V2 || update.download_url != asset || !valid_manifest(&update.raw_json) {
        return "metadata-rejected";
    }
    let Ok(bytes) = update.download(|_, _| {}, || {}).await else {
        return "download-rejected";
    };
    // Never install after a change in the approved destination.
    if !validate_running_fixture(app) {
        return "fixture-rejected";
    }
    if update.install(bytes).is_err() {
        return "install-rejected";
    }
    "installed"
}

fn valid_manifest(value: &serde_json::Value) -> bool {
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        _ => return false,
    };
    value.as_object().is_some_and(|fields| {
        fields.len() == 5
            && ["version", "url", "signature", "architecture", "channel"]
                .iter()
                .all(|key| fields.contains_key(*key))
            && value["architecture"] == arch
            && value["channel"] == "promotion-proof"
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    #[test]
    fn accepts_only_the_fixed_owner_private_bundle_and_scratch_root() {
        let test = tempfile::tempdir().unwrap();
        let temp = fs::canonicalize(test.path()).unwrap();
        let root = temp.join("harness-tauri-real-update-ABC123");
        fs::create_dir(&root).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
        let executable = root.join(EXECUTABLE);
        fs::create_dir_all(executable.parent().unwrap()).unwrap();
        fs::write(&executable, b"fixture").unwrap();
        let plugin_temp = root.join("plugin-tmp");
        fs::create_dir(&plugin_temp).unwrap();
        fs::set_permissions(&plugin_temp, fs::Permissions::from_mode(0o700)).unwrap();

        assert!(valid_fixture(&executable, &temp, &plugin_temp));
        assert!(!valid_fixture(&executable, &root, &plugin_temp));
        assert!(!valid_fixture(&executable, &temp, &root));
        fs::remove_dir(&plugin_temp).unwrap();
        symlink(&temp, &plugin_temp).unwrap();
        assert!(!valid_fixture(&executable, &temp, &plugin_temp));
    }

    #[test]
    fn closes_bootstrap_and_update_metadata_shapes() {
        assert!(serde_json::from_str::<Request>(r#"{"operation":"boot"}"#).is_ok());
        assert!(serde_json::from_str::<Request>(
            r#"{"operation":"update","port":1234,"url":"http://example.net"}"#
        )
        .is_err());
        assert!(serde_json::from_str::<Request>(r#"{"operation":"update","port":65536}"#).is_err());
        let arch = if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "x64"
        };
        let valid = json!({"version":V2,"url":"local","signature":"sig","architecture":arch,"channel":"promotion-proof"});
        assert!(valid_manifest(&valid));
        for (field, value) in [
            ("architecture", "other"),
            ("channel", "stable"),
            ("extra", "bad"),
        ] {
            let mut modified = valid.clone();
            modified[field] = json!(value);
            assert!(!valid_manifest(&modified));
        }
    }
}
