# Tauri profile migration rehearsal

Tauri 09 is a copy-only macOS development rehearsal. Electron remains authoritative and production
Tauri remains **NO-GO**. The public command resolves fixed Application Support locations; it does
not accept a source or destination path from argv, environment, SQLite, or the WebView.

## Operator flow

```bash
npm run tauri:profile:migrate -- --dry-run
npm run tauri:profile:migrate -- --apply
npm run tauri:dev -- --profile imported-read-only
npm run tauri:profile:migrate -- --rollback
```

Dry-run is the default. It uses an owner-private scratch snapshot, removes it on normal exit, and
leaves both profile directories untouched. It checks source integrity and the configured row
limits. Candidate migrations and publication checks run during apply. The fixed macOS source is
`Harness` under the OS account's `Library/Application Support`. The destination is the separate
`Harness Tauri Migration Rehearsal` directory under the same parent.

Apply and rollback contend with the imported shell for a single exclusive owner marker. The
shell revalidates the selected generation after acquiring that marker and opens its database
read-only. Apply publishes a synchronized, complete generation by updating `current.json`. A
failure before pointer publication leaves the prior active generation in place. A failure after
publication preserves the newly referenced generation. After an interrupted run, close the shell
and run `npm run tauri:profile:migrate -- --recover`. Recovery uses the same macOS kernel lock as
the migrator and reader, preserves referenced generations, and quarantines recognized leftovers
inside the rehearsal profile. Unknown or ambiguous state still requires manual review. Rollback
either restores the previous generation or
retires the first import while preserving its files for recovery. Close the imported shell before
apply or rollback. The [Tauri 09 evidence report](../reports/tauri-09-profile-migration-read-shell.md)
records the named security approval and the real rehearsal result.

## Artifact policy

- `app.db`: no-follow reads copy the source database and any WAL file into a bounded scratch
  directory and verify their bytes stayed stable. SQLite opens the detached copy, so WAL recovery
  can create shared memory only in scratch. The backup includes committed WAL rows. Existing
  migrations run only on the candidate. A newer source schema fails closed.
- `settings.toml` and `root-directory.json`: validated and preserved byte-for-byte in an inactive
  `preserved-electron/` area. Commands, MCP environment, prompts, and root paths never execute.
- integration rows remain history and are overlaid as `reauthentication_required`.
- `secrets/**` is never opened, copied, hashed, or inventoried.
- privacy, onboarding, pricing, logs, tools, meta-runs, WebView state, repositories, worktrees,
  knowledge roots, and external CLI authentication are never copied or traversed.

Directories are `0700`, files are `0600`, symlinks and hard-linked approved artifacts fail closed,
and publication occurs only after SQLite/capacity validation. Unknown destinations are never
adopted. Reports contain only versions, counts, booleans, and categorical verdicts—never paths,
IDs, names, branches, settings text/digests, token references, or credentials.

## Imported read boundary

The imported profile opens a read-only view with the shared project/workspace sidebar and workspace
details. It skips background settings and PR calls, hides unavailable controls, and preserves
unread markers when you select a workspace.

`imported-read-only` supports exactly `app:ping`, `project:list`, `workspace:list`, and
`workspace:get`. Stored paths become opaque sentinels. Repository origins and provider-specific
links are omitted from the imported read responses. Rust and Node deny lifecycle, PTY, Git,
GitHub, settings, integration, event, and stream authority. Synthetic mode remains unchanged. The
three custom Tauri commands and capability file remain unchanged; no production `src-tauri/**`
exists.
