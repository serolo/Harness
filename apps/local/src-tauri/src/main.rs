mod library;
mod picker;
mod pty;
mod repo;
#[cfg(test)]
mod tests;

use library::Library;
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs::{DirBuilder, OpenOptions};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::sync::{Arc, Mutex};
use tauri::{Manager, WebviewWindow};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
enum Request {
    State {},
    StartAgent {
        id: String,
        workspace: String,
        provider: library::Provider,
        cols: u16,
        rows: u16,
    },
    ReadAgent {
        session: library::AgentSession,
    },
    WriteAgent {
        session: library::AgentSession,
        data: String,
    },
    ResizeAgent {
        session: library::AgentSession,
        cols: u16,
        rows: u16,
    },
    StopAgent {
        session: library::AgentSession,
    },
    QuitAgents {},
    BeginEdit {
        id: String,
        workspace: String,
        path: String,
        expected: String,
    },
    SaveEdit {
        token: String,
        contents: String,
    },
    EndEdit {
        token: String,
        quit: bool,
    },
    Pick {},
    Select {
        id: String,
    },
    Forget {
        id: String,
    },
    CreateWorktree {
        id: String,
        name: String,
        branch: String,
        base: String,
    },
    CreateWorkspace {
        id: String,
        name: String,
    },
    RenameWorkspace {
        id: String,
        workspace: String,
        name: String,
    },
    SelectWorkspace {
        id: String,
        workspace: String,
    },
    RemoveWorkspace {
        id: String,
        workspace: String,
    },
    CreateEntry {
        id: String,
        workspace: String,
        folder: String,
        name: String,
        directory: bool,
    },
    Navigate {
        id: String,
        workspace: String,
        folder: String,
        file: String,
    },
    Settings {
        settings: library::Settings,
    },
    Changes {
        id: String,
        workspace: String,
    },
    Diff {
        id: String,
        workspace: String,
        change: library::Change,
    },
    List {
        id: String,
        workspace: String,
        path: String,
    },
    Read {
        id: String,
        workspace: String,
        path: String,
    },
}

type Session = Arc<Mutex<Library>>;
const BUSY: &str = "A repository operation is in progress. Try again.";

#[tauri::command]
async fn dev_shell_invoke(
    window: WebviewWindow,
    request: Request,
    session: tauri::State<'_, Session>,
    panel: tauri::State<'_, std::sync::atomic::AtomicBool>,
) -> Result<Value, String> {
    use std::sync::atomic::Ordering;
    if window.label() != "main" {
        return Err("Unavailable".into());
    }
    let selection = if matches!(request, Request::Pick {}) {
        if panel.swap(true, Ordering::AcqRel) {
            return Err(BUSY.into());
        }
        let result = picker::pick_directory(&window).await;
        panel.store(false, Ordering::Release);
        result?
    } else {
        None
    };
    let session = Arc::clone(session.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let mut lib = session.lock().map_err(|_| BUSY)?;
        match request {
            Request::ReadAgent { session } => {
                let (bytes, exit) = lib.read_agent(&session)?;
                return Ok(json!({"bytes":bytes,"exit":exit}));
            }
            Request::WriteAgent { session, data } => {
                lib.write_agent(&session, &data)?;
                return Ok(Value::Null);
            }
            Request::ResizeAgent { session, cols, rows } => {
                lib.resize_agent(&session, cols, rows)?;
                return Ok(Value::Null);
            }
            Request::StopAgent { session } => {
                lib.stop_agent(&session)?;
                return Ok(Value::Null);
            }
            Request::SaveEdit { token, contents } => {
                lib.save_edit(&token, &contents)?;
                return Ok(Value::Null);
            }
            Request::EndEdit { token, quit } => {
                lib.end_edit(&token)?;
                drop(lib);
                if quit {
                    window.app_handle().exit(0);
                }
                return Ok(Value::Null);
            }
            // The explorer may refresh behind the editor after creating a file.
            Request::Changes { id, workspace } => return Ok(json!(lib.changes(&id, &workspace)?)),
            Request::Diff {
                id,
                workspace,
                change,
            } => return Ok(Value::String(lib.diff(&id, &workspace, &change)?)),
            Request::List {
                id,
                workspace,
                path,
            } => return Ok(json!(lib.checkout(&id, &workspace)?.list(&path)?)),
            Request::Read {
                id,
                workspace,
                path,
            } => return Ok(Value::String(lib.checkout(&id, &workspace)?.read(&path)?)),
            _ if lib.is_editing() => return Err("Finish editing first.".into()),
            Request::StartAgent {
                id,
                workspace,
                provider,
                cols,
                rows,
            } => {
                return lib
                    .start_agent(&id, &workspace, provider, cols, rows)
                    .map(|session|json!(session));
            }
            Request::QuitAgents {} => {
                lib.stop_all();
                drop(lib);
                window.app_handle().exit(0);
                return Ok(Value::Null);
            }
            Request::BeginEdit {
                id,
                workspace,
                path,
                expected,
            } => {
                return lib
                    .begin_edit(&id, &workspace, &path, &expected)
                    .map(Value::String)
            }
            Request::CreateEntry {
                id,
                workspace,
                folder,
                name,
                directory,
            } => {
                lib.create_entry(&id, &workspace, &folder, &name, directory)?;
                return Ok(Value::Null);
            }
            Request::Navigate {
                id,
                workspace,
                folder,
                file,
            } => {
                lib.navigate(&id, &workspace, &folder, &file)?;
                return Ok(Value::Null);
            }
            Request::SelectWorkspace { id, workspace } => lib.select_workspace(&id, &workspace)?,
            Request::State {} => {}
            _ if lib.has_agents() => {
                return Err(
                    "Stop running agents before changing repositories, workspace settings or preferences.".into(),
                )
            }
            Request::Pick {} => {
                if let Some(path) = selection {
                    lib.add(path.as_ref())?;
                }
            }
            Request::Select { id } => lib.select(&id)?,
            Request::Forget { id } => lib.forget(&id)?,
            Request::CreateWorktree {
                id,
                name,
                branch,
                base,
            } => lib.create_worktree(&id, &name, &branch, &base)?,
            Request::CreateWorkspace { id, name } => lib.create_workspace(&id, &name)?,
            Request::RenameWorkspace {
                id,
                workspace,
                name,
            } => lib.rename_workspace(&id, &workspace, &name)?,
            Request::RemoveWorkspace { id, workspace } => lib.remove_workspace(&id, &workspace)?,
            Request::Settings { settings } => lib.settings(settings)?,
        }
        Ok(lib.state())
    })
    .await
    .map_err(|_| "Repository operation failed.")?
}

fn main() {
    tauri::Builder::default()
        .menu(|app| {
            // The macOS predefined Quit action calls terminate: directly,
            // bypassing Tauri's cancelable close event. Route it through the window.
            use tauri::menu::{Menu, MenuItem, MenuItemKind};
            let menu = Menu::default(app)?;
            if let Some(MenuItemKind::Submenu(application)) = menu.items()?.first() {
                // Tauri 2.12's default macOS app menu ends in Quit.
                if let Some(last) = application.items()?.len().checked_sub(1) {
                    application.remove_at(last)?;
                }
                let quit = MenuItem::with_id(
                    app,
                    "local-quit",
                    "Quit Harness Local",
                    true,
                    Some("CmdOrCtrl+Q"),
                )?;
                application.append(&quit)?;
            }
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if event.id() == "local-quit" {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.close();
                }
            }
        })
        .on_page_load(|webview, payload| {
            // A replacement webview document no longer has the in-memory draft or token.
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                if let Some(session) = webview.try_state::<Session>() {
                    if let Ok(mut lib) = session.lock() {
                        lib.reset_editor();
                        lib.stop_all();
                    }
                }
            }
        })
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            DirBuilder::new().recursive(true).mode(0o700).create(&dir)?;
            if dir.symlink_metadata()?.is_symlink() {
                return Err("Invalid local data directory".into());
            }
            let lock = OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(false)
                .mode(0o600)
                .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
                .open(dir.join("library.lock"))?;
            rustix::fs::flock(&lock, rustix::fs::FlockOperation::NonBlockingLockExclusive)
                .map_err(|_| "Harness Local is already running.")?;
            app.manage(lock);
            let library = Library::load(dir.join("projects.json"))?;
            app.manage(Arc::new(Mutex::new(library)));
            app.manage(std::sync::atomic::AtomicBool::new(false));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![dev_shell_invoke])
        .build(tauri::generate_context!())
        .expect("Could not start Harness Local")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                if let Ok(mut lib) = app.state::<Session>().lock() {
                    lib.stop_all();
                }
                return;
            }
            if !matches!(
                event,
                tauri::RunEvent::WindowEvent {
                    event: tauri::WindowEvent::CloseRequested { .. },
                    ..
                } | tauri::RunEvent::ExitRequested { .. }
            ) {
                return;
            }
            // Resolve unsaved edits first. endEdit(quit=true) requests exit
            // again, which then asks about stopping any remaining agents.
            let session = app.state::<Session>();
            let prompt = match session.try_lock() {
                Ok(lib) if lib.is_editing() => {
                    "window.dispatchEvent(new Event('harness-close-editor'))"
                }
                Ok(lib) if lib.has_agents() => {
                    "window.dispatchEvent(new Event('harness-close-agents'))"
                }
                Ok(_) => return,
                Err(std::sync::TryLockError::Poisoned(_)) => return,
                Err(std::sync::TryLockError::WouldBlock) => "",
            };
            match event {
                tauri::RunEvent::WindowEvent {
                    event: tauri::WindowEvent::CloseRequested { api, .. },
                    ..
                } => api.prevent_close(),
                tauri::RunEvent::ExitRequested { api, .. } => api.prevent_exit(),
                _ => return,
            }
            if let Some(window) = app.get_webview_window("main") {
                if prompt.is_empty() {
                    // A poll or disk write held the session. Retry after it
                    // completes without waiting on the macOS event loop.
                    let session = Arc::clone(session.inner());
                    tauri::async_runtime::spawn_blocking(move || {
                        drop(session.lock());
                        let _ = window.close();
                    });
                } else {
                    let _ = window.eval(prompt);
                }
            }
        });
}

#[cfg(test)]
mod request_tests {
    use super::*;

    #[test]
    fn agent_launch_rejects_arbitrary_programs_arguments_and_working_directories() {
        let request = json!({"op":"startAgent","id":"r","workspace":"w","provider":"claude","cols":80,"rows":24});
        assert!(serde_json::from_value::<Request>(request.clone()).is_ok());
        for key in ["args", "cwd", "env", "command", "provider"] {
            let mut extra = request.clone();
            extra[key] = json!("/bin/sh");
            assert!(serde_json::from_value::<Request>(extra).is_err());
        }
    }

    #[test]
    fn review_accepts_only_workspace_bound_comparisons() {
        let mut request = json!({"op":"changes","id":"r","workspace":"w"});
        assert!(serde_json::from_value::<Request>(request.clone()).is_ok());
        request["op"] = json!("diff");
        request["change"] = json!({"side":"staged","path":"note","status":"M"});
        assert!(serde_json::from_value::<Request>(request.clone()).is_ok());
        request["change"]["args"] = json!(["--output=note"]);
        assert!(serde_json::from_value::<Request>(request).is_err());
    }

    #[test]
    fn reads_require_a_workspace_and_cannot_supply_a_checkout() {
        for op in ["list", "read"] {
            let mut request = json!({"op":op,"id":"repo","path":"note"});
            assert!(serde_json::from_value::<Request>(request.clone()).is_err());
            request["workspace"] = json!("one");
            assert!(serde_json::from_value::<Request>(request.clone()).is_ok());
            request["root"] = json!("/other");
            assert!(serde_json::from_value::<Request>(request).is_err());
        }
    }

    #[test]
    fn creation_cannot_supply_a_root_contents_or_overwrite_flag() {
        let request = json!({"op":"createEntry","id":"r","workspace":"w","folder":"src","name":"notes","directory":false});
        assert!(serde_json::from_value::<Request>(request.clone()).is_ok());
        for key in ["root", "contents", "overwrite"] {
            let mut extra = request.clone();
            extra[key] = json!(true);
            assert!(serde_json::from_value::<Request>(extra).is_err());
        }
        let mut bad = request;
        bad["directory"] = json!("false");
        assert!(serde_json::from_value::<Request>(bad).is_err());
    }

    #[test]
    fn saves_cannot_redirect_the_edit() {
        let mut request = json!({"op":"saveEdit","token":"t","contents":"new"});
        assert!(serde_json::from_value::<Request>(request.clone()).is_ok());
        request["path"] = json!("/another");
        assert!(serde_json::from_value::<Request>(request).is_err());
    }

    #[test]
    fn workspace_commands_cannot_grant_new_roots_or_change_unrelated_preferences() {
        let mut navigation = json!({"op":"navigate","id":"repo","workspace":"main","folder":"src","file":"src/lib.rs"});
        assert!(serde_json::from_value::<Request>(navigation.clone()).is_ok());
        navigation["root"] = json!("/other");
        assert!(serde_json::from_value::<Request>(navigation).is_err());
        let mut request =
            json!({"op":"settings","settings":{"theme":"system","fontSize":13,"wrap":true}});
        assert!(serde_json::from_value::<Request>(request.clone()).is_ok());
        request["settings"]["extra"] = json!(true);
        assert!(serde_json::from_value::<Request>(request).is_err());
    }
}
