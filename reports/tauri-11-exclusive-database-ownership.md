# Tauri 11 exclusive database ownership evidence

**Tauri 11 is closed for disposable profiles on native macOS arm64.** Electron and the packaged
Tauri promotion app used the same generated Harness SQLite database under one exclusive lock.
Sebastian Romero approved the disposable-profile security boundary on 2026-11-26.
Production Tauri remains **NO-GO**.

| Check | Result |
| --- | --- |
| Clean transfer | Electron handed off to Tauri, and Tauri handed back to Electron. Each running owner rejected the other before SQLite opened. Each successor read its predecessor’s committed state. |
| Concurrent startup | Five independent races produced one owner and one pre-open denial each. |
| Electron writer crash | Electron retained the lock after its helper exited. Tauri recovered after Electron was killed with a committed WAL record and an open write transaction. |
| Tauri worker crash | Electron was blocked while the Tauri host held the lease. After host exit it recovered the database from the dirty WAL. |
| Tauri host crash | The recorded sidecar retained a real SQLite open handle. Deliberate recovery was blocked until that worker exited. |
| Startup interruption | Killing the Tauri host after worker registration and before its open grant left the database files unchanged. Electron recovered the stale generation. |
| Rejection | Wrong generations, a malformed journal, and a replacement lock inode were denied. |
| Data and cleanup | Recovery checked the current schema, integrity, foreign keys, committed and uncommitted rows, a new write, and handback. The runner verified process completion, no open database or side-file handles, and fixture removal. |

The Electron proof used Electron 43.1.0 and ABI 148. The Tauri sidecar used Node 22.12.0 and
ABI 127. Both loaded SQLite 3.53.2. The staged app executables and native bindings passed the
native architecture check.

Run `npm run tauri:promotion:ownership:smoke` to reproduce the native matrix. The command takes
no arguments and reports versions, architecture, counts, and booleans. Its app and database
fixtures are private temporary state. Ignored build-cache files contain compiled proof artifacts.

Independent technical security review passed after fixes to the Electron lock and fixture binding
and the sidecar’s native temporary root checks. An independent native rerun repeated the results
and independently confirmed that the runner removed its temporary root and left no processes
referencing it. Native Intel execution, recovery from host power loss, and integration with the
normal application startup paths remain open.
