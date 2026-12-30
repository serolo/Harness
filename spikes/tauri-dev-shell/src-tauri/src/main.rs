fn main() {
    let mut arguments = std::env::args_os().skip(1);
    if arguments.next().as_deref() == Some(std::ffi::OsStr::new("--agent-sign-in-preflight"))
        && arguments.next().is_none()
    {
        std::process::exit(if harness_tauri_dev_shell::agent_sign_in_preflight() {
            0
        } else {
            1
        });
    }
    harness_tauri_dev_shell::run();
}
