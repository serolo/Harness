# Workspace folder reuse

Open **Settings → Projects → select a project → Actions → Workspace folder reuse**.
Add a relative folder path, choose a mode, and save. Reuse is disabled until configured.
It applies to new worktrees and archived worktrees that must be recreated. It does not
change existing folders, preserved worktrees, or workspaces using the project checkout.

## Modes

- **Copy-on-write:** each workspace has independent files while the filesystem initially
  shares their data blocks. macOS uses native `cp -c` after checking APFS and matching
  devices. Other platforms require Node's forced reflink support. Unsupported disks,
  cross-volume copies on macOS, missing sources and incompatible installs fall back to
  ordinary setup. macOS's native command may itself fall back for files it cannot clone.
- **Shared link:** the workspace folder points to the same relative folder in the
  persistent project checkout. Changes, including cleanup scripts, affect all workspaces
  using that source. Useful for intentionally shared assets and datasets. Removing a
  workspace removes its link, not the source folder. Moving/deleting the project source
  can break links.

Generic folders must exist in the project checkout. Nested destination parents must
already exist. Neither source nor destination may contain Git-tracked files. Overlapping
entries, traversal, metadata paths and symlinked ancestors are rejected. Clone sources
may contain relative symlinks only when their targets stay inside the copied folder.
Dependency snapshots additionally rebase declared Yarn workspace links into the new checkout.

## Node dependencies

Add **node_modules → Copy-on-write**. Writable dependency symlinks are deliberately
unavailable: package installation and native rebuilds would modify other workspaces.

The first successful workspace setup seeds a project-owned snapshot. Subsequent compatible
workspaces clone it. Supported layouts are standalone npm with lockfile v2/v3 and **Yarn 2–4
monorepos using `nodeLinker: node-modules`**, including w2-platform. Yarn snapshots include
root and workspace-local node_modules directories, and rebase workspace package/bin links
to the new checkout's own source files. No source files are copied from another workspace.

Compatibility includes all workspace package.json files, the relevant lockfile, package-manager
configuration, pinned Yarn runner, plugins/patches, runtime/version pins, architecture, setup
command and environment. Existing dependency folders are preserved as a unit; a partial
restore is rolled back before falling back to setup.

Yarn PnP/pnpm linkers, Yarn Classic, npm workspaces, arbitrary `file:`/`portal:`/`link:`
dependencies and npm shrinkwrap still use ordinary setup. `workspace:` dependencies are
supported. Configure just `node_modules`; nested Yarn dependency folders are discovered
automatically. Fallback logs now explain the reason rather than reporting only an
unsupported or unverifiable install.

**Setup always runs.** For Yarn, keep your regular install step:

```sh
yarn install --immutable
```

The cloned node_modules/.yarn-state.yml describes the reused layout. Yarn refreshes its
transient install state and runs required builds; Harness does not copy .yarn/install-state.gz
between checkouts. Do not replace Yarn setup with an npm command or skip it just because
node_modules exists. This behavior was exercised with a real Yarn 4.18.1 monorepo fixture.

For npm, make installation conditional to retain disk savings, for example:

```sh
if [ ! -d node_modules ]; then
  npm ci
fi
npm run build
```

An unconditional `npm ci` removes the reused directory and installs again. Managed lifecycle
setup also receives `HARNESS_REUSED_FOLDERS`, a JSON array of paths reused during that operation.
The Run a PR locally preset can consume an existing snapshot, but its separately managed setup
does not seed a new snapshot or receive that variable. The Yarn install command and npm directory check above work for both creation flows.

Reuse is an optimization for controlled, reproducible setup scripts. Runtime probes inspect
the Node/package manager selected by the setup environment's PATH. Scripts that select a different runtime
internally, depend on changing external inputs, or generate dependencies from other source files
should leave node_modules reuse disabled. Changing dependencies inside a running workspace
does not update the snapshot. Setup failures and changed compatibility inputs never seed it.

One snapshot is retained at
`<managed-root>/projects/<project-name>/workspace-reuse/current`. A successful setup with new
inputs replaces it; existing clones remain independent. Archive preserves this snapshot.
After disabling dependency reuse, it can be removed while Harness is closed to reclaim its
remaining blocks. Removing settings is sufficient to roll back behavior; no DB migration is needed.

Check the workspace setup log for reused folders or fallback messages. Filesystem size tools
may count shared blocks more than once, so summing folder sizes does not measure physical savings.
