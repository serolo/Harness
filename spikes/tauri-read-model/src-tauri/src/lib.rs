mod broker;
pub mod protocol;
mod supervisor;

use broker::{read_model_call, read_model_run_proof, read_model_status};
use supervisor::ManagedReadModel;
use tauri::{Manager, RunEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ManagedReadModel::default())
        .invoke_handler(tauri::generate_handler![
            read_model_call,
            read_model_run_proof,
            read_model_status
        ])
        .build(tauri::generate_context!())
        .expect("failed to build the disposable read-model spike")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
                app.state::<ManagedReadModel>().shutdown();
            }
        });
}
