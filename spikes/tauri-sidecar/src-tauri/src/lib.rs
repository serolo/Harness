mod commands;
pub mod process_group;
pub mod protocol;
pub mod supervisor;

use commands::{sidecar_run_proof, sidecar_start, sidecar_status};
use supervisor::ManagedSidecar;
use tauri::{Manager, RunEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(ManagedSidecar::new())
        .invoke_handler(tauri::generate_handler![
            sidecar_run_proof,
            sidecar_start,
            sidecar_status
        ])
        .build(tauri::generate_context!())
        .expect("failed to build the disposable Tauri sidecar spike")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
                app.state::<ManagedSidecar>().shutdown();
            }
        });
}
