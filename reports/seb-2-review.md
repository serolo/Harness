# SEB-2 security and implementation review

Codex performed a single-agent self-review against the root and subsystem agreements and the three checked-in rules under .claude/rules. The subsequent independent Codex review of bccad70 identified four findings. The fixes are recorded below. The repository requires a named human reviewer for the following changes before merge.

## Security review areas

- **Control authorization and credentials** — review grantPolicy, grantDialogs, server, socket and GrantEditor. Existing setup, agent stop and task grants cannot authorize saved script writes. Desktop can remember start, stop and stop-all separately. The project is checked against the grant and workspace owner. Writes use the existing per-client ledger and recheck consent after waits. An observer disconnect before reservation invalidates a pending write. Accepted work belongs to Desktop.
- **Process and workspace isolation** — review control/scripts and pty. Only resolved custom actions register. The workspace path must be an existing absolute directory for start. The approved preview includes checkout identity, command selection and environment, with commands and environment excluded from the prompt and responses. The stop API addresses only tracked execution IDs. Tree termination uses the existing bounded escalation helper. The tests exercise a real child PID, a second checkout, and a raw agent PTY. Detached processes that leave the tracked tree are outside this helper's guarantees.
- **Renderer IPC** — review ipc/register, shared/ipc and terminal/scriptTabs. The new messages use the existing generic typed preload and renderer wrappers. The renderer subscribes before loading host snapshots. No new Node APIs, executable input, or sandbox changes. Desktop shows bounded output, while CLI and MCP receive metadata only.
- **Rust and discovery** — review the v1 schemas, protocol validation, CLI mapping and MCP registry. Tool discovery depends on both host features and grant scopes. Host validation remains authoritative.

## Findings and limitations

The disconnect regression test initially reproduced a launch after observer timeout. The script write socket now observes EOF while awaiting approval. The test passed after the fix. No outstanding blocking finding in self-review.

The PTY runner starts group members independently. If native spawn fails partway through a group, inspect executions before retrying. The ledger preserves the reservation once mutation begins. Desktop history is bounded and in memory. No signed release, live pairing, installed-app permission edit, live workspace or provider session was used. The real CLI/MCP fixture and the renderer tests exercise separate sides of the integration. The Playwright case exercises the existing Desktop group flow.

## Follow-up to independent review of bccad70

Each finding was reproduced in a failing regression test before the fix. The focused rerun passed all four.

- **P1 archive admission** — WorkspaceManager owns a per-workspace launch count and exclusive archive reservation. Control acquires admission after approval and before revalidation. Desktop takes the same reservation for PTY, managed run and startup streams. The group waits for every launch attempt to settle. Tests cover a paused archive, an independent workspace, nested launch reservations, teardown failure, retry and all three Desktop IPC paths.
- **P1 process ownership** — ScriptTree reads same-user process metadata via /bin/ps on POSIX. It starts at the PTY child owned by this process, follows parent links and retains PID and start time across reparenting. Only verified PIDs receive signals. Stop escalates after one second and rejects on inspection failure or a bounded timeout. The regression uses a shell that exits on TERM with a worker ignoring TERM and HUP. It checks the intermediate status and verifies the worker PID is gone when stop succeeds. Archive joins pending script cleanup. Windows retains the existing taskkill tree path and was not exercised.
- **P2 discovery** — validate each action and group independently. Omit a group containing an incompatible action. A fixture with a 513-character name and a control character proves valid discovery and unrelated starts remain available.
- **P2 retention** — a completion queue evicts the first completion after 101 exits. The earliest launch finishing last remains visible.

Human security review remains required for archive admission, process identity and signal targeting, and the new Desktop IPC guards. Process snapshots cannot guarantee capture of a daemon detached before observation. The verification used isolated test data only.

## Second review follow-up on 59e2aeb

Five regression cases failed on the reviewed implementation. All four findings were reproduced.

- **Shutdown**. ProcessRegistry.killAll closes saved-script admission and joins the shared tracker across workspaces. The regression checks two live TERM-resistant child PIDs after both PTY handles disappear and checks both are gone before shutdown returns.
- **Startup admission**. runSetupSteps reserves the entire selection synchronously and rechecks each launch. Control consults reservations in preview and after approval. Desktop checks at native spawn. Tests cover partial group admission, workspace independence, reverse ordering, a reservation acquired during approval, port readiness and failure cleanup.
- **Retention**. The host emits only the workspace and execution IDs on remote eviction. The renderer drops completed remote output and reconciles missed events. A delayed snapshot cannot restore an evicted tab. Tests preserve manual, running and startup tabs.
- **Identity**. Custom PTYs match by stable action ID. Name fallback applies only to startup tabs without execution IDs. Tests use two different IDs with the same script name.

The shared IPC change appends one event. Authorization, approval and request replay checks remain in place. Named human security review remains open for process ownership, shutdown, admission races, IPC and the scoped script controls. This follow-up does not substitute for that review.
