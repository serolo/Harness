use tauri::WebviewWindow;
const UNAVAILABLE: &str = "Could not open the folder picker.";
pub(crate) async fn pick_directory(window: &WebviewWindow) -> Result<Option<String>, String> {
    use block2::RcBlock;
    use objc2::{rc::Weak, MainThreadMarker};
    use objc2_app_kit::{
        NSModalResponse, NSModalResponseCancel, NSModalResponseOK, NSOpenPanel, NSWindow,
    };

    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    let native_window = window.clone();
    window
        .run_on_main_thread(move || {
            let Some(main_thread) = MainThreadMarker::new() else {
                return;
            };
            let Ok(window_ptr) = native_window.ns_window() else {
                return;
            };
            // Tauri supplies the live AppKit window pointer on the main thread. The borrowed
            // NSWindow is used only to attach this sheet while the cloned window is held.
            let Some(window) = (unsafe { window_ptr.cast::<NSWindow>().as_ref() }) else {
                return;
            };
            let panel = NSOpenPanel::openPanel(main_thread);
            panel.setTitle(Some(&objc2_foundation::NSString::from_str(
                "Open Git repository",
            )));
            panel.setCanChooseDirectories(true);
            panel.setCanChooseFiles(false);
            panel.setCanCreateDirectories(false);
            panel.setAllowsMultipleSelection(false);
            panel.setResolvesAliases(false);
            let weak_panel = Weak::from_retained(&panel);
            let completion = RcBlock::new(move |result: NSModalResponse| {
                let selected = if result == NSModalResponseOK {
                    weak_panel
                        .load()
                        .and_then(|panel| panel.URL())
                        .and_then(|url| url.path())
                        .map(|path| Some(path.to_string()))
                        .ok_or_else(|| UNAVAILABLE.to_owned())
                } else if result == NSModalResponseCancel {
                    Ok(None)
                } else {
                    Err(UNAVAILABLE.to_owned())
                };
                let _ = sender.try_send(selected);
            });
            panel.beginSheetModalForWindow_completionHandler(window, &completion);
        })
        .map_err(|_| UNAVAILABLE.to_owned())?;
    receiver
        .recv()
        .await
        .ok_or_else(|| UNAVAILABLE.to_owned())?
}
