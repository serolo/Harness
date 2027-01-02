# HAR-9 local review

The local review covered grant and socket authorization, Git checkout identity, workspace lifecycle concurrency, process launch, persistent replay and response privacy. No outstanding blocking defect was identified in the exercised paths. Independent review and required CI remain outstanding.

- A paused socket previously hid abandoned requests. The setup route now monitors EOF until admission. The fixture cancelled a real MCP call during approval and verified denial without a marker.
- The lifecycle claim excludes overlapping setup, archive and script starts. Revalidation checks the latest workspace row after Git inspection, including archive with a retained checkout.
- The approval policy always asks for existing-workspace Setup and refuses unattended starts. The control adapter provides only configured commands to the runners and reports ordered status, exit and loopback observations. Port connectivity cannot prove ownership or cleanup.
- Renderer sandboxing, preload and shared IPC contracts are unchanged. The optional control ledger field needs no SQLite migration. No remote stop or new supervisor was introduced.

The standalone Electron fixture used scripted approval decisions. It does not validate the appearance of the native dialog or release signing.

### Local review of the two findings on b47a617

- Git identity. The registered project's common directory now comes from a local Git query bounded to five seconds and 16 KiB. Its canonical path participates in approval revalidation. The selected checkout still requires matching registration, top level, branch presence and HEAD.
- Batch admission. The existing batch reservation also holds Setup's workspace and physical directory keys. Failed admission releases those keys, a stale release cannot clear a newer checkout claim, and the child checks its path again under the reservation. The batch finalization path retains both claims until provider cleanup completes.

### Local review of the two findings on f720a64

- Creation reserves the resolved destination before populating either a branch or PR checkout. Live ownership is checked before population and again immediately before persistence. The reservation adds the new directory identity while retaining the path key. Cleanup covers late failures and only removes worktrees newly added by this creation.
- A signal produces a null exit code. The Desktop creation path applies its existing failure state, and existing-workspace Setup reports failure without fabricating a numeric exit code. The shared runner still rejects unexpected missing exit codes without a signal.
