fn main() {
    std::fs::create_dir_all("icons").expect("create icon directory");
    std::fs::copy("../../../build/icon.png", "icons/icon.png").expect("copy app icon");
    println!("cargo:rerun-if-changed=../../../build/icon.png");
    tauri_build::build()
}
