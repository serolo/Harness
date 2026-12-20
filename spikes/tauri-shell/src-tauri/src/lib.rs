pub mod broker;

use broker::{
    spike_broker_invoke, spike_event_subscribe, spike_event_unsubscribe, spike_stream_cancel,
    spike_stream_start, BrokerState,
};
use tauri::{Manager, RunEvent, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(BrokerState::new())
        .invoke_handler(tauri::generate_handler![
            spike_broker_invoke,
            spike_event_subscribe,
            spike_event_unsubscribe,
            spike_stream_start,
            spike_stream_cancel
        ])
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Destroyed) {
                window.state::<BrokerState>().cancel_owner(window.label());
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to build the disposable Tauri transport spike")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
                app.state::<BrokerState>().cancel_all();
            }
        });
}
