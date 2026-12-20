// Compiled only in a throwaway package. This driver cannot issue a comparison receipt.
fn registration_marker(control: &std::path::Path, name: &str) -> Check<()> {
    let file = control.join(name);
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        if let Ok(meta) = fs::symlink_metadata(&file) {
            if !meta.is_file() || !owned(&meta) || meta.nlink() != 1 || meta.len() > 1 {
                return Err(());
            }
            if meta.len() == 1 && fs::read(&file).map_err(|_| ())? == b"1" {
                return Ok(());
            }
        }
        if Instant::now() >= deadline {
            return Err(());
        }
        thread::sleep(Duration::from_millis(15));
    }
}

// Called under the supervisor launch lock after the dead writer was reaped
// and before any new request can start its replacement, even a UI refetch.
pub(crate) fn registration_snapshot() -> Check<()> {
    use std::os::unix::fs::DirBuilderExt;
    let root = PathBuf::from(std::env::var_os(ROOT).ok_or(())?);
    let checkpoint = root.join("control/barrier");
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&checkpoint)
        .map_err(|_| ())?;
    for name in ["app.db", "app.db-wal"] {
        let path = root.join("runtime-profile").join(name);
        if name == "app.db-wal" && !path.try_exists().map_err(|_| ())? {
            continue;
        }
        let input = fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
            .open(path)
            .map_err(|_| ())?;
        let m = input.metadata().map_err(|_| ())?;
        if !m.is_file() || !owned(&m) || m.nlink() != 1 || m.len() > 32 * 1024 * 1024 {
            return Err(());
        }
        let mut output = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(checkpoint.join(name))
            .map_err(|_| ())?;
        if io::copy(&mut input.take(m.len() + 1), &mut output).map_err(|_| ())? != m.len() {
            return Err(());
        }
    }
    Ok(())
}

fn registration_grants(control: &std::path::Path) -> Check<()> {
    use crate::project_registration::{ProjectRegistration, AUTHORIZED_SELECTOR, ORDINARY_ENV};
    let root = control.join("onboarding-repository");
    let mut p = ProjectRegistration::pin(&root).map_err(|_| ())?;
    p.digest = Some(std::env::var(ORDINARY_ENV).map_err(|_| ())?);
    let begin = |p: &mut ProjectRegistration| p.begin_pick().map_err(|_| ());
    let selected = |p: &mut ProjectRegistration| {
        let path = begin(p)?;
        p.finish_pick(Ok(Some(path)), Some(1), Some(1))
            .map_err(|_| ())?
            .ok_or(())
    };
    let path = begin(&mut p)?;
    if p.begin_pick().is_ok()
        || p.finish_pick(Ok(Some(format!("{path}/.."))), Some(1), Some(1))
            .is_ok()
    {
        return Err(());
    }
    let first = selected(&mut p)?;
    if p.consume(AUTHORIZED_SELECTOR, 1, Some(1)).is_ok()
        || p.consume(&path, 1, Some(1)).is_ok()
        || p.consume(&first, 1, Some(2)).is_ok()
    {
        return Err(());
    }
    p.retire(1);
    if p.consume(&first, 1, Some(1)).is_ok() {
        return Err(());
    }
    let old = selected(&mut p)?;
    if p.consume(&old, 2, Some(1)).is_ok() {
        return Err(());
    }
    let expired = selected(&mut p)?;
    p.expire_for_proof()?;
    if p.consume(&expired, 1, Some(1)).is_ok() {
        return Err(());
    }
    let once = selected(&mut p)?;
    p.consume(&once, 1, Some(1)).map_err(|_| ())?;
    if p.consume(&once, 1, Some(1)).is_ok() {
        return Err(());
    }
    // The test owns this sealed secondary checkout. Restore the original
    // inode after each substitution and independently check the final seal.
    for name in ["README.md", ".git/config", ".git/refs/heads/main"] {
        let target = root.join(name);
        let prior = control.join("prior");
        let grant = selected(&mut p)?;
        fs::rename(&target, &prior).map_err(|_| ())?;
        fs::write(&target, b"changed").map_err(|_| ())?;
        let accepted = p.consume(&grant, 1, Some(1)).is_ok();
        fs::rename(&prior, &target).map_err(|_| ())?;
        if accepted {
            return Err(());
        }
    }
    let link = control.join("alias");
    let grant = selected(&mut p)?;
    fs::hard_link(root.join(".git/HEAD"), &link).map_err(|_| ())?;
    let accepted = p.consume(&grant, 1, Some(1)).is_ok();
    fs::remove_file(&link).map_err(|_| ())?;
    if accepted {
        return Err(());
    }
    let grant = selected(&mut p)?;
    fs::rename(&root, &link).map_err(|_| ())?;
    std::os::unix::fs::symlink(&link, &root).map_err(|_| ())?;
    let accepted = p.consume(&grant, 1, Some(1)).is_ok();
    fs::remove_file(&root).map_err(|_| ())?;
    fs::rename(&link, &root).map_err(|_| ())?;
    if accepted {
        return Err(());
    }
    p.verify_fixture().map_err(|_| ())
}

// Delay a scripted AppKit result while the real supervisor owns the sheet.
// The real AppKit interaction is covered separately by the ordinary walkthrough.
const HOLD_PICK: u8 = 3;
const PICK_OPEN: u8 = 4;
const RETURN_SELECTION: u8 = 5;
const LATE_REJECTED: u8 = 6;

fn wait_pick(expected: u8) -> Check<()> {
    let deadline = Instant::now() + Duration::from_secs(10);
    while PICK.load(Ordering::Acquire) != expected {
        if Instant::now() >= deadline {
            return Err(());
        }
        thread::sleep(Duration::from_millis(10));
    }
    Ok(())
}

fn pending_pick(path: &str) -> Result<Option<String>, String> {
    PICK.store(PICK_OPEN, Ordering::Release);
    wait_pick(RETURN_SELECTION).map_err(|_| "picker timeout".to_owned())?;
    Ok(Some(path.to_owned()))
}

pub(crate) fn observe_pick_completion(rejected: bool) {
    if rejected && PICK.load(Ordering::Acquire) == RETURN_SELECTION {
        PICK.store(LATE_REJECTED, Ordering::Release);
    }
}

fn registration_shutdown(
    state: &ManagedDevShell,
    control: &std::path::Path,
    phase: &str,
) -> Check<()> {
    if state.project_registration_enabled() {
        return Err(());
    }
    if phase == "shutdown-picker" {
        PICK.compare_exchange(
            PICK_OPEN,
            RETURN_SELECTION,
            Ordering::AcqRel,
            Ordering::Acquire,
        )
        .map_err(|_| ())?;
        wait_pick(LATE_REJECTED)?;
    } else if phase == "shutdown-mutation" {
        registration_marker(control, "retired")?;
    } else {
        return Ok(());
    }
    if state.settings_smoke_counts() != (0, 0)
        || state.registration_records().iter().any(|r| {
            r.1 == "project:add" || (phase == "shutdown-picker" && r.1 == "project:pickDirectory")
        })
    {
        return Err(());
    }
    Ok(())
}

fn registration_recovery(
    app: &AppHandle,
    state: &ManagedDevShell,
    control: &std::path::Path,
    phase: &str,
) -> Check<usize> {
    let require = |step: &str| {
        let code = probe(app, step)?;
        if code != 1 {
            return Err(());
        }
        Ok(())
    };
    let command = |route: &str, payload: Value| {
        let feed = state.chat_feed("main").ok_or(())?;
        state
            .project_registration_request(
                app,
                "main",
                route,
                payload,
                Some((feed, state.edit_generation())),
            )
            .map_err(|_| ())
    };
    let listed = || {
        let list = command("project:list", Value::Null)?;
        let rows = list.as_array().ok_or(())?;
        match rows.len() {
            1 => Ok(None),
            2 => Ok(Some(rows[0]["id"].as_str().ok_or(())?.to_owned())),
            _ => Err(()),
        }
    };
    let reload = || {
        let feed = state.chat_feed("main").ok_or(())?;
        app.get_webview_window("main")
            .ok_or(())?
            .eval("window.location.reload()")
            .map_err(|_| ())?;
        let deadline = Instant::now() + Duration::from_secs(10);
        while state.chat_feed("main").is_none_or(|f| f == feed) {
            if Instant::now() >= deadline {
                return Err(());
            }
            thread::sleep(Duration::from_millis(15));
        }
        require("ready")?;
        if state.require_chat_feed("main", feed).is_ok() {
            return Err(());
        }
        Ok(())
    };
    let choose = |step: &str| {
        PICK.compare_exchange(0, 2, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| ())?;
        require(step)
    };
    require("workspace")?;
    if listed()?.is_some() || state.settings_smoke_counts() != (0, 0) {
        return Err(());
    }
    if phase == "grants" {
        registration_grants(control)?;
        if listed()?.is_some() {
            return Err(());
        }
        return Ok(0);
    }
    if phase == "shutdown-picker" {
        PICK.store(HOLD_PICK, Ordering::Release);
        require("proof-add")?;
        wait_pick(PICK_OPEN)?;
        return Ok(0);
    }
    choose("proof-add")?;
    if phase == "shutdown-mutation" {
        registration_marker(control, "transaction-open")?;
        return Ok(0);
    }
    if phase == "duplicate" {
        // Two valid, active rows now claim the same checkout. No read or
        // mutation can be allowed to pick a winner, even given a correct ID.
        let deadline = Instant::now() + Duration::from_secs(10);
        let id = loop {
            if let Some(id) = state
                .registration_records()
                .into_iter()
                .find(|r| r.1 == "project:add")
                .and_then(|r| r.2)
            {
                break id;
            }
            if Instant::now() >= deadline {
                return Err(());
            }
            thread::sleep(Duration::from_millis(15));
        };
        if command("project:list", Value::Null).is_ok()
            || command("settings:getProject", json!({"projectId":id})).is_ok()
            || command("project:remove", json!({"projectId":id})).is_ok()
            || state.settings_smoke_counts() != (0, 1)
        {
            return Err(());
        }
        return Ok(0);
    }
    if phase == "reload" {
        registration_marker(control, "transaction-open")?;
        reload()?;
        registration_marker(control, "retired")?;
        require("proof-empty")?;
        if listed()?.is_some() || state.settings_smoke_counts() != (0, 0) {
            return Err(());
        }
        return Ok(0);
    }
    let mut first = None;
    if !phase.starts_with("add-") {
        require("proof-list")?;
        let id = listed()?.ok_or(())?;
        if state.settings_smoke_counts() != (0, 1) {
            return Err(());
        }
        if phase == "exhausted" {
            // Only the first restart can succeed. The second failure must
            // leave a closed writer, even under repeated list requests.
            for previous in [0, 1] {
                if !state.force_crash_for_smoke() {
                    return Err(());
                }
                let deadline = Instant::now() + Duration::from_secs(10);
                while state.snapshot()["running"] == true
                    && state.snapshot()["restartCount"] == previous
                {
                    if Instant::now() >= deadline {
                        return Err(());
                    }
                    thread::sleep(Duration::from_millis(15));
                }
                if previous == 0 && listed()?.as_ref() != Some(&id) {
                    return Err(());
                }
            }
            for _ in 0..2 {
                if command("project:list", Value::Null).is_ok()
                    || state.snapshot()["circuitOpen"] != true
                {
                    return Err(());
                }
            }
            return Ok(1);
        }
        if phase == "concurrent" {
            registration_marker(control, "same-project")?;
            choose("proof-duplicate")?;
            require("proof-list")?;
            if listed()?.as_ref() != Some(&id)
                || state.settings_smoke_counts() != (0, 1)
                || state
                    .registration_records()
                    .iter()
                    .filter(|r| r.1 == "project:add")
                    .count()
                    != 2
            {
                return Err(());
            }
            return Ok(0);
        }
        if phase == "live" {
            if command("project:remove", json!({"projectId":id})).is_ok()
                || listed()?.as_ref() != Some(&id)
                || state.settings_smoke_counts() != (0, 1)
            {
                return Err(());
            }
            registration_marker(control, "live-blocked")?;
            return Ok(0);
        }
        if phase == "settings" {
            command(
                "settings:setProject",
                json!({"projectId":id,"keyPath":"scripts.run_mode","value":"concurrent"}),
            )?;
            command(
                "settings:setProjectLayer",
                json!({"projectId":id,"layer":"project-local","keyPath":"delegation.bulkReader.minLines","value":800}),
            )?;
            reload()?;
            let saved = command("settings:getProject", json!({"projectId":id}))?;
            if saved["settings"]["scripts"]["run_mode"] != "concurrent"
                || saved["settings"]["delegation"]["bulkReader"]["minLines"] != 800
            {
                return Err(());
            }
        }
        require(&format!("proof-remove:{id}"))?;
        if !phase.starts_with("remove-") {
            require("proof-empty")?;
            if listed()?.is_some() {
                return Err(());
            }
            if phase == "history" {
                return Ok(0);
            }
            if phase == "settings-race" {
                registration_marker(control, "stale-denied")?;
                if state.settings_smoke_counts() != (0, 2) {
                    return Err(());
                }
            }
            choose("proof-readd")?;
            if matches!(phase, "settings" | "settings-race") {
                require("proof-list")?;
                let new = listed()?.ok_or(())?;
                if phase=="settings-race" && (command("settings:setProjectLayer",
                    json!({"projectId":id,"layer":"project-local","keyPath":"delegation.bulkReader.minLines","value":800})).is_ok()
                    || state.settings_smoke_counts()!=(0,3)) {return Err(());}
                let defaults = command("settings:getProject", json!({"projectId":new}))?;
                if id == new
                    || command("settings:getProject", json!({"projectId":id})).is_ok()
                    || defaults["settings"]["scripts"]["run_mode"] != "single"
                    || defaults["settings"]["delegation"]["bulkReader"]["minLines"] != 350
                {
                    return Err(());
                }
                require(&format!("proof-settings:{new}"))?;
                return Ok(0);
            }
        }
        first = Some(id);
    }
    registration_marker(control, "writer-exit")?;
    let deadline = Instant::now() + Duration::from_secs(10);
    while state.snapshot()["running"] == true && state.snapshot()["restartCount"] == 0 {
        if Instant::now() >= deadline {
            return Err(());
        }
        thread::sleep(Duration::from_millis(15));
    }
    // A refetch may already have restarted the writer. Either way, demand
    // a fresh main document and compare its rendered row to the new reader.
    reload()?;
    let active = listed()?;
    match phase {
        "add-before" | "remove-after" | "readd-before" if active.is_none() => {
            require("proof-empty")?
        }
        "add-after" | "remove-before" | "readd-after" => {
            let id = active.ok_or(())?;
            if (phase == "remove-before" && first.as_ref() != Some(&id))
                || (phase == "readd-after" && first.as_ref() == Some(&id))
            {
                return Err(());
            }
            require(&format!("proof-list:{id}"))?;
            require(&format!("proof-settings:{id}"))?;
        }
        _ => return Err(()),
    }
    if state.snapshot()["restartCount"] != 1
        || state.snapshot()["running"] != true
        || state.snapshot()["circuitOpen"] != false
    {
        return Err(());
    }
    Ok(1)
}
