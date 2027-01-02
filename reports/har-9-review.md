# HAR-9 local review

The local review covered grant and socket authorization, Git checkout identity, workspace lifecycle concurrency, process launch, persistent replay and response privacy. No outstanding blocking defect was identified in the exercised paths. Independent review and required CI remain outstanding.

- A paused socket previously hid abandoned requests. The setup route now monitors EOF until admission. The fixture cancelled a real MCP call during approval and verified denial without a marker.
- The lifecycle claim excludes overlapping setup, archive and script starts. Revalidation checks the latest workspace row after Git inspection, including archive with a retained checkout.
- The approval policy always asks for existing-workspace Setup and refuses unattended starts. The control adapter provides only configured commands to the runners and reports ordered status, exit and loopback observations. Port connectivity cannot prove ownership or cleanup.
- Renderer sandboxing, preload and shared IPC contracts are unchanged. The optional control ledger field needs no SQLite migration. No remote stop or new supervisor was introduced.

The standalone Electron fixture used scripted approval decisions. It does not validate the appearance of the native dialog or release signing.
