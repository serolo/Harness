pub mod benchmark;
pub mod credential_journal;
pub mod credentials;
pub mod ownership;
pub mod ownership_lease;
pub mod updater;

mod commands;
#[cfg(target_os = "macos")]
mod credential_keychain;
#[cfg(target_os = "macos")]
mod credential_rehearsal;
#[cfg(target_os = "macos")]
mod ownership_rehearsal;
mod supervisor;
#[cfg(target_os = "macos")]
mod update_rehearsal;

use commands::{promotion_run_proof, promotion_status, run_bounded_proof};
use supervisor::ManagedSidecar;
use tauri::{Manager, RunEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = || tauri::generate_context!();
    #[cfg(target_os = "macos")]
    if let Some(code) = credential_rehearsal::run_if_requested(context) {
        std::process::exit(code);
    }
    #[cfg(target_os = "macos")]
    if let Some(code) = ownership_rehearsal::run_if_requested(context) {
        std::process::exit(code);
    }
    tauri::Builder::default()
        .plugin(updater::tauri_updater_builder().build())
        .manage(ManagedSidecar::default())
        .manage(benchmark::RendererReady::default())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            if update_rehearsal::start(app.handle().clone()) {
                return Ok(());
            }
            if let Some(marker) = std::env::var_os("HARNESS_TAURI_PROMOTION_PROOF_MARKER") {
                let scenario = std::env::var("HARNESS_TAURI_PROMOTION_PROOF_SCENARIO")
                    .unwrap_or_else(|_| "all".to_owned());
                let root = std::env::var_os("HARNESS_TAURI_PROMOTION_PROOF_ROOT")
                    .map(std::path::PathBuf::from)
                    .ok_or("promotion proof root unavailable")?;
                let marker = std::path::PathBuf::from(marker);
                let root = std::fs::canonicalize(root)?;
                let temporary = std::fs::canonicalize(std::env::temp_dir())?;
                let marker_parent = marker
                    .parent()
                    .and_then(|parent| std::fs::canonicalize(parent).ok())
                    .ok_or("promotion marker unavailable")?;
                if root == temporary
                    || !root.starts_with(&temporary)
                    || !marker_parent.starts_with(&temporary)
                {
                    return Err("promotion proof path rejected".into());
                }
                let evidence = run_bounded_proof(
                    app.handle(),
                    &app.state::<ManagedSidecar>(),
                    &root,
                    &scenario,
                )
                .map_err(std::io::Error::other)?;
                let bytes = serde_json::to_vec(&evidence)?;
                use std::io::Write as _;
                use std::os::unix::fs::OpenOptionsExt as _;
                let mut file = std::fs::OpenOptions::new()
                    .create_new(true)
                    .write(true)
                    .mode(0o600)
                    .open(marker)?;
                file.write_all(&bytes)?;
                file.sync_all()?;
            }
            benchmark::start_control_if_bootstrapped(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            promotion_status,
            promotion_run_proof
        ])
        .build(context())
        .expect("failed to build disposable promotion-readiness proof")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
                app.state::<ManagedSidecar>().shutdown();
            }
        });
}
