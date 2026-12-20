fn main() {
    let icon = std::path::Path::new("icons/icon.png");
    if !icon.exists() {
        std::fs::create_dir_all(icon.parent().expect("icon parent"))
            .expect("create icon directory");
        std::fs::copy("../../../build/icon.png", icon).expect("stage development icon");
    }
    // Tauri validates resources during ordinary Rust tests. Debug-only shims keep fmt/clippy/test
    // usable before the verified Node/native stage; release builds always require staged assets.
    if std::env::var("PROFILE").as_deref() != Ok("release") {
        let target = std::env::var("TARGET").expect("Cargo TARGET is required");
        let binary =
            std::path::Path::new("binaries").join(format!("harness-dev-shell-node-{target}"));
        if !binary.exists() {
            std::fs::create_dir_all(binary.parent().expect("binary parent"))
                .expect("create debug binary directory");
            std::fs::write(&binary, b"#!/bin/sh\nexit 70\n").expect("write debug binary shim");
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o700))
                    .expect("chmod debug binary shim");
            }
        }
        let resource = std::path::Path::new("resources/dev-shell");
        std::fs::create_dir_all(resource).expect("create debug resource directory");
        let script = resource.join("main.js");
        if !script.exists() {
            std::fs::write(script, b"process.exit(70);\n").expect("write debug resource shim");
        }
    }
    tauri_build::build()
}
