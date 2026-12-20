# Tauri 12 plan — Packaged macOS credential reauthentication

## Ticket / Feature

Prove that the packaged macOS Tauri app can securely store a freshly reauthenticated disposable
credential, recover across process crashes, and roll back to an Electron fixture that can still
read its original credential.

## Starting point and scope

- The migration ADR requires explicit one-time reauthentication and preserves Electron
  `safeStorage` ciphertext through the rollback window. Tauri 05 exercised a map-backed store.
  Tauri 09 proved it could preserve opaque legacy files during profile copying. The arm64
  packaged updater rehearsal passed. Sebastian Romero approved Tauri 11’s disposable ownership
  boundary on 2026-11-26. None of those checks exercised a durable credential in a real provider.
- Reuse the **disposable Tauri promotion package** and its private native launch pattern for a
  headless proof. Use one synthetic integration and an explicit native test action that submits a
  newly generated replacement. There are no network calls, real provider sessions, or changes
  to the renderer, preload, shared IPC, production Electron startup, or database schema.
- Use an isolated macOS login for real Keychain operations. Start with native arm64 and report
  native Intel separately if available. Keep the protected production profiles and credentials out
  of the rehearsal. The file-based Keychain fixture is an implementation choice for this proof.
  Production provider selection, an interactive login UX, Developer ID and notarization,
  cross-host keychain transfer, and root production `src-tauri` remain out of scope.
  **Production Tauri remains NO-GO.**

## Security boundary and provider choice

- Use macOS Security.framework against a runner-created private file-based keychain, with a
  generated unlock password, fixed non-login filename, canonical system temporary root, and
  exact keychain handle. Keep that store in place across relaunches. Check the concrete
  macOS path returned by the API, including any system-managed filename suffix. Retain the same
  verified ad-hoc-signed app identity across cases so changes to code signing do not masquerade
  as credential recovery. File-based Keychain is suitable for an isolated fixture. Apple
  recommends Data Protection Keychain for many normal apps and documents host-dependent
  file-based keychains on current macOS. [Apple TN3137](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains)
- Always pass the selected keychain to add and bound lookup to that same handle. Verify the
  returned item's owning keychain and exact service, account, and transaction identity before
  data use or deletion. Delete that item by reference. Keep UI disabled in the proof process
  and reject missing, locked, replaced, or mismatched stores before writing. Treat any
  unexpected item, error, or location as a closed failure.
- Apple documents explicit keychain selection, but its published file-based implementation can
  consult the default keychain if the requested target becomes unavailable during add. A
  temporary `HOME` and disabled UI do not isolate that fallback. Run native provider code
  only in a provisioned, disposable macOS security session with a dedicated non-admin login
  and disposable login keychain. Validate the OS login identity and runner provisioning
  before any Keychain access. An environment flag alone cannot authorize this. Verify that the
  isolated default is confined to the disposable login, capture its settings only as comparison
  booleans, and check for the exact generated proof items before and after the run. A fallback,
  prompt, or settings change fails the native gate. Keep the native gate pending if the host does
  not meet this boundary. [Apple SecItem file-based add path](https://github.com/apple-oss-distributions/Security/blob/main/OSX/libsecurity_keychain/lib/SecItem.cpp#L4899-L4909)
  [Apple Keychain item creation fallback](https://github.com/apple-oss-distributions/Security/blob/main/OSX/libsecurity_keychain/lib/SecKeychainItem.cpp#L97-L110)
- Use a separate headless Electron fixture with the real `SecretStore` and an injected
  `SafeStorageLike` test adapter. Give that adapter a fresh in-memory test key and use Node’s
  authenticated encryption for the fixture ciphertext. Seed a real current-schema
  `integrations.token_ref` row and its encrypted blob. After Tauri rollback, launch a fresh
  Electron process and read that exact original entry through `SecretStore.get`. The result
  proves preservation and usability through the app storage path with the isolated adapter.
  Production Electron Keychain interoperability remains outside this evidence.
- Give Tauri only opaque fixture legacy metadata and the replacement. The original fixture
  DB and ciphertext are read-only artifacts from the Tauri proof’s perspective. Use private
  bounded pipes for test input. The runner generates each value in memory, including vault
  unlock passwords and comparison inputs. Keep those values out of args, environment, WebView,
  Node sidecar, logs, crash reports, and artifacts. Clear owned secret buffers on completion and
  avoid claiming that OS-managed memory was scrubbed. Record counts, closed categories,
  architecture, and booleans. Perform leak checks in memory without publishing secret fingerprints.

## Durable transition

Serialize operations per fixture with a stable private lock. Reuse the verified Tauri 11
directory and atomic-publication patterns without changing its database lease protocol. Use a
strictly versioned journal with only state, fixture generation, and opaque replacement
references. Publish each transition with a flushed temporary file, descriptor-relative atomic
replacement, and directory sync. Only an explicit fixture initializer may establish a fresh
state. Never create a fresh journal or vault when opening existing state fails.

| Durable state | Behavior |
| --- | --- |
| `reauthentication_required` | Legacy discovery only inspects opaque metadata. Cancel and failed synthetic authorization leave the profile unconnected with no new item. A fresh confirmed submission reserves a unique slot in the selected test keychain. |
| `write_pending` | Persist the reservation before calling the provider. Add only the reserved item, verify ownership and read it back, then publish `connected` before acknowledging success. A crash before that publication recovers to reauthentication by proving the slot absent or removing that transaction’s exact uncommitted item and proving absence. |
| `connected` | Reopen the same keychain in a new app process. Resolve the committed reference and prove the same replacement through a private comparison that returns a boolean. No fresh submission is required. Missing, inaccessible, ambiguous, or mismatched provider state suppresses connected status without silently adopting another item. |
| `rollback_pending` | Persist the rollback intent before deletion. Retry only the owned replacement reference. Publish reauthentication-required only after verified absence. A crash after deletion can be replayed. An unconfirmed delete remains pending and blocks use of the replacement. |

Use one locally authenticated synthetic callback, accepted once per explicit reauthentication
attempt. Duplicate submission or collision with an existing item must preserve the existing
credential and leave a recoverable or blocked state. Unknown provider outcome is distinct from
confirmed absence. Recovery of a stale write or rollback cannot trigger real authentication,
overwrite legacy files, or sweep by service prefix.

## Affected Files

### Read before implementing

- `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`,
  `src/main/integrations/AGENTS.md`, and `spikes/tauri-promotion/AGENTS.md:6` for native,
  process, file, and secret boundaries.
- `docs/adr/tauri-migration.md:58`, `:132`, `plans/tauri-migration-plan.md:233`, and
  `reports/tauri-05-promotion-readiness.md:25` for the credential contract and pending evidence.
  `reports/tauri-11-exclusive-database-ownership.md:3` identifies the approved disposable baseline.
- `spikes/tauri-promotion/src-tauri/src/credentials.rs:53`,
  `spikes/tauri-promotion/src-tauri/src/commands.rs:125`, and
  `spikes/tauri-promotion/src-tauri/tests/trust_boundaries.rs:210` for the existing model.
- `src/main/integrations/secrets.ts:33`, `:86`, and `:121`;
  `src/main/db/migrations/0006_integrations.ts:31`; `src/main/db/repos/integrations.ts:45`; and
  `src/main/db/openAtPath.ts:62` for the legacy fixture’s actual storage path.
- `spikes/tauri-promotion/src-tauri/src/ownership_rehearsal.rs:163` and `:289` for the native
  launch. Read `ownership_lease.rs:255` and `:446` in the same directory for native temp and
  publication patterns. `scripts/tauri-db-ownership-smoke.mjs:141` and `:333` show packaging and
  isolated launch. `scripts/tauri-ownership-bundle.mjs:8` shows the fixture bundler.

### Modify

- `spikes/tauri-promotion/src-tauri/src/lib.rs:19` for the private credential mode using the
  existing context factory. Keep the two exact WebView commands and the original Tauri 05 model.
  Scope any Security.framework or Core Foundation bindings to the macOS spike manifest.
- `package.json:59`, `vitest.config.ts:58`, `scripts/tsconfig.tauri-promotion.json`, and
  `scripts/tauri-ownership-bundle.mjs:8` for the proof command, test discovery, fixture type
  checking, and the fixed Electron fixture entry. Stage only code and runtime dependencies.
- `spikes/tauri-promotion/AGENTS.md`, `docs/tauri-release-readiness.md`, and
  `reports/tauri-05-promotion-readiness.md` for the result and its limits.

### Create

- `spikes/tauri-promotion/src-tauri/src/{credential_keychain,credential_journal,credential_rehearsal}.rs`
  for exact-target storage, transaction reconciliation, and the native app entry.
- `spikes/tauri-promotion/src-tauri/tests/credential_lifecycle.rs` for independent state and
  failure-injection tests. Keep the real provider matrix opt-in.
- `spikes/tauri-promotion/credential-proof/electron-main.ts` for the isolated legacy fixture.
- `scripts/tauri-credential-smoke.mjs`, `scripts/tauri-credential-smoke.test.ts`, and
  `ci/tauri-credential-gates.sh` for packaged validation, protocol and redaction tests, and local
  gates.
- `reports/tauri-12-credential-reauthentication.md` and
  `reports/tauri-12-credential-reauthentication-implementation-report.md`.

## Ordered Tasks

### Task 1 — Pin inputs and validate the isolated provider

- **What** Record the exact working source and earlier reviewed Tauri 11 changes. Build the
  headless disposable macOS app. Implement a no-external-path runner, an independently validated
  native fixture mode, and the exact-target provider adapter. Add a preflight that creates a
  keychain, adds one generated item, verifies it in a second app process, deletes it by reference,
  and checks absence in a third. Use a second fixture keychain with an item of the same service
  and account to prove that the operations respect the selected keychain.
- **Pattern** `ownership_rehearsal.rs:213` and `scripts/tauri-db-ownership-smoke.mjs:141`.
- **Gotcha** Determine state and path validity before any Keychain write. Verify the dedicated
  login from OS identity and non-user-writable runner provisioning. Keep test stages separate
  from personal-host build/test commands. Compare the disposable login's default/search-list
  settings without mutating them. The wrapper must never issue broad queries or explicitly fall
  back to the default store. When checking for provider fallback, query only the exact generated
  proof namespace in the known disposable default keychain. A fallback or unexpected persistent
  artifact fails preflight. Only dispose of this owned test session and its fixture paths.
- **Validate** `node scripts/vitest-electron.mjs run scripts/tauri-credential-smoke.test.ts`.
  On the eligible host run
  `npm run tauri:promotion:credential:smoke -- --provider-preflight`. Stop native execution on a
  provider-confinement failure and record its category.

### Task 2 — Implement crash-safe reauthentication and rollback

- **What** Implement the journal and state transitions above. Validate and authenticate the
  fixture callback before creating a replacement. Add deterministic faults at journal writes,
  denied reads, duplicate items, ambiguous writes, and failed deletes. Test repeated replay,
  journal version and generation checks, and second-attempt binding.
- **Pattern** `credentials.rs:77` for requiring a successful store write before connection and
  `ownership_lease.rs:446` for durable atomic publication.
- **Gotcha** A successful provider operation can precede an interrupted journal commit and vice
  versa. Hold the fixture lock across each decision. Track both the intended target and verified
  provider result. Prove that a duplicate with unknown ownership is neither overwritten nor
  deleted. Never reset from a corrupted journal or interpret access denied as item absent.
- **Validate** `cargo test --manifest-path spikes/tauri-promotion/src-tauri/Cargo.toml --test credential_lifecycle`.

### Task 3 — Wire the packaged and legacy fixtures

- **What** Connect the private native app launch to the journal and provider. Implement a
  separate test Electron boot for seed and readback using existing DB and secret-store code.
  Use the fixture-only encryption adapter via `SafeStorageLike`. Verify DB and ciphertext
  bytes before and after every case. Supply legacy and replacement comparison inputs to the
  respective actors over separate private pipes.
- **Pattern** `src/main/integrations/secrets.ts:33`, `:86`, and `:121`, and
  `scripts/tauri-db-ownership-smoke.mjs:333`.
- **Gotcha** Start the two test actors sequentially, use distinct private app/session paths
  before readiness, and keep the legacy fixture connection away from the real Electron
  keychain. Bind the Electron blob to the actual `integrations.token_ref` value rather than
  checking a separate sentinel. Use a current-schema read-only SQLite connection for the
  rollback readback. Tauri never sees the legacy plaintext, and the Electron rollback process
  never sees the Tauri replacement or vault password.
- **Validate** `npm run tauri:promotion:typecheck` and
  `node scripts/vitest-electron.mjs run scripts/tauri-credential-smoke.test.ts src/main/integrations/secrets.test.ts`.

### Task 4 — Run native failure, relaunch, and rollback cases

- **What** Run the fixed matrix on a matching native architecture. Use runner-owned processes
  and deterministic barriers before or after the indicated durability boundary. Inject actual
  abrupt process death at those barriers, require exit, then relaunch the same signed app at
  the same path. Do not simulate a restart using a second state object in the same process.
- **Pattern** `scripts/tauri-db-ownership-smoke.mjs:705` for the matrix and
  `reports/tauri-real-updater-arm64.md:22` for redacted native evidence.
- **Gotcha** Bound wait and cleanup. Preserve the test keychain on the same host during the
  matrix, remove exact owned items before teardown, release handles, then remove the verified
  fixture tree. Check the second keychain and disposable default. Quarantine unresolved state
  inside the disposable session. Do not attempt machine-level Keychain cleanup.
- **Validate** `npm run tauri:promotion:credential:smoke` on the eligible host.

| Native scenario | Required observation |
| --- | --- |
| Initial launch, cancel, rejected submission | Reauthentication required, no replacement, identical legacy reference and bytes. |
| Successful explicit reauthentication | Verified write and durable connection. A fresh packaged process reads the same item. A duplicate submission does not overwrite it. |
| Denied provider | Confirm the selected fixture store is locked before testing wrong unlock or reading with interaction disabled. A locked or missing store or missing expected item returns a closed result without a new entry, plaintext fallback, or successful connection claim. |
| Kill after intent and before provider add | Relaunch resolves the empty slot, requires new explicit submission, and permits retry. |
| Kill after provider add and before connected publication | Relaunch deletes only the uncommitted item, proves absence, then permits explicit retry. |
| Kill after connected publication and before acknowledgement | Relaunch verifies the committed replacement without another submission or duplicate write. |
| Kill after rollback intent and before delete | Relaunch completes the exact pending deletion and leaves reauthentication required. |
| Kill after delete and before rollback publication | Relaunch confirms absence and completes rollback without deleting any other item. |
| Completed rollback and Electron relaunch | No replacement on Tauri restart. Fresh Electron fixture resolves the original DB reference and decrypts the unchanged blob. Same-key decoy items remain intact and the disposable default has no replacement. |

### Task 5 — Verify, review, and record scoped evidence

- **What** Run the full gates and existing Electron boot, imported-read-only, and ownership
  regressions on disposable profiles. Verify the changed-path set against phase input and
  check the exact WebView capability file, absence of production root `src-tauri`, and intact
  storage contracts. Run independent code review and an independent native rerun. Record
  named human review of the native provider, file/proc boundary, secret flow, and rollback.
- **Pattern** `ci/tauri-db-ownership-gates.sh:15` and
  `reports/tauri-11-exclusive-database-ownership.md:26`.
- **Gotcha** Report actual process-kill cases, architecture and runtime versions, unchanged
  legacy bytes and references, confirmed provider cleanup, and secret-redaction results. A
  passing fake-store model does not satisfy the native gate. Keep unrun or unverified results
  pending, including human approval when it has not been received. Production remains **NO-GO**.
- **Validate** `bash ci/tauri-credential-gates.sh --local`, `bash ci/harness-gates.sh`, and
  `git diff --check`.

## Execution Strategy

- **Task shape** Bounded secret-storage and native process recovery with heightened scrutiny.
- **Pattern** Evaluator-optimizer.
- **Agents** One coder, an independent test-author, a security code-review agent, and an
  independent verifier. A named human reviews the scoped boundary.
- **Orchestration** Establish the provider boundary first. The coder owns native and fixture
  implementation. The test-author owns the Rust and Vitest test files after the contract is
  set. Run independent code review and verification after the native matrix is available.
  Choose the team or subagent mechanism at implementation time.
- **Rationale** Provider confinement and cross-store crash recovery need independent checks
  against the actual packaged app, including failure and deletion behavior.

## Execution Bounds

- **Work budget** 30 minutes or 40 tool calls per bounded execution.
- **Progress watchdog** Stop after 10 minutes without a verified finding.
- **Blocked-stop condition** After two failed attempts at the same required dependency, record
  the blocker and confirmed evidence. A missing eligible host leaves the native gate pending.

## Validation Gate

```bash
bash ci/tauri-credential-gates.sh --local
bash ci/harness-gates.sh
npx playwright test e2e/boot.spec.ts
npm run tauri:dev:profile:smoke
npm run tauri:promotion:ownership:smoke
git diff --check
```

On the isolated, eligible native macOS runtime also run
`npm run tauri:promotion:credential:smoke -- --provider-preflight` and
`npm run tauri:promotion:credential:smoke`. The local gate runs focused Vitest and Rust tests,
typecheck, Rustfmt, Clippy with warnings denied, and binding and capability checks. Native results
carry the observed architecture. Missing native Intel evidence remains a promotion blocker.

## Acceptance Criteria

- [ ] The same packaged app stores, verifies, reopens, and deletes a real disposable macOS
  Keychain item. Cross-keychain decoys detect misrouting, the disposable default remains clean,
  and the host's production accounts and stores are outside the proof.
- [ ] Explicit reauthentication, cancellation, provider denial, safe retry, and all five
  process-kill barriers meet the declared durable state transitions.
- [ ] Rollback removes only the replacement and leaves the original Electron database reference
  and ciphertext byte-identical and readable from a fresh Electron fixture.
- [ ] No plaintext, credential derivatives, raw provider output, handles, or fixture paths
  appear in logs, reports, state metadata, or WebView results. All owned items, processes,
  fixture files, and the disposable session are accounted for.
- [ ] Repository and runtime regression gates, independent review and verification, and named
  human review are recorded. Production Tauri remains **NO-GO**.
