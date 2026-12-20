use serde_json::Value;
use tauri::{Manager, WebviewWindow};

use crate::supervisor::ManagedDevShell;

pub(crate) const ROUTE: &str = "notifications:previewSound";

pub(crate) enum PreviewError {
    Invalid,
    Unavailable,
}

// None is the stop action. The renderer cannot provide a resource name or path.
fn decode(mode: &str, owner: &str, payload: &Value) -> Option<Option<&'static str>> {
    if mode != "synthetic" || owner != "main" || payload.as_object()?.len() != 1 {
        return None;
    }
    Some(match payload.get("sound")?.as_str()? {
        "none" => None,
        "glass" => Some("/System/Library/Sounds/Glass.aiff"),
        "hero" => Some("/System/Library/Sounds/Hero.aiff"),
        "ping" => Some("/System/Library/Sounds/Ping.aiff"),
        "pop" => Some("/System/Library/Sounds/Pop.aiff"),
        "submarine" => Some("/System/Library/Sounds/Submarine.aiff"),
        _ => return None,
    })
}

#[cfg(any(target_os = "macos", test))]
fn replace_preview<T>(
    current: &mut Option<T>,
    path: Option<&'static str>,
    stop: impl FnOnce(T),
    play: impl FnOnce(&'static str) -> Option<T>,
) -> bool {
    if let Some(previous) = current.take() {
        stop(previous);
    }
    let Some(path) = path else { return true };
    *current = play(path);
    current.is_some()
}

#[cfg(target_os = "macos")]
mod native {
    use std::cell::RefCell;

    use objc2::{rc::Retained, AnyThread, MainThreadMarker};
    use objc2_app_kit::NSSound;
    use objc2_foundation::NSString;

    use super::replace_preview;

    thread_local! {
        static SOUND: RefCell<Option<Retained<NSSound>>> = const { RefCell::new(None) };
    }

    pub fn replace(path: Option<&'static str>) -> bool {
        if MainThreadMarker::new().is_none() {
            return false;
        }
        SOUND.with(|slot| {
            replace_preview(
                &mut *slot.borrow_mut(),
                path,
                |previous| {
                    previous.stop();
                },
                |path| {
                    let sound = NSSound::initWithContentsOfFile_byReference(
                        NSSound::alloc(),
                        &NSString::from_str(path),
                        false,
                    )?;
                    sound.play().then_some(sound)
                },
            )
        })
    }

    pub fn is_empty() -> bool {
        SOUND.with(|slot| slot.borrow().is_none())
    }
}

#[cfg(not(target_os = "macos"))]
mod native {
    pub fn replace(_path: Option<&'static str>) -> bool {
        false
    }
    pub fn is_empty() -> bool {
        true
    }
}

pub(crate) fn stop() {
    native::replace(None);
}

pub(crate) async fn preview(
    window: &WebviewWindow,
    mode: &str,
    payload: &Value,
) -> Result<(), PreviewError> {
    let path = decode(mode, window.label(), payload).ok_or(PreviewError::Invalid)?;
    let app = window.app_handle().clone();
    if !app.state::<ManagedDevShell>().sound_preview_available() {
        return Err(PreviewError::Unavailable);
    }
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    window
        .run_on_main_thread(move || {
            let state = app.state::<ManagedDevShell>();
            let available = state.sound_preview_available();
            let accepted = available && native::replace(path);
            if accepted {
                state.observe_sound_preview(path.is_none() && native::is_empty());
            }
            let _ = sender.try_send(accepted);
        })
        .map_err(|_| PreviewError::Unavailable)?;
    match receiver.recv().await {
        Some(true) => Ok(()),
        _ => Err(PreviewError::Unavailable),
    }
}

pub(crate) fn valid_request(mode: &str, owner: &str, payload: &Value) -> bool {
    decode(mode, owner, payload).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::RefCell;

    #[test]
    fn playback_replaces_one_preview_and_clears_it_on_stop_or_failure() {
        let calls = RefCell::new(Vec::new());
        let mut current = Some("old");
        let stop = |tone| calls.borrow_mut().push(("stop", tone));
        let play = |tone| {
            calls.borrow_mut().push(("play", tone));
            (tone != "missing").then_some(tone)
        };
        assert!(replace_preview(&mut current, Some("next"), stop, play));
        assert_eq!(current, Some("next"));
        assert!(replace_preview(&mut current, None, stop, play));
        assert!(current.is_none());
        assert!(replace_preview(&mut current, Some("later"), stop, play));
        assert!(!replace_preview(&mut current, Some("missing"), stop, play));
        assert!(current.is_none());
        assert_eq!(
            *calls.borrow(),
            [
                ("stop", "old"),
                ("play", "next"),
                ("stop", "next"),
                ("play", "later"),
                ("stop", "later"),
                ("play", "missing"),
            ]
        );
    }

    #[test]
    fn preview_supports_only_fixed_tones_or_stop_owned_by_the_synthetic_main_window() {
        for (sound, path) in [
            ("glass", "Glass"),
            ("hero", "Hero"),
            ("ping", "Ping"),
            ("pop", "Pop"),
            ("submarine", "Submarine"),
        ] {
            let payload = json!({"sound": sound});
            assert_eq!(
                decode("synthetic", "main", &payload).flatten().unwrap(),
                format!("/System/Library/Sounds/{path}.aiff")
            );
        }
        assert_eq!(
            decode("synthetic", "main", &json!({"sound":"none"})),
            Some(None)
        );
        for mode in [
            "imported-read-only",
            "imported-repository-read-only",
            "unknown",
        ] {
            assert!(!valid_request(mode, "main", &json!({"sound":"glass"})));
        }
        assert!(!valid_request(
            "synthetic",
            "other",
            &json!({"sound":"glass"})
        ));
        for payload in [
            Value::Null,
            json!({"sound": 2}),
            json!({"sound":"/tmp/Glass.aiff"}),
            json!({"sound":"none","path":"extra"}),
        ] {
            assert!(!valid_request("synthetic", "main", &payload));
        }
    }
}
