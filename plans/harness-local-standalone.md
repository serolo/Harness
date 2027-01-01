# HAR-3 · Standalone Harness Local

The development target is the macOS application in `apps/local`. Keep changes to the product on that path. The earlier [sidecar replacement plan](https://github.com/serolo/Harness/blob/02511fd4cc374679fae05ebb2eaec19ee8b3817d/plans/rust-sidecar-removal-plan.md) describes a separate synthetic application. Its incomplete parity work does not gate development of Local. This change makes no claim of production readiness or feature parity.

## Ownership and isolation

| Area | Active use | Historical boundary |
| --- | --- | --- |
| Launch and package | The root npm scripts use `scripts/dev.mjs` to reject flags and session overrides, build the locked Local debug app and open it only after success. `build/icon.png` supplies its icons. | No staging, preview Vite server, synthetic seed, SQLite binding or Node PTY in the active scripts. |
| UI and types | Local uses its own React components, Lucide, xterm with Fit, and a typed Tauri API. It inherits `tsconfig.base.json`. The root typecheck also covers `src/shared` and its tests. | The legacy renderer is outside the app bundle. A launcher test still imports `src/renderer/ipc/transport.ts` to verify the missing-transport guard. Keep that contract and `src/shared`. |
| Native | `apps/local/src-tauri/Cargo.toml` and its own lockfile build the app. The webview loads embedded assets. Only explicit agent starts need external CLIs. | No shared Cargo workspace, new permissions, runtime switches, storage changes or imports from the spike. The spike's Cargo manifest and lockfile remain independent. |
| Dependencies | The root manifest keeps the Local UI, build, test and lint tools. PostCSS keeps Autoprefixer. Local CSS uses no Tailwind directives. | Removed 33 direct declarations, including preview analytics, Git, SQLite, PTY, provider and renderer-only packages. The lockfile went from 729 to 404 entries including the root, with unchanged versions for all retained entries. Transitive packages can remain. |
| Research | No active step reads the old staging outputs. Local icons, dist, generated schemas and Cargo targets are ignored. | Keep `spikes/tauri-dev-shell`, `scripts/tauri-dev-shell*`, `scripts/runtime-parity`, the old sources, fixtures and reports for reference. Their scripts require the checkpoint dependency graph. Never substitute the current root install or update pinned baselines. |

## Test accounting

The checkpoint's default Vitest run passed 560 tests. Local keeps all 28 application tests, 51 shared tests and three launcher tests. Two additional tests cover the standalone build and failure path, for 84 active checks. The 478 preview-only tests belong to the following files under `spikes/tauri-dev-shell/src`.

| File | Checkpoint tests |
| --- | ---: |
| `transport.test.ts` | 275 |
| `transport.combinedDiff.test.ts` | 22 |
| `transport.runtime.test.ts` | 181 |

The separate SQLite capture, Node parity suite, legacy main and renderer tests and spike Cargo tests were outside the default 560. Keep their [reference instructions](https://github.com/serolo/Harness/blob/02511fd4cc374679fae05ebb2eaec19ee8b3817d/scripts/runtime-parity/README.md) with the checkpoint. Local's 40 Rust tests run separately. See the [active commands](../README.md#build-and-run). HAR-3 shipped without a tracked workflow. [Harness Local CI](../.github/workflows/harness-local.yml) now covers the active checks only. Independent review and any required remote checks still apply before merge.

## Retrieve the checkpoint or roll back for comparison

Use the [exact checkpoint](https://github.com/serolo/Harness/commit/02511fd4cc374679fae05ebb2eaec19ee8b3817d) from a clone containing its history. Fetch the history of `origin/tauri` first if needed. Export into an empty temporary directory so no current checkout, dependency tree, branch or profile is replaced.

```sh
set -e
checkpoint=02511fd4cc374679fae05ebb2eaec19ee8b3817d
git cat-file -e "$checkpoint^{commit}"
reference=$(mktemp -d)
git archive "$checkpoint" > "$reference/source.tar"
mkdir "$reference/source"
tar -xf "$reference/source.tar" -C "$reference/source"
cd "$reference/source"
npm ci --ignore-scripts
npm test
```

Use Node 22. The export restores the old launcher, manifests, test selection and evidence together. Run any additional historical checks from that directory only. Do not run an older Local bundle against an active user profile.
