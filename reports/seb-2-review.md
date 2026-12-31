# SEB-2 security and implementation review

Codex performed a single-agent self-review against the root and subsystem agreements and the three checked-in rules under .claude/rules. No independent review was performed. The repository requires a named human reviewer for the following changes before merge.

## Security review areas

- **Control authorization and credentials** — review grantPolicy, grantDialogs, server, socket and GrantEditor. Existing setup, agent stop and task grants cannot authorize saved script writes. Desktop can remember start, stop and stop-all separately. The project is checked against the grant and workspace owner. Writes use the existing per-client ledger and recheck consent after waits. An observer disconnect before reservation invalidates a pending write. Accepted work belongs to Desktop.
- **Process and workspace isolation** — review control/scripts and pty. Only resolved custom actions register. The workspace path must be an existing absolute directory for start. The approved preview includes checkout identity, command selection and environment, with commands and environment excluded from the prompt and responses. The stop API addresses only tracked execution IDs. Tree termination uses the existing bounded escalation helper. The tests exercise a real child PID, a second checkout, and a raw agent PTY. Detached processes that leave the tracked tree are outside this helper's guarantees.
- **Renderer IPC** — review ipc/register, shared/ipc and terminal/scriptTabs. The new messages use the existing generic typed preload and renderer wrappers. The renderer subscribes before loading host snapshots. No new Node APIs, executable input, or sandbox changes. Desktop shows bounded output, while CLI and MCP receive metadata only.
- **Rust and discovery** — review the v1 schemas, protocol validation, CLI mapping and MCP registry. Tool discovery depends on both host features and grant scopes. Host validation remains authoritative.

## Findings and limitations

The disconnect regression test initially reproduced a launch after observer timeout. The script write socket now observes EOF while awaiting approval. The test passed after the fix. No outstanding blocking finding in self-review.

The PTY runner starts group members independently. If native spawn fails partway through a group, inspect executions before retrying. The ledger preserves the reservation once mutation begins. Desktop history is bounded and in memory. No signed release, live pairing, installed-app permission edit, live workspace or provider session was used. The real CLI/MCP fixture and the renderer tests exercise separate sides of the integration. The Playwright case exercises the existing Desktop group flow.
