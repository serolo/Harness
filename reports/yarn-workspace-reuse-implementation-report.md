# Yarn workspace reuse — implementation and verification

## Result

The existing node_modules copy-on-write option now supports Yarn 2–4 monorepos using
the node-modules linker. Root and workspace-local dependency folders are cached together.
Package and bin symlinks point into the new checkout, including root self references and
links between dependency folders. Existing target dependencies cause the entire restore
to be skipped; failure partway through removes owned clones before ordinary setup runs.

Compatibility profiles now include all discovered workspace manifests, Yarn lock/config,
pinned runner, configured plugins, tracked or untracked patches, runtime and environment.
Fallback messages distinguish missing lockfiles, unavailable runtimes, invalid paths,
unsupported linkers and package managers. No shared contract, IPC, DB or dependency changes
were needed for this extension. The project settings location in documentation is corrected
to **Settings → Projects → project → Actions**.

## Behavior demonstrated

- Read-only inspection of the real w2-platform checkout: Yarn **4.18.1**, **22** child
  workspaces, compatible profile.
- Read-only inspection of its older database-cache worktree: Yarn **4.9.2**, **16** child
  workspaces, compatible profile.
- Offline, disposable fixtures using each of those actual pinned Yarn binaries:
  successful install → save snapshot → restore three dependency folders in a different
  checkout → package/bin resolves to that checkout's changed source → successful
  `yarn install --immutable` → Yarn workspace binary prints the target checkout's value.
- Six automated regression tests cover cross-checkout package/bin links, nested dependency
  versions, copy isolation, config/manifest/lock/environment/patch invalidation, existing
  folders, partial-restore rollback, escaping links and specific fallback reasons.
- The 21 existing filesystem/npm tests also passed after extraction of dependency profiling.

The actual w2-platform source files, dependencies, settings and setup commands were not changed.
All installation/copy smoke work used disposable temporary fixtures. Full-project disk
savings were not measured; real clone behavior and source isolation were exercised.

The optional smoke test is checked in and is disabled in ordinary CI (no registry download
or local project is assumed). To reproduce with a local checkout containing its pinned
`.yarn/releases/yarn-<version>.cjs`:

```sh
HARNESS_YARN_SMOKE_PROJECT=/absolute/path/to/project \
  node scripts/vitest-electron.mjs run src/main/workspace/yarnReuse.smoke.test.ts
```

## Named filesystem/process security review — Codex

All introduced probes use argv, bounded buffers and timeouts. Corepack downloads/prompts
are disabled during detection. Configuration and credentials are only hashed; error messages
use fixed diagnostic reasons and never expose raw subprocess/configuration output.

Workspace paths and source/bin targets come from freshly validated discovery. Absolute/traversal,
metadata, symlinked ancestors and dependency directories masquerading as workspace source
are rejected. The generic folder clone retains its strict confinement; only dependency
cloning can rebase links to declared workspace directories/bin files or other dependency
roots. Cache source placeholders are empty and never copied into the destination's source.
Yarn's relative node_modules state is retained; its transient install-state.gz is not reused.

The main process executes the repository's configured pinned Yarn runner, just as project
setup does; this is not a sandbox for untrusted repositories. Filesystem checks retain the
existing limitations against concurrent external directory replacement. No new renderer
privileges or shared writable node_modules links are introduced. Review was performed in
this session; no separate agent/human review or merge is claimed.

## Operational notes

Restart/rebuild Harness to use the new code. The next successful normal setup seeds a
matching snapshot; later workspaces can reuse it. Leave `yarn install --immutable` in setup
so Yarn refreshes its transient state and required builds. Prior npm snapshots get a cold
cache miss once because the compatibility format changed. One snapshot per project is retained.

PnP, pnpm linker, Yarn Classic, npm workspaces and arbitrary file/portal/link dependencies
still fall back. Custom scripts with external inputs or runtime switching retain the existing
reproducibility limitation. Removing the reuse setting disables future reuse; no migration
or schema rollback is required.

## Full gate

`bash ci/harness-gates.sh`: **PASS**, exit 0. Format, lint, typecheck, production build,
dispatch isolation and dependency verification passed. **220 test files / 2,232 tests
passed**. The two opt-in real-Yarn smoke tests were skipped in the ordinary gate and
passed separately with both Yarn 4.18.1 and 4.9.2. The advisory dependency audit still
reports 51 existing findings; package manifests/lockfile were not changed.
