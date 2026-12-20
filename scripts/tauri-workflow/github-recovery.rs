// Compiled only in the smoke runner's private copy of workflow_comparison.rs.
// Delay delivery after an actual Node reply. Never return a fabricated success.
use std::sync::atomic::AtomicU8;
const IDLE: u8 = 0;
const ARMED: u8 = 1;
const HELD: u8 = 2;
const RELEASE: u8 = 3;
const FAILED: u8 = 4;
static DELIVERY: AtomicU8 = AtomicU8::new(IDLE);

fn until(ready: impl Fn() -> bool) -> Check<()> {
    let end = Instant::now() + Duration::from_secs(5);
    while Instant::now() < end {
        if ready() {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(15));
    }
    Err(())
}

pub(crate) fn delayed(read: crate::offline_github::Read, value: Option<Value>) -> Option<Value> {
    if read == crate::offline_github::Read::Pulls
        && value.is_some()
        && DELIVERY
            .compare_exchange(ARMED, HELD, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    {
        if until(|| DELIVERY.load(Ordering::SeqCst) == RELEASE).is_err() {
            DELIVERY.store(FAILED, Ordering::SeqCst);
            return None;
        }
        DELIVERY.store(IDLE, Ordering::SeqCst);
    }
    value
}

fn recovery(app: &AppHandle, state: &ManagedDevShell) -> Check<()> {
    use crate::offline_github::Read;
    let require = |step| {
        if probe(app, step)? == 1 {
            Ok(())
        } else {
            Err(())
        }
    };
    let wait = |phase| until(|| DELIVERY.load(Ordering::SeqCst) == phase);
    let hold = |step| {
        DELIVERY.store(ARMED, Ordering::SeqCst);
        require(step)?;
        wait(HELD)
    };
    let release = || {
        DELIVERY.store(RELEASE, Ordering::SeqCst);
        wait(IDLE)
    };
    let read = Read::Issues;
    if state
        .offline_github_ticket("other", read, &read.arg())
        .is_some()
    {
        return Err(());
    }
    hold("delay")?;
    require("cancel-delay")?;
    release()?;
    require("closed-delay")?;

    // Keep the old response until a new document has registered its own feed.
    let (old, permit) = state
        .offline_github_ticket("main", read, &read.arg())
        .ok_or(())?;
    let result = state.offline_github_request(app, old).ok_or(())?;
    drop(permit);
    app.get_webview_window("main")
        .ok_or(())?
        .eval("window.location.reload()")
        .map_err(|_| ())?;
    require("fresh")?;
    require("workspace")?;
    require("github")?;
    if state.finish_offline_github(old, Some(result)).is_some()
        || state.snapshot()["restartCount"] != 0
    {
        return Err(());
    }

    // Crash between authenticated read and final delivery. Only the explicit
    // Retry action in the WebView may fetch the replacement response.
    hold("delay")?;
    if !state.force_crash_for_smoke() {
        return Err(());
    }
    until(|| state.snapshot()["running"] == false)?;
    release()?;
    require("failed-read")?;
    if state.snapshot()["restartCount"] != 0 {
        return Err(());
    }
    require("retry-read")?;
    require("issues")?;
    if state.snapshot()["restartCount"] != 1 || state.snapshot()["running"] != true {
        return Err(());
    }
    Ok(())
}
