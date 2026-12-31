# Terminal actions

- Put available groups first in Run, followed by one horizontal divider, then lifecycle actions and individual scripts. In development, restart Electron after main-process changes. Renderer hot reload alone cannot update the action list returned by main.
- Terminal → Run lists saved actions for the selected workspace. The project Actions editor saves group names on the member rows in one atomic `scripts.run` write. Only complete custom actions with unique names can join a group. Setup and Archive stay separate.
- A group starts its idle members concurrently, in project order, in independent terminals. The managed process runner's `run_mode` does not apply to terminal actions. Busy members are omitted, and a fully busy group disappears. Keep Configure reachable when all configured scripts are running.
- Reserve a script when its tab opens. Use the action ID for manual launches and the script name for workspace startup. Also check the workspace creation and archive stores for automatic lifecycle jobs. Titles and tab visibility do not identify a running script.
- Main resolves `pty:open.actionId` against project settings. No renderer-provided command or group name is executed. Local shells omit the ID. An action PTY lives for one run, and the tab retains its output after exit. Release the reservation when the stream settles. Stop sends Ctrl+C and Rerun waits for exit before opening the next PTY.
- Exercise the real flow with `npm run build` and `npm run test:e2e -- e2e/script-groups.spec.ts` on macOS or Linux.

Remote actions use host-owned run tabs. Subscribe before fetching the initial
snapshot and update by execution ID. Never open a second PTY for these tabs.
Route Stop to terminal:stopScript with the workspace and execution IDs.

Match custom actions by action ID. Only creation-time startup runs without
an execution ID use name matching. Subscribe to terminal:scriptEvicted before
loading the snapshot. Drop the matching completed remote tab and its output,
preserving live, manual and startup tabs. Events take precedence over a stale
snapshot, including eviction events.
