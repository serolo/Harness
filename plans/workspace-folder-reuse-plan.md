# Workspace folder reuse

## Scope and acceptance criteria

- Opt-in repository setting lists relative folders and clone/symlink mode; default disabled.
- Generic folders come from the persistent project checkout. Never overwrite an existing
  entry, follow an escaping symlink, or reuse Git-tracked paths.
- Root npm `node_modules` uses a project-owned snapshot, cloned after successful setup.
  Match package manifests, lockfile, npm configuration, version pins, selected Node/npm
  runtime, setup command and environment. Skip unsupported monorepos/local dependencies.
- Dependencies use clone mode only: a shared writable install cannot be isolated safely.
- Prefer forced copy-on-write support; skip unsupported filesystems. macOS requires a
  documented native clone path because Node's force-clone API is unavailable there.
- Creation and recreated worktrees attempt reuse before setup/readiness. Preserved
  worktrees and the project checkout are not modified. Setup still runs; expose reused
  paths to it so projects can avoid reinstalling dependencies.
- Bound dependency storage to one snapshot per project. Archive removes workspace copies
  or symlinks, leaving the persistent sources intact. No database migration.

## Ordered tasks / execution strategy

Sequential implementation in this session: append settings contract and validation; add
filesystem reuse service and lifecycle integration; add repository settings editor; write
filesystem, lifecycle, schema and UI tests; run focused tests then the full harness gate;
perform a named filesystem/settings security review and record verification evidence.

## Files

`src/shared/settings.ts`, `src/main/settings/schema.ts`, `src/main/paths.ts`,
`src/main/workspace/{folderReuse.ts,index.ts,AGENTS.md}`, repository settings UI,
adjacent tests, and `docs/workspace-folder-reuse.md`.

## Validation

`node scripts/vitest-electron.mjs run src/main/workspace/folderReuse.test.ts src/main/workspace/index.test.ts src/renderer/features/settings/FolderReuseEditor.test.tsx`

`bash ci/harness-gates.sh`
