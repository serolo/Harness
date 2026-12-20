# Plan for Tauri 19 offline Knowledge Search

## Ticket and scope

Enable the existing **Knowledge** panel for the seeded project in the disposable Tauri shell.
With `npm run tauri:dev -- --fixture-knowledge`, a user can browse a small synthetic wiki,
search it offline, see ranked results and snippets from Rust, and open a matching page. Use Rust
Anything to compare the Rust ranking and snippet kernel with the existing TypeScript behavior.
Keep the supervised Node sidecar for fixture ownership, project authorization, compatibility
preparation, Settings, and response projection. **Production Tauri remains NO-GO.**

This phase is read-only. Its corpus is authored synthetic data embedded in the development
sidecar. The panel is enabled by the explicit launcher grant with Basic search and the existing
project result-limit setting. Wiki writes, Git-backed wiki initialization, proposal review,
history, remote links, imports, agent retrieval, QMD, reranking, models, embeddings, and access
to real repositories or profiles are outside the phase. The packaged proof targets native
macOS arm64. The [migration roadmap](tauri-migration-plan.md) supplies the architecture and the
[Settings audit](../reports/tauri-settings-parity-audit.md) identifies the feature gap. Use
[Tauri 18 evidence](../reports/tauri-18-disposable-project-actions-implementation-report.md) as
the precedent for a launcher grant and packaged verification.

## Affected files

### Read before implementing

- `src/main/knowledge/index.ts:71`, `:619`, `:664`, and `:745` cover the stop words, canonical
  page selection, and Basic search executed by the visible panel. `src/main/knowledge/index.test.ts:90`
  covers the existing service. `src/main/knowledge/gateway.ts:382` is the distinct agent-retrieval
  algorithm and stays outside the port.
- `src/shared/ipc.ts:602`, `src/shared/knowledge.ts:7`, and `src/main/ipc/register.ts:4615`
  define the frozen Knowledge routes, DTOs, and Electron behavior.
- `src/renderer/features/tasks/TasksPanel.tsx:563`, `:673`, `:905`, and `:1116` cover panel boot,
  the debounced query, and the shared result list. `src/renderer/app/AppLayout.tsx:695` is the
  existing toolbar entry. `src/renderer/features/settings/SettingsPanel.tsx:1459` describes the
  disposable Knowledge state. `src/main/tauri/devShellSettings.ts:80` and
  `spikes/tauri-dev-shell/src-tauri/src/settings_boundary.rs:103` cover the writable result limit.
- `scripts/tauri-dev-shell.mjs:151`, `:478`, and `:2022`, `src/main/tauri/devShellSidecar.ts:405`
  and `:1011`, and `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs:443` and `:1571` cover
  opt-in admission and the authenticated bootstrap. `spikes/tauri-dev-shell/src/transport.ts:306`
  and `spikes/tauri-dev-shell/src-tauri/src/broker.rs:226` cover capability discovery and dispatch.
- `scripts/tauri-dev-shell-stage.mjs:26`, `:218`, `:298`, `:499`, and `:620` cover pinned Node,
  native inputs, bundle externals, and stage reuse. `scripts/tauri-dev-shell-fixture-runs-smoke.mjs`
  and `spikes/tauri-dev-shell/src-tauri/src/fixture_runs_smoke.js` are the native proof pattern.
- Read the root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`,
  `src/main/knowledge/AGENTS.md`, `src/renderer/app/AGENTS.md`, and
  `spikes/tauri-dev-shell/AGENTS.md` before editing their areas.

### Modify

- Extract the Basic kernel from `src/main/knowledge/index.ts` and extend its tests. Preserve the
  Electron handler, preload, existing Knowledge contracts, and agent gateway.
- Extend the disposable launcher, stage builder, authenticated sidecar, Rust broker and
  supervisor, renderer transport, existing Knowledge panel and Settings notice. Update focused
  tests, npm scripts, the route parity map, and the nearest development-shell documentation.

### Create

- `src/main/knowledge/basicSearch.ts` and its tests for the extracted reference helpers.
  `src/main/knowledge/basicSearchReplay.ts` exports the single batch function for Rust Anything.
- `spikes/tauri-dev-shell/knowledge-search-rs/` for the Rust Anything N-API bridge, Rust kernel,
  locked dependencies, and reviewed synthetic parity inputs. Keep the generated binary and
  recorder working files in ignored build output.
- `src/main/tauri/devShellKnowledge.ts` and its tests for corpus projection and the scoped service.
- `scripts/tauri-dev-shell-knowledge-parity.mjs`, `scripts/tauri-dev-shell-knowledge-smoke.mjs`,
  and the packaged renderer driver. Write
  `reports/tauri-19-offline-knowledge-search-implementation-report.md` after verification.

## Ordered tasks

### Task 1 — Freeze the visible Knowledge panel's TypeScript behavior

- Extract the existing Basic branch into pure TypeScript helpers that Electron actually calls.
  Keep the zero-token return before page enumeration and preserve the sequential canonical page
  reads, metadata order, result limits, QMD fallback, retrieval status, and existing consumer
  behavior. Have the replay batch function compose those helpers over synthetic in-memory inputs.
  Compare the extracted service path against pre-extraction synthetic expectations. The offline
  Tauri service shares the same input preparation.
- Use a private structured bridge input with query tokens and a bounded ordered list of
  candidates. Each candidate has the lowercase haystack, the whitespace-compacted original body,
  and a stable path tie rank. Keep ECMAScript lowercasing, ASCII `\W+` tokenization, stop words,
  whitespace compaction, and `path.localeCompare` tie preparation in Node. Retain input order
  when the comparator returns equality. Record the Node/ICU version and locale for replay.
- Let the kernel own substring matching, duplicate-token scoring, earliest-match offset,
  score and tie ordering, result limits, and snippet slicing. Pass text used for indexing or
  slicing as UTF-16 units across the bridge. Return candidate indices, scores, and snippet units.
  Preserve the current offset from the full metadata-plus-body haystack applied to the compacted
  body, including empty snippets and slices ending inside a surrogate pair. The renderer's
  existing ranking DTO is produced separately by the Node adapter.
- **Validate** with `node scripts/vitest-electron.mjs run src/main/knowledge/index.test.ts src/main/knowledge/basicSearch.test.ts src/main/knowledge/gateway.test.ts`.

### Task 2 — Verify the Rust kernel with Rust Anything

- Use the CLI only in an isolated copy of the repository with synthetic inputs and a scrubbed
  environment. Pin Rust Anything to upstream release `v6.1.0`, verify the installed version, and
  record the upstream source revision, dependency lock and toolchain in the report. Use the
  development shell's pinned Node 22.12.0 for recording and addon execution. Initial dependency
  retrieval is a build step. The actual verification and packaged search can run offline.
  [Pinned release](https://github.com/erkamyaman/rust-anything/releases/tag/v6.1.0) · [TypeScript bridge](https://rustanything.ai/docs/languages/typescript)
- Scaffold the single replay export with `rust-anything bridge . src/main/knowledge/basicSearchReplay.ts --kind napi --out spikes/tauri-dev-shell/knowledge-search-rs`.
  Keep the original helpers and replay adapter together in the source fingerprint. Record the original before writing
  Rust. Use `record --count 0 --inputs` with a reviewed JSONL generated by the same TypeScript
  preparation for synthetic page DTOs. Preserve a source fingerprint and fixture digest. Test
  invalid or over-limit private inputs through their documented rejection path.
- Cover zero matches, empty and stop-word-only input, duplicate terms, matches in metadata and
  body, empty snippets, whitespace, accents, mixed case, decomposed characters, emoji crossing
  both slice edges, ties with comparator equality, limit boundaries, and multiple candidate
  orderings. Keep a separate deterministic set of valid held-out cases. Require nonzero
  exercised cases and exact order, scores, and snippet units. Use a deliberate score or offset
  defect in a scratch copy to show the comparison fails. Retain the original recording.
- Package the same verified Rust core and N-API adapter used for replay. Runtime fixture search
  must surface an explicit error if the addon is unavailable or returns invalid results. Testing
  the TypeScript path must never stand in for testing Rust. Release and CI may use only the
  reviewed dependency inputs for the reproducible addon build.
- **Validate** with `npm run tauri:dev:knowledge:parity`. It runs Rust Anything `record`, `build`,
  `diff`, and `gate --held-out-seed 19`, plus the separate valid held-out replay. Require all
  search cases to run with zero differences, zero accepted exceptions, and a current recording.
  Publish only counts, versions, digests, and a negative-control outcome in the report.
  [Record inputs](https://rustanything.ai/docs/concepts/record) · [Gate](https://rustanything.ai/docs/concepts/gate)

### Task 3 — Admit the synthetic corpus and the native addon

- Bind `--fixture-knowledge` to a launcher-owned fixture and the live synthetic main window.
  Validate the grant in Rust and require the authenticated bootstrap in the Node sidecar.
  Only the active `dev-project` row is eligible. Keep the grant mutually exclusive with imported,
  registered-project, GitHub-authenticated, agent sign-in, and fixture-run modes. Reject inherited
  env toggles without the launcher grant. Keep the exact existing Tauri capability files.
- Admit only `knowledge:config`, `knowledge:listPages`, `knowledge:search`, and
  `knowledge:getPage` through the existing typed command broker. Validate exact payloads and
  bounded outputs in Rust and again at the Node authority boundary. The immutable corpus has
  at most 32 synthetic pages, at most 8 KiB per page, no external URIs, and unique canonical
  relative `.md` keys. Lookup is by exact fixture membership and never opens a filesystem path.
  Bound search queries to 512 UTF-16 units plus the broker's byte envelope. Preserve the shared
  `limit` contract of 1–100 with the effective project `knowledge.search.max_results` when absent.
  Preserve the existing broker's frame limits and return only the needed DTO fields. Convert
  an unpaired surrogate to a replacement character only when projecting a snippet onto the JSON
  transport. Prove exact private-kernel parity and that transport conversion independently.
- Stage exactly one allowlisted Mach-O addon and its reviewed loader for the opt-in package.
  Include the Rust source, bridge code, Cargo lock, target, Node version, and addon digest in
  the stage identity. Keep default staging free of new build prerequisites. Pin the addon to
  the bundled sidecar resources, confirm its architecture and Node loadability, and reject
  missing, symlinked, changed, wrong-target, or externally supplied addon paths. Use the stage
  builder's atomic publication so partial builds cannot supply an eligible package. Keep SQLite,
  settings storage, fixture project lifecycle, and the Node supervisor in their existing layers.
- **Validate** with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellKnowledge.test.ts`,
  `npm run tauri:dev:typecheck`, and the nested Rust tests. Cover foreign owners, denied modes,
  archived projects, unknown page keys, tampered native artifacts, and malformed requests.

### Task 4 — Use the existing Knowledge panel and prove it on macOS

- Reuse the existing project **Knowledge** tool, page browser, search field, result list, and
  page reader. In the fixture branch, hydrate via `knowledge:config` and `knowledge:listPages`.
  Omit the mutating initializer, history, proposal controls, and mutation event subscription.
  Present pending, empty, and failed searches distinctly. Ignore results from an obsolete query,
  project selection, or closed view. Adjust the Settings notice and keep the existing result-limit
  control. The Knowledge corpus is project-scoped, so archiving an individual workspace leaves
  the active project's corpus available while stale workspace views lose their results.
- Add an arm64 packaged smoke through the real renderer. Open the seeded wiki, search for
  a fixed term, verify exact ordering and snippets, and open a result. Then check limit changes,
  no results, rapid changes, and failure presentation. Verify that the packaged request actually
  used the staged Rust addon with a content-free success counter incremented only after validated
  Rust output. Force one supervised sidecar restart and repeat the search. A missing-addon test
  must fail explicitly. Recheck source profile, corpus and worktree digests, owned processes,
  fixture removal, and the ordinary shell's behavior with the flag off. Test the search with
  outbound network unavailable. Keep query and page text out of recorded smoke evidence.
- **Validate** with `node scripts/vitest-electron.mjs run src/renderer/features/tasks/TasksPanel.test.tsx src/renderer/features/settings/SettingsPanel.test.tsx spikes/tauri-dev-shell/src/transport.test.ts`
  and `npm run tauri:dev:knowledge:smoke`. Use a packaged default-shell regression check if the
  strict development port is occupied. Record which entry point produced the evidence.

## Execution Strategy

- **Task shape** Cross-cutting parity pilot with a sequential oracle and native packaging path.
- **Pattern and roster** Sequential implementation with independent evaluation. Coder owns the
  TypeScript kernel, Rust bridge, staging, broker, and renderer. Test author owns the synthetic
  examples and held-out cases. Code reviewer and verifier independently inspect the trust boundary
  and rerun the parity and packaged checks. Named human review covers the IPC, fixture and addon
  authority before phase closure.
- **Orchestration** Freeze the oracle and inputs first. The fixture surface and bridge can be
  developed independently after their interfaces settle. Integrate them before the native smoke.
  Keep Rust Anything staging files and tests under distinct ownership during that work.

## Execution Bounds

- Budget an implementation pass of 30 minutes or 40 tool calls. Record a bounded continuation
  if platform packaging or parity work needs a second pass.
- Stop and record the last verified checkpoint after 10 minutes without progress. After two
  failed attempts at a required dependency, document the blocker and retain completed evidence.
  Keep the Rust proof pending if recording, replay, or packaged loading cannot be verified.

## Validation Gate

```sh
npm run tauri:dev:knowledge:parity
npm run tauri:dev:typecheck
cargo fmt --check --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
npm run tauri:dev:knowledge:smoke
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:smoke
bash ci/harness-gates.sh
```

## Acceptance Criteria

**Complete for disposable profiles only.** See the [verification evidence and Sebastian Romero’s approval](../reports/tauri-19-offline-knowledge-search-implementation-report.md#acceptance-and-review).

- [x] Rust Anything replays the reviewed synthetic cases and valid held-out cases against the
      Rust kernel with exact scores, ordering and UTF-16 snippets. The scratch negative control
      proves the gate detects drift.
- [x] The real packaged renderer searches and opens synthetic fixture pages using the Rust addon
      through the existing Node sidecar. Result limits and restart work. Missing addon or fixture
      authority fails closed. Offline behavior is observed in the packaged proof.
- [x] Scope and payload tests establish that requests cannot access other projects, live profiles,
      arbitrary files, credentials, QMD, or Knowledge writes. Cleanup and an unchanged source
      profile are independently verified and the named boundary review is recorded.
- [x] Blocking validation gates pass. The shared contracts, Electron behavior, database schema,
      capability files, and Node sidecar are preserved. Production Tauri remains **NO-GO**.
