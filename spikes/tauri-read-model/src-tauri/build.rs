fn main() {
    // Tauri validates externalBin during ordinary Rust tests. A content-free debug-only shim keeps
    // clean-checkout fmt/clippy/test usable; release builds still require the verified staged Node
    // 22 binary because this branch is never taken for PROFILE=release.
    if std::env::var("PROFILE").as_deref() != Ok("release") {
        let target = std::env::var("TARGET").expect("Cargo TARGET is required");
        let path =
            std::path::Path::new("binaries").join(format!("harness-read-model-node-{target}"));
        if !path.exists() {
            std::fs::create_dir_all(path.parent().expect("binary parent"))
                .expect("create debug binary directory");
            std::fs::write(&path, b"#!/bin/sh\nexit 70\n").expect("write debug binary shim");
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700))
                    .expect("chmod debug binary shim");
            }
        }
        let resource = std::path::Path::new("resources/read-model");
        std::fs::create_dir_all(resource).expect("create debug resource directory");
        let script = resource.join("main.js");
        if !script.exists() {
            std::fs::write(script, b"process.exit(70);\n").expect("write debug resource shim");
        }
    }
    tauri_build::build()
}
