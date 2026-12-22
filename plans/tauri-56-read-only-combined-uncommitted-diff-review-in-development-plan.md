# Tauri 56 — Read-only combined uncommitted diff review in Development

## Ticket / Feature

**Planning only. Implementation is blocked until independent security design review records GO.** Start from `serolo/Harness`, `codex/tauri-54-migration`, `245bd197631a08e729494a1cc2e70b1ae2639090`. Production Tauri remains **NO-GO**.

Let a developer select **Development → Changes → Combined**, inspect net changes from HEAD to the launcher-prepared working tree, open one file in Unified or Side-by-side view and refresh explicitly. Keep the current index-aware Changes workbench as the default. Label the new view **Uncommitted changes · HEAD to working tree** and make its read-only scope clear. Preserve All files, the separate Staged and Unstaged lists, panel expansion, keyboard navigation and accessible focus.

**Recommendation.** Proceed conditionally with two existing reads and a launch-time snapshot. The ordinary shell starts clean. Its unchanged checkout can show an empty comparison. A private launcher can prepare the existing tracked README edit before startup for a nonempty walkthrough. Terminal edits after handoff invalidate review. Live monitoring and arbitrary working copies stay out of scope.

### Electron reference and reuse decision

The following is established by source inspection at the checkpoint. Task 2 must produce executable evidence on this Mac before runtime edits.

| Source | Observed behavior | T56 decision |
| --- | --- | --- |
| Electron `src/main/ipc/register.ts:3509–3516,3829–3848`, `src/main/diff/index.ts:240–296,318–362,851–883`, `src/main/git/index.ts:1486–1548,1650–1699` | Validate the target branch. For uncommitted scope, diff HEAD against the working tree, retain tracked destinations in status, append untracked additions once. The list has `baseRef` and `headRef` equal to `HEAD`. Status counts can exceed net changes. | Compare ordered DTOs and lazy file responses with Electron on equivalent synthetic inputs. A staged edit undone in the working tree yields no net row. Adding the two area lists or their counts gives the wrong answer. |
| T31 `src/main/tauri/devShellDiff.ts:169–326,370–452`, `devShellDiffProjection.ts:17–126` in that directory | Standalone fixture has a branch menu, commit scopes, Git child processes, current-list selection, lazy previews and a restricted viewer. | Import compatible pure parsing, pending-file filtering, line counting and hunk helpers unchanged. Reuse the local viewer. Keep the fixture, worker, menu discovery and ref selection isolated. |
| T35 `scripts/tauri-dev-shell-workspace-review.mjs:80–215,283–347,415–465`, `scripts/tauri-workflow/tauri.mjs:490–530` | The launcher pins a linked checkout before PTY access. Only README is tracked, HEAD equals the index and only one exact unstaged edit is recognized. The existing comparison asserts equal indexes. | Use the ordinary owner, registration, manifest and serialized revalidation. Capture independent HEAD-to-tree observations before handoff. Keep the comparison seed unchanged. It cannot prove a partially staged case. |

Use only `diff:query` for the list and `diff:fileQuery` for the selected destination. Both require `workspaceId = dev-workspace`, `targetRef = main` and exactly `scope = { kind: 'uncommitted' }`. The launcher verifies the existing local `main` ref. It is a fixed DTO field, never a runtime Git argument or a request to merge. Only the file call adds `path`. Bind it to the current list. No ordinary `diff:menu` is needed because there is one target and scope. Reject `all`, commit scope, alternative refs, `diff:get`, `diff:file` and `diff:commits` in this path. Preserve the existing standalone fixture's menu.

### Boundaries

- Keep the current React renderer, typed error boundary, supervised Node sidecar and Node-owned SQLite. No schema migration, public IPC addition, preload edit, new native command, plugin, capability, CSP change, network, account, real or imported repository access. No renderer-supplied root, shell command, Git arguments, SQL or boot selector.
- The application cannot stage, unstage, commit, discard, edit, switch refs, comment, checkpoint or contact remotes. Synthetic fixture preparation may construct an initial HEAD, index and worktree before handoff. No application action may mutate them. No new public launch mode or test flag.
- Preserve the approved T55 behavior and all previous fixtures, two jobs including reservations, eight tabs, independent irreversible seed claims, session isolation, explicit Resume and exclusive missing-session recovery. Browser and Claude in Chrome remain deferred. No merge of `main`, root `src-tauri`, production packaging or release work.

## Affected Files

Paths and anchors refer to `245bd19`. Below, `N` means `src/main/tauri`, `S` means `spikes/tauri-dev-shell`, `R` means `spikes/tauri-dev-shell/src-tauri/src` and `UI` means `src/renderer/features/diff`.

### Read before implementing

- Root and nearest `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`, `S/AGENTS.md:27–63,75–94` and `UI/AGENTS.md:1–25,60–70`. Follow the [migration roadmap](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green) and [route backlog](../docs/tauri-route-parity.md#remaining-development-work).
- [T31 evidence](../reports/tauri-31-offline-git-changes-and-diff-review-implementation-report.md), [T35 evidence](../reports/tauri-35-files-and-git-changes-parity-implementation-report.md), [T55 plan](tauri-55-offline-concurrent-fork-first-sends-and-independent-seed-consumption-plan.md), [T55 closure](../reports/tauri-55-offline-concurrent-fork-first-sends-and-independent-seed-consumption-implementation-report.md) and its independent review. Local setup notes are optional. Regenerate evidence without old caches or archives.
- Frozen `src/shared/ipc.ts:346–362`, `src/shared/review.ts:19–52,127–146`, `src/preload/index.ts` and `src/renderer/ipc/index.ts`. Inspect the Electron references above and `src/main/ipc/register.diff.test.ts:85–160`, `N/devShellDiff.test.ts:108–158`, `N/devShellWorkspaceReview.test.ts:142–206,415–615`. Read every edit target before changing it.

### Modify after design approval

| Owner | Existing files and anchors | Responsibility |
| --- | --- | --- |
| Launcher | `scripts/tauri-dev-shell-workspace-review.mjs:19–55,125–215,230–347,415–465`, `scripts/tauri-dev-shell.mjs:1308–1360,2948–2982,3194–3205` only if handoff wiring requires it | Bounded capture and private proof data. Preserve existing smoke instrumentation anchors. |
| Node | `N/devShellWorkspaceReview.ts:41–54,208–238,299–434`, `N/devShellSidecar.ts:1604–1614,2035–2056` | Ordinary route dispatch and a separate combined selection. Reuse `N/devShellWorkspace.ts:693–746` without adding database ownership. |
| Rust | `R/workspace_review.rs:106–239,300–553`, `R/supervisor.rs:1163–1240,1929–2019`, `R/broker.rs:367–445` and module registration if required | Verify the pinned result and owner, reserve and retire independent tickets. Preserve standalone routing at `broker.rs:453–504`. |
| Transport and UI | `S/src/transport.ts:207–245,1314–1350,1937–2041`, `UI/DisposableWorkspaceReview.tsx:111–222` | Narrow ordinary calls before asynchronous discovery. Keep separate authority across views. Reuse `UI/FixtureDiffReview.tsx:77–151` and `DiffView.tsx:294–311` as presentation patterns. |
| Proof and lead | `scripts/tauri-route-inventory.mjs:28–33` and its test at lines 46–55, `vitest.config.ts:43–72`, T49–55 provenance consumers in Task 6 | Split the scope labels, register tests, maintain historical verification and regenerate `reports/tauri-route-inventory.md`. Update `docs/tauri-route-parity.md`, `S/README.md` and both nested guides. |

### Create

- `scripts/tauri-dev-shell-combined-diff.mjs` for launcher capture, `N/devShellCombinedDiff.ts` for bounded projection, `R/combined_diff.rs` for the combined ledger and independent reply checks, `UI/CombinedDiffReview.tsx` and `UI/useCombinedDiff.ts` for the fixed view.
- Test author owns `src/main/ipc/register.combinedDiff.test.ts`, `N/devShellCombinedDiff.test.ts`, `UI/CombinedDiffReview.test.tsx`, `S/src/transport.combinedDiff.test.ts`, `R/combined_diff_tests.rs`, `scripts/tauri-dev-shell-combined-diff.test.ts` and the new smoke and provenance tests. Register native tests through the Rust owner. Keep test fixtures separate from ordinary resources.
- `scripts/tauri-dev-shell-combined-diff-{provenance,smoke}.mjs`, a separate T56 provenance manifest, and fixed private driver files `scripts/tauri-workflow/combined-diff.{js,rs}`. Use `reports/tauri-56-read-only-combined-uncommitted-diff-review-in-development-{implementation-report,review}.md` for results and review.

## Ordered Tasks

### 1. Reproduce entry and obtain a design decision

Before edits, use the Mac mini procedure below. Run the [T55 source measurement](tauri-55-offline-concurrent-fork-first-sends-and-independent-seed-consumption-plan.md#ordered-tasks) verbatim. Expect 1,581 inputs, SHA-256 `dd7f9309d74256508bcf2fb288d8cf090697005e3e05e2f2ab96bd257a2fe139`. Preserve catalog `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9` and baseline `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff`. Record entry hashes for all historical baselines, inventory, frozen files, capabilities, configuration and proof inputs. Make a verified, owner-only archive of all preimages and untracked paths outside measured inputs. Preserve unrelated files.

Validate with the preflight below, `npm run build`, `bash ci/harness-gates.sh` and the T55 gate's seven T49–55 parity commands plus T31–33 parity. Save separate stdout, stderr and status for each command. T55 receipt SHA-256 must be `1841de11d0e6e2f513287fb1151f8952c02e88eba1daa3c315199122bb777135`. Stop on drift or missing dependencies.

**Independent security design gate.** Before any implementation or new tests, a reviewer independent of the authors must record a named GO or NO-GO against the entry digest. Review the two routes, checkout and marker ownership, pre-PTY Git collection, private variant separation, frame budgets, descriptor races, revocation across reads and chat, source provenance and cleanup. Record exactly which seed shapes are approved. If a new variant would widen T35 or T55 authority, require runtime Git, weaken a pin or exceed a bound, stop and revise the design. Prior approvals do not transfer.

### 2. Prove Electron behavior and failing controls

After GO, a separate test author uses real temporary synthetic Git checkouts, registered handlers, GitService and DiffService. Compare separate equivalent seeds, avoiding shared mutable state. The mock registration test alone cannot establish Git behavior. Include the matrix below and record expected DTOs before writing T56 logic. Compare the complete ordered file metadata, old and new text, hunk coordinates and lines. Disable live watching in the reference as in `N/devShellDiff.test.ts:119–158`. Preserve Electron behavior, including its difference from the narrower Tauri selection policy.

Validate with `node scripts/vitest-electron.mjs run src/main/ipc/register.diff.test.ts src/main/ipc/register.combinedDiff.test.ts src/main/diff/index.test.ts src/main/tauri/devShellDiff.test.ts`. Require green reference tests and focused red controls at the existing ordinary broker, transport and renderer for the missing feature. A build or import failure does not count.

### 3. Capture a finite checkout before the terminal starts

Mirror T35 capture, sandboxed Git observations and `scripts/tauri-workflow/tauri.mjs:490–530`. Preserve unflagged clean startup and the exact launcher-provided README edit. Use separate private synthetic launches for richer states. Keep the original README in place. Use one small, predetermined group of root-level, simple filenames per launch. Start from tracked examples whose old and new content can be distinguished and include one file where HEAD, index and working tree all differ. Each recipe fixes all paths and expected HEAD, index, worktree and untracked entries before sealing. Keep sample constructors and fault injection outside ordinary assets. The launcher alone chooses the recipe. Prove the same runtime capture, projection, broker and renderer are exercised. Never patch a validator to accept a sample, supply canned replies or silently grant arbitrary extra files.

Pin the original workspace, registration, branch, HEAD, both indexes, refs, control and parent identities, membership and contents. Validate before and after observation. Run only existing sandboxed, fixed-argument local Git reads before PTY access, with no hooks, external diff, text conversion, credentials, prompts, network or optional index writes. Capture independent HEAD diff names and stats, pending status, old blobs, destination bytes and bounded patch data. Reject mismatches between sources. Keep compact hashes and lengths in the sealed marker. If needed use a separately pinned bounded private data file under launcher control, with no renderer paths or new write grant. Bind each result to the original marker. Never reseal on refresh or restart.

Keep the original T35 validator as the only path to the legacy grants. For richer synthetic shapes, use an independently tagged, closed combined-only proof with its own exact manifest checks inside the same registration and ownership boundary. Deny mixed or missing proof types and reject attempts to select the richer shapes through ordinary inputs. A private driver may construct a checkout before launch, but must never replace the runtime validator, ticket implementation or projection. Do not generalize README-only Files, index-aware Git or chat permission from the combined list. A proof with extra files must keep those routes denied where their original conditions fail. Revalidate through the existing serialized owner before and after every read. No Git or unrestricted enumeration at request time. Retain original limits of 16 KiB marker, 128 entries, 64 KiB per file or preview side, 1 MiB snapshot, 128 KiB patch, 64 rows, 256 hunks, 10 s deadline and 1 MiB minus 4 KiB for the escaped response. Enforce any smaller existing limit first. Bound the total before allocating. Never truncate into apparent success.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-combined-diff.test.ts scripts/tauri-dev-shell.test.ts src/main/tauri/devShellWorkspaceReview.test.ts src/main/tauri/devShellCombinedDiff.test.ts`. Compare original and exit manifests, including metadata and index bytes.

### 4. Carry two reads across the existing boundary

Mirror `N/devShellWorkspaceReview.ts:380–434` and `R/workspace_review.rs:445–553` with a **third independent selection domain**. Implement the two frozen DTOs through ordinary transport, broker, supervisor and Node. Snapshot only own enumerable data properties before any await. Require exact nested keys, strings, positive private IDs, known change kinds and bounded arrays. Validate at each hop, including the response. Strip private ownership metadata before delivery. Keep private request ordering and authenticated framing. Never turn on the standalone review grant to satisfy an ordinary call.

1. Bind the list to the current main window, document feed, sidecar generation, registration, original checkout digest, request and list sequence. Retire the previous combined list and outstanding preview on refresh admission, even on saturation, rejection or cancellation. Keep Files, area review and chat tickets independent.
2. Each preview must match the latest accepted list, destination, scope and target. Carry the listing identity privately across the asynchronous handoff. Bind the latest selection sequence separately, including repeated selections of the same path. Node derives any rename source internally. Verify old and new data, hunk bounds and exact response identity independently in Rust before releasing content. Never trust echoed renderer fields or a hash supplied by the same reply.
3. Drop duplicate, reordered or superseded successes and failures. Clear stale content on owner loss, workspace switch, navigation, reload, archive, checkout change, timeout or exit. After session loss only a fresh list from explicit Refresh may initiate the allowed replacement. Preview cannot restart a process or replay a read. Reuse the original seal. Identity or content drift requires relaunch.
4. Keep errors typed, fixed and free of Git output, absolute paths, content and credentials. Refuse unsafe paths before access. Require descriptor checks against the original parent, no links through any component, owned regular files, single link, nonblocking reads and matching path and descriptor identity before and after. Apply both launcher and request checks.

Validate with `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml workspace_review` and repeat with `combined_diff`. Run `node scripts/vitest-electron.mjs run src/main/tauri/devShellCombinedDiff.test.ts src/main/tauri/devShellSidecar.test.ts spikes/tauri-dev-shell/src/transport*.test.ts`. Verify both filtered native runs execute tests. Include loss between admission and delivery and forged content with plausible metadata.

### 5. Present a combined view in the current renderer

Mirror `UI/DisposableWorkspaceReview.tsx:155–222` for panel mounting and `UI/useFixtureDiff.ts:15–95` for late-result suppression. Keep existing **Changes** and **All files** behavior. Add an explicit **Combined** choice in the existing review panel. Mount it only for the eligible workspace. Use the existing typed client, file tree and `DiffView` with `restricted` and local Monaco. Avoid fixture hooks that request a menu or default to all changes.

A deliberate selection of Combined loads the list. Selecting one row lazily fetches that destination. Clear previous content synchronously on selection, Refresh and unmount. Keep loading, unavailable, interrupted, empty and resolved states distinct. An empty result says **No net changes from HEAD**. It says nothing about the index being clean. Show **Refresh** after session loss, and a relaunch instruction for permanent revocation where distinguishable. Never auto-retry. Preserve accessible labels, focus, keyboard operation, compact inline layout at narrow widths and actual two-column rendering when wide. Omit editing, live subscriptions, external navigation, large-file overrides and mutation controls.

Validate with `node scripts/vitest-electron.mjs run src/renderer/features/diff/*.test.tsx spikes/tauri-dev-shell/src/transport*.test.ts`. Assert exact calls, unsupported-route refusals, local switching without extra reads, empty and denied states and no transient stale content.

### 6. Preserve historical proof inputs and classify the routes

Inventory pinned files before edits and seal after integration. T55 authenticates 235 live inputs, including transport, broker, supervisor, sidecar and test registration. Keep the T55 verifier and manifest byte-identical. Their SHA-256 values are `b6c88f6d63e131103639c09c8d3710d41edacb8b05a8dfc789e12adedaace058` and `2db225ada15c77d35d79b041ca957f62ca3f0bde61c7343b9e5eede25c1dd464` respectively. Keep the independent T31–33 pins, helpers, fixture sources, Electron implementation, dependency locks and `scripts/tauri-workflow/rust-evidence.mjs` intact. Inspect `scripts/tauri-dev-shell-git-staging-parity.mjs:116–149,303–309` before assigning edits.

- Mirror `scripts/tauri-dev-shell-ordinary-fork-first-pair-provenance.mjs:41–104`. Authenticate every live input of the successor, including new decision code, driver, tests and changed consumers. Apply reviewed reverse edits only to measured bytes in memory. Check reconstructed bytes against the exact checkpoint. Supply the old verifier only its 235 inputs, verifier and manifest. No fallback to disk, execution of reconstructed source, new expected historical hashes or regenerated recordings.
- Redirect the seven T49–55 parity runners and affected tests only at the verifier boundary. In `scripts/tauri-dev-shell-ordinary-fork-first-pair-parity.test.ts:350–394` independently reverse T56 changes before applying the T55 reconstruction checks. Preserve historical runtime extraction and all older assertions. Demand all eight predecessor pins and identical T49–55 receipts. Corrupt live, predecessor, manifest, verifier, selection and package witnesses independently. Each must fail. Require independent proof review before sealing.
- In the inventory, keep `diff:menu` fixture-only and classify `diff:query` and `diff:fileQuery` for the two restricted modes. Assert both exact scopes in `scripts/tauri-route-inventory.test.ts`. Run `node scripts/tauri-route-inventory.mjs --write` and review only that expected scope change. Pin the new inventory separately. Retain 64/214 commands, 7/24 events and 6/11 streams. Do not change the catalog, reviewed outcomes or baseline.

Validate with `node scripts/tauri-route-inventory.mjs --check` and `node scripts/vitest-electron.mjs run scripts/tauri-route-inventory.test.ts scripts/tauri-dev-shell-combined-diff-provenance.test.ts scripts/tauri-dev-shell-*-parity.test.ts`. Check discovery against disk. Rust Anything proves the historical decisions it exercises. The T56 projection and ownership paths still require direct tests and Electron comparison.

### 7. Demonstrate the feature, including its failure boundaries

Use `scripts/tauri-dev-shell-offline-github-smoke.mjs:206–304` for an isolated arm64 debug package and `R/diff_smoke.js` for visible WebView checks. Keep test actions, barriers, destructive fixture perturbations and copied databases outside ordinary assets. Require fresh roots and fixed seeds per case. Authenticate the same supervisor, grants, broker, renderer and Node paths as Development. No shortcut that changes validation, renderer results, timeout or success predicates. Require the complete expected case list with individual outcomes. A missing case fails the package.

| Direct evidence | Pass condition |
| --- | --- |
| Clean, exact README edit, staged only, unstaged only, disjoint staged and unstaged files | Resolved list and selected bytes match Electron. A clean list has no file authority. No committed-only change appears. |
| Partially staged file with separate edits, overlapping edits and staged change undone by working tree | One net row per changed destination. Compare HEAD with final bytes, never concatenate hunks. Cancellation yields zero net rows with a nonempty status. Show the distinction from area review on a supported seed. |
| Tracked addition and deletion, rename with and without edits, untracked text and empty file | Match paths, rename source, order, counts, old and new sides and parsed hunks. Absent side is empty. Synthesize added hunks for untracked text without a patch. No duplicate path or direct old-path request. |
| Binary, invalid UTF-8, boundary and over-limit sides, rows, patches, hunks, escaped frames and marker | Deny unsafe previews without leaking content. Verify exact boundaries and one over. Reject a seed that exceeds capture limits before launch. Test oversized HEAD-side refusal separately. A refusal never becomes clean or partial success. |
| Absolute, traversal, Git internals, hidden, NUL, alternate separator, case and normalization aliases, unknown destinations, symlinks, hard links, FIFO and parent replacement | No external or unlisted reads. Probe both capture and post-list races, including restoration of the original name. Use only disposable sentinels. |
| Forged scope or ref, other workspace, imported or fixture mode, duplicate fields, stale tickets, same-path races, failed Refresh and delayed completion | Reject outside the exact grant. A previous selection cannot produce a preview. No cross-window, cross-feed or cross-domain authority. |
| Checkout, registration, marker, ref, config or index replacement, archive and restore | Invalidate original authority, including across restart. Refresh cannot establish a replacement. Unrelated privileges stay within their prior boundaries. |
| Sidecar killed during list and preview, interrupted Refresh, reload and shutdown | Observe interruption, no replay or implicit restart by preview. Explicit list on an intact seal can recover within the existing restart budget. Prior responses remain unusable. Verify process exit and private cleanup. |
| Both layouts, pane switch, concurrent chat and lifecycle | Prove painted content and column positions on a visible WebView. Test both orders of two fork first Sends while reading and refreshing. Check independent Stop, explicit Resume, no third job, no ninth tab, no seed replay or session mixing. A review failure cannot consume a seed or restart a turn. |

Use real registered Electron comparisons for supported rows and end-to-end WebView assertions for the admitted clean and changed cases, including partial staging, additions, deletions, renames, layouts and recovery. Use owner-level probes for conditions rejected before UI access. Record the layer of each observation. No parity credit for mocks alone. Compare before/after checkout, both indexes, refs, registration, copied profile and database state at quiescent barriers. Isolate expected chat writes from read-only runs. Check process ledgers, locks, temp roots and ordinary stage restoration, even on abort. Retain only owner-private, content-free evidence and hashes.

Validate with `npm run tauri:dev` on a fresh unflagged profile and `node scripts/tauri-dev-shell-combined-diff-smoke.mjs` after quitting it. Record the actual manual walkthrough and each private result separately. Preserve the T55 ordinary walkthrough in both admission orders. On a hidden WebView follow `S/AGENTS.md:89–94` without waiving visibility checks. The T44 comparison remains a regression gate and does not exercise the new panel.

## Execution Strategy

High complexity across Git, filesystem, IPC, process ownership and UI. Use an evaluator-optimizer workflow with independent security and technical review. Prefer a team when enabled and available, otherwise use parallel subagents. The lead owns entry, task ordering, integration, Vitest registration, inventory, docs, gates and reports.

- A separate design reviewer owns the pre-implementation decision. A test author owns the executable reference, independent expectations, regression tests and fault cases. Freeze the launch evidence format, DTOs, invalidation rules and test matrix before splitting runtime work.
- After the reference and red controls, one coder owns launcher and Node, one owns Rust, and one owns transport and renderer. The proof coder owns successor provenance, historical consumer wiring and private package drivers. The test author owns assertions and corruption tests. Assign shared-file edits to one owner only. The lead integrates at each validation point.
- Independent code reviewers check Git isolation, process supervision, packaging, private IPC, renderer lifecycle and proof provenance. A verifier who authored no code or tests reproduces the evidence on the exact candidate. Named human approval is separate.

## Execution Bounds

30 minutes or 40 tool calls per pass, whichever comes first. Checkpoint the measured source, changed files, private logs, session, blockers and next command. Monitor one owned long-running serial gate across checkpoints. Stop after 10 minutes without a verified finding or two failures of the same required dependency. Record the precise blocker and smallest safe remedy. Retain failed attempts. Resume only after rechecking the source, protected inputs and prior evidence. Rerun affected checks after any change.

## Validation Gate

### Mac mini preflight and toolchain

Run from the repository root in a fresh Bash session on an unlocked native arm64 desktop. Keep the inherited umask. Use the existing checksum-verified Rust Anything 6.1.0 installation, Node 22.12.0 arm64 ABI 127 sidecar and Rust/Cargo 1.100.0. See [reproduction instructions](../spikes/tauri-dev-shell/README.md#reproduce-the-comparison). Confirm pinned artifacts before use. Do not replace missing history, credentials or caches with weaker substitutes.

```bash
source "$HOME/.nvm/nvm.sh"
nvm use 22
source "$HOME/.cargo/env"
set -eo pipefail
test -z "${SKIP_GATES:-}"
test "$(uname -m)" = arm64
test "$(git branch --show-current)" = codex/tauri-54-migration
test "$(git rev-parse HEAD)" = 245bd197631a08e729494a1cc2e70b1ae2639090
git cat-file -e 'af35da7ce309b90cf3a092aad5413fe372baca92^{commit}'
git status --short --untracked-files=all
test ! -e src-tauri
xcode-select -p
test "$(xcode-select -p)" = /Library/Developer/CommandLineTools
test "$(/usr/bin/git --version)" = 'git version 2.39.5 (Apple Git-154)'
export PATH="/Applications/Xcode.app/Contents/Developer/usr/libexec/git-core:$PATH"
test "$(git --version)" = 'git version 2.50.1 (Apple Git-155)'
export CARGO_NET_OFFLINE=true
scratch=$(mktemp -d /private/tmp/harness-t56.XXXXXX)
export TMPDIR="$scratch/"
node --version
npm --version
rustc --version
cargo --version
```

Record the original developer directory first. Standalone Command Line Tools must supply `/usr/bin/git` for the restricted checkout, project-folder and registration tests. Ordinary PATH lookups need Xcode Git for the recovery tests. The strict comparator clears overrides and its T33 runner executes `/usr/bin/git` directly. PATH and `DEVELOPER_DIR` alone cannot satisfy the pinned receipt.

**Only for the strict block**, obtain administrator authorization for temporary selection and restoration. Enter with `sudo /usr/bin/xcode-select --switch /Applications/Xcode.app/Contents/Developer`. Restore with `sudo /usr/bin/xcode-select --switch /Library/Developer/CommandLineTools` on this host immediately afterwards, including error, timeout or cancellation. Use an external supervisor or operator to guarantee restoration independent of the test shell. Never run builds or tests as administrator. If selection differs at entry, record it and agree on restoration with the administrator before changes. Verify both versions again after restoration. Never edit the pin, bypass the sandbox, change lock settings or claim hidden-window evidence.

### Serial commands

The following expands the T55 gate and adds the focused T56 tests and package. Execute in order, using the same private evidence directory across blocks. Capture each command's exit, time and separate stdout and stderr, including the loop iterations. Compare T49–55 receipts byte for byte with entry. Remeasure before and after each step. Verify the expected inventory change separately. Preserve the stage restoration trap until the final exit. Only proceed on zero exit and verified evidence. Run the ordinary walkthrough separately, with the launcher fully stopped before packaging.

```bash
set -e
test -z "${SKIP_GATES:-}"
export CARGO_NET_OFFLINE=true
evidence=$(mktemp -d "${TMPDIR:-/tmp}/harness-t56-gate.XXXXXX")
printf 'Private evidence %s\n' "$evidence"
cargo test --locked --offline --target-dir "$evidence/target" --manifest-path spikes/tauri-dev-shell/ordinary-fork-first-pair-rs/Cargo.toml
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
restore_stage() {
  result=$?
  trap - EXIT
  npm run tauri:dev:stage || exit 1
  exit "$result"
}
trap restore_stage EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/harness/supervisor.forkFirstPair.test.ts src/main/harness/supervisor.test.ts src/main/harness/supervisor.mixed.test.ts src/main/harness/supervisor.forkPair.test.ts src/main/harness/supervisor.forkFirst.test.ts src/main/harness/supervisor.forkFirstEstablished.test.ts src/main/ipc/register.tasks.test.ts src/main/db/repos/chatContexts.test.ts src/main/db/repos/turns.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-*-parity.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
node scripts/vitest-electron.mjs run src/main/ipc/register.diff.test.ts src/main/ipc/register.combinedDiff.test.ts src/main/diff/index.test.ts src/main/tauri/devShellDiff*.test.ts src/main/tauri/devShellGitWorkbench*.test.ts src/main/tauri/devShellCombinedDiff.test.ts src/renderer/features/diff/*.test.tsx spikes/tauri-dev-shell/src/transport.combinedDiff.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-combined-diff.test.ts scripts/tauri-dev-shell-combined-diff-provenance.test.ts scripts/tauri-dev-shell-combined-diff-smoke.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-ordinary-fork-first-pair-parity.mjs > "$evidence/first.json"
node scripts/tauri-dev-shell-ordinary-fork-first-pair-parity.mjs > "$evidence/second.json"
cmp "$evidence/first.json" "$evidence/second.json"
shasum -a 256 "$evidence/first.json" "$evidence/second.json"
node scripts/tauri-dev-shell-ordinary-fork-first-established-parity.mjs
node scripts/tauri-dev-shell-ordinary-fork-first-parity.mjs
node scripts/tauri-dev-shell-ordinary-fork-pair-parity.mjs
node scripts/tauri-dev-shell-ordinary-mixed-parity.mjs
node scripts/tauri-dev-shell-ordinary-concurrency-parity.mjs
node scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs
node scripts/tauri-dev-shell-ordinary-fork-parity.mjs
node scripts/tauri-dev-shell-ordinary-clear-parity.mjs
node scripts/tauri-dev-shell-ordinary-tabs-parity.mjs
node scripts/tauri-dev-shell-ordinary-resume-parity.mjs
for suite in offline-integrations offline-environment offline-agents ordinary-registration project-folder ordinary-chat github-picker analytics
do
  node "scripts/tauri-dev-shell-${suite}-parity.mjs"
done
npm run tauri:dev:knowledge:parity
npm run tauri:dev:knowledge:parity -- --approval
for suite in chat chat:edit chat:actions chat:stream chat:resume chat:fork-stream diff git-workbench git-staging
do
  npm run "tauri:dev:${suite}:parity"
  npm run "tauri:dev:${suite}:smoke"
done
node scripts/tauri-dev-shell-combined-diff-smoke.mjs
node scripts/tauri-dev-shell-ordinary-fork-first-pair-smoke.mjs
node scripts/tauri-dev-shell-ordinary-fork-first-established-smoke.mjs
node scripts/tauri-dev-shell-ordinary-fork-first-smoke.mjs
node scripts/tauri-dev-shell-ordinary-fork-pair-smoke.mjs
node scripts/tauri-dev-shell-ordinary-mixed-smoke.mjs
node scripts/tauri-dev-shell-ordinary-concurrency-smoke.mjs
node scripts/tauri-dev-shell-ordinary-fork-execution-smoke.mjs
node scripts/tauri-dev-shell-ordinary-fork-smoke.mjs
node scripts/tauri-dev-shell-ordinary-clear-smoke.mjs
node scripts/tauri-dev-shell-ordinary-tabs-smoke.mjs
node scripts/tauri-dev-shell-ordinary-resume-smoke.mjs
for suite in offline-integrations offline-environment offline-agents ordinary-registration project-folder ordinary-chat offline-github
do
  node "scripts/tauri-dev-shell-${suite}-smoke.mjs"
done
npm run tauri:dev:smoke
npm run tauri:dev:workspace:smoke
npm run tauri:dev:project:smoke
npm run tauri:dev:settings:smoke
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:stage
npm run tauri:compare
```

Pause for the authorized Xcode switch. Run the strict comparison alone.

```bash
test "$(/usr/bin/git --version)" = 'git version 2.50.1 (Apple Git-155)'
npm run tauri:compare -- --with-rust
```

Restore Command Line Tools before continuing, even if the strict step fails. On success finish with the following checks.

```bash
test "$(xcode-select -p)" = /Library/Developer/CommandLineTools
test "$(/usr/bin/git --version)" = 'git version 2.39.5 (Apple Git-154)'
test "$(git --version)" = 'git version 2.50.1 (Apple Git-155)'
node scripts/tauri-route-inventory.mjs --check
npm run build
bash ci/harness-gates.sh
git diff --check
shasum -a 256 scripts/tauri-workflow/baseline*.json reports/tauri-route-inventory.md spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Check all skips and advisory findings. Inspect both JSON reports against the 20 ordered baseline rows, exact candidate digest, catalog, new inventory digest, offline operation, simultaneous readiness and cleanup. Require 19 unchanged, only `clean.toolbar` as the deferred Browser gap and zero regressions in each. Strict Git evidence must still report 44 matches and 58 Git cases. Confirm the default staged Node, no running app or sidecar and no private material in the proposed change set.

## Rollback and sign-off

On failure stop only owned processes and restore the toolchain and ordinary staging. Discard owned disposable state after checking ownership. Keep private logs and verified rollback copies out of source control. Restore only recorded T56 modifications whose current hashes still equal the candidate, and remove only unchanged T56 additions. Preserve unrelated edits and prior documents. Never restore spent seeds or recycle profiles. Recheck T55 source, historical pins, prior route inventory, ordinary denial of the two diff calls, standalone T31 behavior, T55 native proof and both comparisons before accepting rollback.

For `/verify`, record reference outputs, test names, private evidence hashes, the full native case list, failures and recovery, cleanup, gate results and limitations. Follow with `/harness-review`. Require a named independent technical PASS reproducing the candidate measurement, old proof chain, Electron comparisons, direct WebView behavior, recovery and cleanup. Obtain a separate named human security decision on that exact candidate explicitly covering pre-terminal capture, both ordinary read grants, file confinement and revocation. A prior phase's sign-off cannot authorize T56.

## Acceptance Criteria

- [ ] Entry matches `245bd19`. Independent design GO was recorded before implementation. Real Electron reference and red controls preceded runtime changes.
- [ ] Clean and changed Development review, including all listed matrix cases, has layer-specific evidence. Existing area views, restricted Monaco, explicit Refresh, stale-result denial and deterministic cleanup are verified.
- [ ] All T55 behavior, prior proof inputs and receipts, synthetic and SQLite ownership boundaries, renderer isolation, Electron, frozen contracts and native permissions are preserved. No runtime Git for combined reads or new write surface.
- [ ] All blocking gates pass on one measured candidate. Both comparisons preserve the approved baseline. The independent technical PASS and separate named human security approval are recorded.
- [ ] No automatic merge, production shell or new live repository access. Browser and Claude in Chrome remain deferred. Production Tauri remains **NO-GO**.
