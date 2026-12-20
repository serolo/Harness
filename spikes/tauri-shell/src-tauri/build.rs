fn main() {
    const COMMANDS: &[&str] = &[
        "spike_broker_invoke",
        "spike_event_subscribe",
        "spike_event_unsubscribe",
        "spike_stream_start",
        "spike_stream_cancel",
    ];

    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to build the Tauri spike command manifest");
}
