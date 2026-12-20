fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "sidecar_run_proof",
            "sidecar_start",
            "sidecar_status",
        ]),
    ))
    .expect("failed to build the Tauri sidecar spike command manifest");
}
