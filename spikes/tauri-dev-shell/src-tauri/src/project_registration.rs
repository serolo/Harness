use std::{
    path::Path,
    time::{Duration, Instant},
};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::RngCore;
use tauri::WebviewWindow;

use crate::verified_repository::VerifiedRepository;

pub(crate) const ENABLE_ENV: &str = "HARNESS_TAURI_DEV_SHELL_PROJECT_REGISTRATION";
#[path = "registration_seal.rs"]
mod seal;

pub(crate) const ORDINARY_ENV: &str = "HARNESS_TAURI_DEV_SHELL_ORDINARY_REGISTRATION";
const SMOKE_ENV: &str = "HARNESS_TAURI_DEV_SHELL_PROJECT_REGISTRATION_SMOKE";
pub(crate) const FIXTURE_NAME: &str = "onboarding-repository";
pub(crate) const AUTHORIZED_SELECTOR: &str = "synthetic://dev-shell/project-registration";
pub(crate) const UNAVAILABLE: &str = "development shell project registration unavailable";
const GRANT_LIFETIME: Duration = Duration::from_secs(30);

struct Grant {
    selector: String,
    generation: u64,
    feed: Option<usize>,
    issued: Instant,
}

pub(crate) struct ProjectRegistration {
    repository: VerifiedRepository,
    picker_open: bool,
    pub(crate) digest: Option<String>,
    original: Option<seal::Pin>,
    grant: Option<Grant>,
    pub(crate) smoke_cancelled: bool,
    pub(crate) smoke_project: Option<String>,
    pub(crate) smoke_listed: bool,
    pub(crate) smoke_removed: bool,
    pub(crate) smoke_absent: bool,
}

impl ProjectRegistration {
    pub(crate) fn pin(fixture: &Path) -> Result<Self, String> {
        let path = fixture.to_str().ok_or(UNAVAILABLE)?;
        let mut registration = Self {
            repository: VerifiedRepository::pin(path.to_owned()).map_err(|_| UNAVAILABLE)?,
            picker_open: false,
            digest: None,
            original: None,
            grant: None,
            smoke_cancelled: false,
            smoke_project: None,
            smoke_listed: false,
            smoke_removed: false,
            smoke_absent: false,
        };
        registration.verify_fixture()?;
        Ok(registration)
    }

    pub(crate) fn begin_pick(&mut self) -> Result<String, String> {
        if self.picker_open {
            return Err(UNAVAILABLE.to_owned());
        }
        self.grant = None;
        self.verify_fixture()?;
        self.picker_open = true;
        Ok(self.repository.approved_path().to_owned())
    }

    pub(crate) fn finish_pick(
        &mut self,
        selection: Result<Option<String>, String>,
        feed: Option<usize>,
        generation: Option<u64>,
    ) -> Result<Option<String>, String> {
        self.picker_open = false;
        let generation = generation.ok_or(UNAVAILABLE)?;
        let Some(selection) = selection? else {
            self.smoke_cancelled = true;
            return Ok(None);
        };
        // Do not resolve or inspect another path named by the picker. Only the existing pin can
        // authorize the selected fixture.
        if selection != self.repository.approved_path() {
            return Err(UNAVAILABLE.to_owned());
        }
        self.verify_fixture()?;
        let mut random = [0; 24];
        rand::rngs::OsRng.fill_bytes(&mut random);
        let selector = URL_SAFE_NO_PAD.encode(random);
        self.grant = Some(Grant {
            selector: selector.clone(),
            generation,
            feed,
            issued: Instant::now(),
        });
        Ok(Some(selector))
    }

    pub(crate) fn consume(
        &mut self,
        selector: &str,
        generation: u64,
        feed: Option<usize>,
    ) -> Result<(), String> {
        let grant = self.grant.as_ref().ok_or(UNAVAILABLE)?;
        // A stale queued request must never burn a newer page's selection.
        if grant.feed != feed {
            return Err(UNAVAILABLE.to_owned());
        }
        if grant.generation != generation || grant.issued.elapsed() >= GRANT_LIFETIME {
            self.grant.take();
            return Err(UNAVAILABLE.to_owned());
        }
        if self.picker_open || grant.selector != selector {
            return Err(UNAVAILABLE.to_owned());
        }
        self.grant.take();
        self.verify_fixture()
    }

    pub(crate) fn retire(&mut self, feed: usize) {
        if self.grant.as_ref().is_some_and(|g| g.feed == Some(feed)) {
            self.grant = None;
        }
    }

    pub(crate) fn combined_intact(&self) -> bool {
        self.original
            .as_ref()
            .is_some_and(|pin| pin.intact(Path::new(self.repository.approved_path())))
    }

    pub(crate) fn verify_fixture(&mut self) -> Result<(), String> {
        if let Some(digest) = self.digest.as_ref() {
            let root = Path::new(self.repository.approved_path());
            if let Some(original) = &self.original {
                return original
                    .registration_intact(root, digest)
                    .then_some(())
                    .ok_or_else(|| UNAVAILABLE.to_owned());
            }
            // Ordinary launch verifies the launcher digest before publishing
            // this registration. A sidecar restart reuses that same pin.
            self.original = Some(seal::pin(root, digest).ok_or(UNAVAILABLE)?);
            return Ok(());
        }
        match self.repository.read_branch() {
            Ok(branch) if branch == "main" => Ok(()),
            _ => Err(UNAVAILABLE.to_owned()),
        }
    }
}

#[cfg(feature = "workflow-comparison")]
pub(crate) type Record = (usize, String, Option<String>);

fn registered_id(project: &serde_json::Value) -> Option<&str> {
    let id = project["id"].as_str()?;
    (crate::chat::uuid(id)
        && project.as_object()?.len() == 6
        && project["name"] == "Onboarding Repository"
        && project["defaultBranch"] == "main"
        && project["originUrl"] == ""
        && project["repoPath"] == AUTHORIZED_SELECTOR
        && project["createdAt"].is_u64())
    .then_some(id)
}

// Only the public DTO is valid on the wire. Unknown rows cannot silently
// masquerade as Development, even after a failed restart.
pub(crate) fn response_id<'a>(
    route: &str,
    value: &'a serde_json::Value,
    requested: Option<&'a str>,
) -> Option<Option<&'a str>> {
    match route {
        "project:add" => registered_id(value).map(Some),
        "project:list" => {
            let mut selected = None;
            let rows = value.as_array()?;
            let (development, rest) = rows.split_last()?;
            if development
                != &serde_json::json!({
                    "id":"dev-project", "name":"Tauri Development",
                    "repoPath":"synthetic://dev-shell/project/dev-project",
                    "originUrl":"https://invalid.example/dev-shell.git",
                    "createdAt":100, "defaultBranch":"main"
                })
            {
                return None;
            }
            for row in rest {
                // Only the private chat switch probe has a display-only project.
                #[cfg(feature = "workflow-comparison")]
                if row
                    == &serde_json::json!({
                        "id":"switch-project", "name":"Other sample",
                        "repoPath":"synthetic://dev-shell/project/dev-project",
                        "originUrl":"", "createdAt":101, "defaultBranch":"main"
                    })
                {
                    continue;
                }
                if selected.replace(registered_id(row)?).is_some() {
                    return None;
                }
            }
            Some(selected)
        }
        "project:remove" if value.is_null() => requested.map(Some),
        "settings:getProject" | "settings:setProject" | "settings:setProjectLayer" => {
            requested.map(Some)
        }
        _ => None,
    }
}

pub(crate) fn smoke_enabled() -> bool {
    std::env::var(ENABLE_ENV).as_deref() == Ok("1")
        && std::env::var(SMOKE_ENV).as_deref() == Ok("1")
        && std::env::var_os("HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT").is_some()
        && std::env::var_os("HARNESS_TAURI_DEV_SHELL_PID_LEDGER").is_some()
}

#[cfg(target_os = "macos")]
pub(crate) async fn pick_directory(
    window: &WebviewWindow,
    approved_path: &str,
) -> Result<Option<String>, String> {
    use block2::RcBlock;
    use objc2::{rc::Weak, MainThreadMarker};
    use objc2_app_kit::{
        NSModalResponse, NSModalResponseCancel, NSModalResponseOK, NSOpenPanel, NSWindow,
    };
    use objc2_foundation::{NSString, NSURL};

    let parent = Path::new(approved_path)
        .parent()
        .and_then(Path::to_str)
        .ok_or(UNAVAILABLE)?
        .to_owned();
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    let native_window = window.clone();
    window
        .run_on_main_thread(move || {
            let Some(main_thread) = MainThreadMarker::new() else {
                return;
            };
            let Ok(window_ptr) = native_window.ns_window() else {
                return;
            };
            // Tauri supplies the live AppKit window pointer on the main thread. The borrowed
            // NSWindow is used only to attach this sheet while the cloned window is held.
            let Some(window) = (unsafe { window_ptr.cast::<NSWindow>().as_ref() }) else {
                return;
            };
            let panel = NSOpenPanel::openPanel(main_thread);
            let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(&parent), true);
            panel.setDirectoryURL(Some(&url));
            panel.setCanChooseDirectories(true);
            panel.setCanChooseFiles(false);
            panel.setCanCreateDirectories(false);
            panel.setAllowsMultipleSelection(false);
            panel.setResolvesAliases(false);
            let weak_panel = Weak::from_retained(&panel);
            let completion = RcBlock::new(move |result: NSModalResponse| {
                let selected = if result == NSModalResponseOK {
                    weak_panel
                        .load()
                        .and_then(|panel| panel.URL())
                        .and_then(|url| url.path())
                        .map(|path| Some(path.to_string()))
                        .ok_or_else(|| UNAVAILABLE.to_owned())
                } else if result == NSModalResponseCancel {
                    Ok(None)
                } else {
                    Err(UNAVAILABLE.to_owned())
                };
                let _ = sender.try_send(selected);
            });
            panel.beginSheetModalForWindow_completionHandler(window, &completion);
        })
        .map_err(|_| UNAVAILABLE.to_owned())?;
    receiver
        .recv()
        .await
        .ok_or_else(|| UNAVAILABLE.to_owned())?
}

#[cfg(not(target_os = "macos"))]
pub(crate) async fn pick_directory(
    _window: &WebviewWindow,
    _approved_path: &str,
) -> Result<Option<String>, String> {
    Err(UNAVAILABLE.to_owned())
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use std::{fs, path::PathBuf};
    use tempfile::TempDir;

    fn fixture() -> (TempDir, PathBuf, ProjectRegistration) {
        let temp = tempfile::tempdir().expect("create fixture root");
        let checkout = temp
            .path()
            .canonicalize()
            .expect("canonical root")
            .join(FIXTURE_NAME);
        fs::create_dir_all(checkout.join(".git")).expect("create fixture checkout");
        fs::write(checkout.join(".git/HEAD"), "ref: refs/heads/main\n").expect("seed HEAD");
        let registration = ProjectRegistration::pin(&checkout).expect("pin fixture");
        (temp, checkout, registration)
    }

    #[test]
    fn cancellation_and_wrong_selection_leave_no_grant() {
        let (_temp, checkout, mut registration) = fixture();
        let approved = registration.begin_pick().expect("begin pick");
        assert_eq!(Path::new(&approved), checkout);
        assert!(registration.begin_pick().is_err());
        assert_eq!(registration.finish_pick(Ok(None), None, Some(1)), Ok(None));
        assert!(registration.grant.is_none());
        registration.begin_pick().expect("begin a new pick");
        assert!(registration
            .finish_pick(Ok(Some(format!("{approved}/."))), None, Some(1))
            .is_err());
        assert!(registration.grant.is_none());
    }

    #[test]
    fn selection_is_single_use_and_cannot_cross_a_generation() {
        let (_temp, _checkout, mut registration) = fixture();
        let approved = registration.begin_pick().expect("begin pick");
        let selection = registration
            .finish_pick(Ok(Some(approved.clone())), None, Some(1))
            .expect("complete pick")
            .expect("issue grant");
        assert!(registration.consume(&selection, 2, None).is_err());
        assert!(registration.consume(&selection, 1, None).is_err());

        registration.begin_pick().expect("begin new pick");
        let new_selection = registration
            .finish_pick(Ok(Some(approved)), None, Some(2))
            .expect("complete pick")
            .expect("issue new grant");
        assert_ne!(new_selection, selection);
        assert!(registration.consume(&selection, 2, None).is_err());
        assert!(registration.consume(&new_selection, 2, None).is_ok());
        assert!(registration.consume(&new_selection, 2, None).is_err());
    }

    #[test]
    fn a_selection_cannot_cross_documents_or_survive_retirement() {
        let (_temp, _root, mut registration) = fixture();
        let path = registration.begin_pick().unwrap();
        let selector = registration
            .finish_pick(Ok(Some(path)), Some(2), Some(1))
            .unwrap()
            .unwrap();
        assert!(registration.consume(&selector, 1, Some(1)).is_err());
        registration.retire(1);
        assert!(registration.grant.is_some());
        registration.retire(2);
        assert!(registration.consume(&selector, 1, Some(2)).is_err());
    }

    #[test]
    fn ordinary_grant_expires_and_rejects_edits_and_links() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let (_temp, checkout, mut registration) = fixture();
        fs::set_permissions(&checkout, fs::Permissions::from_mode(0o700)).unwrap();
        let readme = checkout.join("README.md");
        fs::write(&readme, "hello").unwrap();
        registration.digest = Some(seal::digest(&checkout).unwrap());
        let path = registration.begin_pick().unwrap();
        let selector = registration
            .finish_pick(Ok(Some(path)), Some(1), Some(1))
            .unwrap()
            .unwrap();
        registration.grant.as_mut().unwrap().issued -= GRANT_LIFETIME;
        assert!(registration.consume(&selector, 1, Some(1)).is_err());
        fs::write(&readme, "hallo").unwrap();
        assert!(registration.verify_fixture().is_err());
        fs::remove_file(&readme).unwrap();
        symlink(checkout.join(".git/HEAD"), readme).unwrap();
        assert!(seal::digest(&checkout).is_none());
    }

    #[test]
    fn replacement_after_pick_cannot_use_the_original_grant() {
        let (_temp, checkout, mut registration) = fixture();
        let approved = registration.begin_pick().expect("begin pick");
        let selection = registration
            .finish_pick(Ok(Some(approved)), None, Some(1))
            .expect("complete pick")
            .expect("issue grant");
        fs::rename(&checkout, checkout.with_extension("old")).expect("replace checkout");
        fs::create_dir_all(checkout.join(".git")).expect("make replacement checkout");
        fs::write(checkout.join(".git/HEAD"), "ref: refs/heads/main\n")
            .expect("seed replacement HEAD");
        assert!(registration.consume(&selection, 1, None).is_err());
        assert!(registration.verify_fixture().is_err());
    }
}
