# Tauri 55 — Offline Concurrent Fork First Sends and Independent Seed Consumption

**Planning only · High complexity · Implementation blocked.** Retain T54 denial until the Mac mini entry gate passes and independent security design review records GO. Sebastian Romero’s T54 approval does not authorize this change. Production Tauri remains **NO-GO**.

## Ticket and proposed decision

Assess one new pairing in unflagged `npm run tauri:dev` on native Apple silicon. In the original launcher-owned disposable Development checkout, create two pending children A and B from the same visible, completed **Offline fork example** while idle. Click **Send first message** in A, then in B while A is still running. Repeat B then A in a fresh profile. Require genuine overlapping replies and independent consumption of each child’s seed. Sharing a source does not establish ownership of either claim.

Recommend proceeding only if both reservations, each irreversible write and its subsequent history can be verified independently. Concurrent execution still uses serialized SQLite writes. Never preclaim a sibling, group both claims in one transaction or wait for one reply to finish before starting the other.

| Running job | Ordinary Send or explicit Resume | Established fork Send or explicit Resume | Pending first Send |
| --- | --- | --- | --- |
| Ordinary | T50 | T51 | T53 |
| Established fork | T51 | T52 | T54 |
| First Send through verified release | T53 | T54 | T55 proposal for distinct eligible children only |

Two slots including reservations, eight tabs including the example. Keep missing-session reconstruction exclusive. Deny duplicate targets, third jobs, uncertain ownership, stale grants and admission during confirmation, drain or unverified settlement. Never queue rejected work. Retain idle-only edits and the verified active-close exception. No nested forks, automatic Send, Resume or retry. Source remains draft-only.

## Affected files

### Read before implementing

- [Migration roadmap](tauri-migration-plan.md), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [T54 plan](tauri-54-offline-concurrent-fork-first-send-and-established-fork-execution-plan.md), [closure and proof](../reports/tauri-54-offline-concurrent-fork-first-send-and-established-fork-execution-implementation-report.md), [Mac mini setup](../reports/mac-mini-tauri-setup-implementation-report.md), T44–53 reports, root AGENTS.md, repository rules under `.claude/rules/` on this checkout, and nearest guidance below.
- Electron reference, read only. `src/main/ipc/register.ts:1790–1837,1883–1942` prepares then claims before launch. `src/main/db/repos/chatContexts.ts:156–189` conditionally clears the workspace/context pending flag and initial metadata and returns the winning seed. `src/main/harness/supervisor.ts:263–320,349–405,712–781,934–984,1014–1015` reserves manual contexts separately, excludes workspace-exclusive peers, starts child persistence with a null handle, scopes interrupts and aggregates status. See `src/main/harness/AGENTS.md:20–44`.
- Static evidence supports independent contexts. It does not prove simultaneous first starts or enforce Tauri’s two-slot and sibling-handle rules. Establish the executable reference in Task 2. Keep Electron behavior unchanged.
- Frozen boundaries in `src/shared/ipc.ts`, `src/preload/index.ts` and `src/renderer/ipc/index.ts`. Keep typed errors, renderer isolation, existing chat reads, turn stream, context interrupts and workspace status. No public routes, migration, lockfile changes to existing projects, new native permissions, bridge exposure or additional database owner.
- Paths below use N = `src/main/tauri`, S = `spikes/tauri-dev-shell`, R = `S/src-tauri/src`, UI = `src/renderer/features/chat`, I = `src/renderer/ipc`, W = `scripts/tauri-workflow`. Anchors refer to 7408a0b.

### Modify only after entry and design approval

| Owner | Paths and anchors | Change |
| --- | --- | --- |
| Node | `N/devShellChatStream.ts:288–304,714–729,1005,1071–1156,1227–1310,1359–1372,1436,1568`, `N/devShellChatStreamStore.ts:506–539` | Reserve, recheck, claim and retain both first owners. Inspect the ordered writer in `N/devShellSidecar.ts` before considering a dispatch edit. |
| Rust | `R/ordinary_chat.rs:5–10,884–886,983–1017,1170–1195,1433–1482,1590–1592`, `ordinary_concurrency.rs:130–172,239–339,384–421`, `ordinary_mixed.rs:27–85` | Issue and spend exact private permissions, reconcile two independent receipt histories. Inspect `R/supervisor.rs` for per-request correlation and revocation. |
| Transport and UI | `S/src/transport.ts:906–1010,2934–2948,3181–3254`, `I/ordinaryChatForkExecution.ts:12–72`, `UI/useFixtureChatStream.ts:188–274,653–681,766–819,919–1009` | Decode private grants, preserve compatible sibling controls and check coherent reads. Keep `UI/FixtureChatComposer.tsx:43–115` click-only semantics. |
| Test author | `S/src/transport.test.ts:4858–5072`, `N/devShellOrdinaryForkFirstEstablishedSqlite.test.ts:507–531,709–757`, `UI/ChatPanel.ordinaryForkFirstEstablished.test.tsx:588–609`, `vitest.config.ts:93–94` | Preserve refusals under old authority, distinguish T55 positive cases, register both new script suites. |
| Proof and lead | T49–54 parity entry points and provenance import assertions, `S/README.md:75–104`, `S/AGENTS.md:107–135`, `UI/AGENTS.md:12–29`, `docs/tauri-route-parity.md:185–210` | Extend provenance and describe new scope only after proof. Preserve historical outcomes. |

### Create during implementation

- New isolated policy and store helpers `N/devShellOrdinaryForkFirstPair{,Store}.ts`, `R/ordinary_fork_first_pair.rs`. Mirror `N/devShellOrdinaryForkFirstEstablished.ts:39–55,98–175,196–285`, its Store lines 12–39 and `R/ordinary_fork_first_established.rs:5–110`. Keep extracted T54 predicates intact.
- `src/main/harness/supervisor.forkFirstPair.test.ts`, `N/devShellOrdinaryForkFirstPair{,Sqlite}.test.ts`, `R/ordinary_fork_first_pair_tests.rs`, `I/ordinaryChatForkFirstPair.test.ts`, `UI/ChatPanel.ordinaryForkFirstPair.test.tsx`. Include native tests under test configuration only.
- Mirror T54’s proof layout under `S/ordinary-fork-first-pair-rs/` with locked standalone crate, independent oracle, fixtures, races, traces and provenance. Add `scripts/tauri-dev-shell-ordinary-fork-first-pair-{parity,provenance,smoke}.mjs`, parity and smoke `.test.ts` files, private `-probe.cjs`, `W/ordinary-fork-first-pair.{js,rs}` and trace test. Keep instrumentation out of ordinary builds.
- `reports/tauri-55-offline-concurrent-fork-first-sends-and-independent-seed-consumption-implementation-report.md` for entry, decisions, evidence, rollback and signatures.

## Ordered tasks

### 1. Resolve both Mac mini blockers before any T55 edit

At planning time Xcode remains selected and the reviewed Git object remains absent. The setup gate had 52 restricted Git failures and one baseline failure. The strict comparison passed independently. Require the administrator to select the compatible standalone Command Line Tools if needed, with the prior selection recorded for restoration. Confirm the existing Git sandbox works with the launcher’s sanitized environment. Recover the original T09 object from a verified bundle or ref without merging. No replacement commit, fabricated history, permissions expansion, skips or revised expectations. Keep the two local setup documents.

```bash
set -e
nvm use 22
source "$HOME/.cargo/env"
test -z "${SKIP_GATES:-}"
test "$(git branch --show-current)" = codex/tauri-54-migration
test "$(git rev-parse HEAD)" = 7408a0b8faca780ff4a37654e9a5888ee6eafe1a
git status --short --untracked-files=all
xcode-select -p
git cat-file -e 'af35da7ce309b90cf3a092aad5413fe372baca92^{commit}'
npm run build
node scripts/vitest-electron.mjs run src/main/tauri/devShellWorkspaceReview.test.ts src/main/tauri/devShellProjectFolder.test.ts src/main/tauri/devShellOrdinaryRegistration.test.ts scripts/tauri-baseline-inventory.test.ts
bash ci/harness-gates.sh
```

Validate the entry with the measurement below and the final protected-hash command. Expect 1,546 inputs, SHA-256 `2efc10aa9febfacdc142dce31664350bb04875f8a0cc7434f1aa98238047489d`. Compare catalog, baseline, inventory, capability and configuration to the [T54 pins](tauri-54-offline-concurrent-fork-first-send-and-established-fork-execution-plan.md#ordered-tasks). Recheck candidate hashes before and after every final gate and at closure.

```bash
node --input-type=module <<'JS'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {scenarios} from './scripts/tauri-workflow/scenarios.mjs'
const names=execFileSync('git',['ls-files','-co','--exclude-standard','-z','--','src','scripts','spikes/tauri-dev-shell','build','package.json','package-lock.json','electron.vite.config.ts','tailwind.config.js','postcss.config.js','tsconfig*.json'],{encoding:'utf8'}).split('\0').filter(n=>n&&n!=='scripts/tauri-workflow/baseline.json'&&!n.endsWith('.md'))
const files=[...new Set(names)].sort(), d=createHash('sha256')
const h=x=>createHash('sha256').update(x).digest('hex')
for(const f of files)d.update(f).update('\0').update(h(readFileSync(f)))
console.log(files.length,d.digest('hex'),h(JSON.stringify(scenarios)))
JS
```

Create new owner-only rollback preimages from the verified checkout outside measured inputs. Record paths, new files and hashes. Run the six T49–54 parity commands below before edits and retain exact stdout for comparison. Expect T54 receipt `6d29b6e65915ca1f59e7c96347f5fb8535de9c78bca464c8b434abb0a55b31c5`. Never depend on missing old-machine archives. Require fresh native evidence for the unchanged T54 boundary including its manual walkthrough.

### 2. Decide the design, then prove the Electron reference

Before writing tests, runtime or proof code, the lead and an independent security reviewer must record named GO or NO-GO against the measured tree. Review the static Electron paths above, the state matrix below, exact wire shape, locking, denied requests, crash ambiguity, revoked grants and detached history. A design GO permits reference tests only until they pass. If either owner cannot be distinguished from a substituted sibling, stop with the T54 refusal. Reopen design review for any material deviation.

Use real disposable SQLite and a mock harness. Mirror `src/main/harness/supervisor.forkFirstEstablished.test.ts:23–161,231–398` and `src/main/ipc/register.tasks.test.ts:385–593`. Drive the actual claim path and supervisor, pin turns by context and ID instead of the last global row. Barrier both starts before either finishes. Test A then B, B then A, duplicate contenders per child, wrong workspace, post-claim startup failure, delayed capture, reversed completion, scoped interrupts and status. Record exactly what Electron permits and what Tauri restricts further. If the reference diverges, reassess before runtime edits.

**Validate** with `node scripts/vitest-electron.mjs run src/main/harness/supervisor.forkFirstPair.test.ts src/main/ipc/register.tasks.test.ts src/main/db/repos/chatContexts.test.ts`. Require independent failing T55 regressions on T54 for the intended denial, with the old negative controls still passing.

### 3. Implement two independent first-send histories

Use a separate reviewed private permission for two eligible pending children. Bind each action to the exact launch, profile, checkout seal, workspace, feed, generation, revision, context, intent, token, original source witness and eligible sibling identities. Bind request and prompt at reservation. Distinguish original source identity from child identity. Preserve ordinary and established combinations when all three choices exist. Do not infer permission from two first tokens, projected null handles, `ordinaryOnly`, `paired` or `firstWithEstablished`. A refresh cannot upgrade a running job. Preserve the existing seven-field child start and do not expose raw handles or receipts.

Node reserves a distinct slot and full retained budget synchronously before awaiting. Include both prompts, provisional handle growth, events, titles and retained hidden history. Use the existing serialized writer. Recheck both owners, source membership, latest history, exact preimage, capacity and abort at the transaction boundary. Never hold a supervisor lock over I/O. Compare each conditional winner with its own full tuple including workspace and context before commit. No claim on behalf of another tab. Never restore committed metadata.

| Last durable state of one child | Required observation and recovery |
| --- | --- |
| Reserved, no claim | No durable effect. Drop abandoned reservations. Offer first Send only after fresh validation. |
| Claim committed, no insertion | All seed fields cleared. No turn, title or working edge. After reconciliation only a deliberate fresh ordinary Send is eligible. |
| Inserted, no capture | Exact turn ID and SQLite index, own text and title, null handle. Reconcile interrupted rows once. Missing-handle recovery stays exclusive. |
| Captured | Bind a unique child handle to the exact admitted turn, distinct from source and siblings. Delayed capture cannot overwrite the latest sibling. |
| Settled or detached | Preserve per-turn evidence and history. Only the latest eligible interruption in that tab can explicitly Resume. No ownership inferred from a detached row. |

Apply each row independently to either child while its peer is pending, claimed, inserted, captured or settled wherever reachable. Cover two claim-only states, reversed insertions, receipt loss after commit, pre-capture detach and one survivor outliving several peers. Reconcile abandoned rows once before new grants, never launch or retry on recovery. Require verifiable lineage or fail closed. Keep startup recovery and SQLite ownership in Node.

**Validate** with `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryForkFirst*.test.ts src/main/tauri/devShellSidecar.test.ts`. Prove the last admissible byte and a one-byte overflow, duplicate and third starts, stale source, cleared or closed example, swapped winners, abort on either side of commit and wrong-context capture. Check the denied target’s seed and the surviving peer independently.

### 4. Verify the Rust ledger, transport and existing renderer

Mirror the anchors above. Consume the selected action and conflicting edits synchronously. Retain only independently compatible actions in the other slot. Require distinct requests and tokens, exact positive data properties and coherent list/history reads. Reject inherited, malformed, duplicate, stale, replayed, mismatched or cross-feed authority. Verify private claim, insertion, capture and terminal evidence by owner in commit order. Handle a read before its started frame once. Allow staggered slot reuse only after verified release with fresh authority. Revocation permanently ends public delivery for both jobs. Only matching private accounting under the original seal may drain.

Keep drafts, labels, previews, transcripts and controls local. Confirm a sibling’s spent tuple separately from its first title. Require explicit button activation. Enter, selection, reload and stale callbacks must not consume a seed. Show working from the first committed live row until the last settles, with one final attention edge per continuous interval. Cancel close changes nothing. Confirm must stop only the exact target, verify its attached terminal, then detach. No close replay after navigation.

**Validate** with `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml ordinary` and `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/renderer/ipc/ordinaryChat*.test.ts src/renderer/features/chat/ChatPanel.ordinary*.test.tsx`. Check discovery and actual behavior for both admission orders, equal prompts, delayed frames, contradictory split reads, late close, handle aliasing and all eight existing pairings.

### 5. Extend proof without replacing historical evidence

Mirror `scripts/tauri-dev-shell-ordinary-fork-first-established-parity.mjs:32–148,214–235,894–918` and its provenance verifier lines 1–44. Reuse verified Rust Anything 6.1.0, Node 22.12.0 and Rust/Cargo 1.100.0. Fetch only locked dependencies for the new standalone crate before the offline gate. Validate live sources first, reconstruct exact predecessor bytes as data in memory, then invoke the unchanged T54 validation chain. Preserve old extraction anchors, oracles, locks and pins. Never execute historical reconstructed code or update expected digests merely to make a run pass.

Require a separately authored oracle, actual TypeScript and Rust decision paths, ordered traces, held-out and malformed cases, and negative mutations for each boundary in Tasks 3–4. Independently corrupt live source, package input, verifier and current and predecessor manifests. All corruptions must fail. Compare each T49–54 receipt byte for byte with its entry receipt. Capture the two T55 stdout streams separately, require identical bytes, zero differences and every mutation detected.

**Validate** with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-*-parity.test.ts scripts/tauri-dev-shell-*-smoke.test.ts` and the parity commands below. Check script discovery against disk. Historical proofs must still exercise their original cases.

### 6. Prove native behavior and document the decision

Mirror the T54 smoke phases at `scripts/tauri-dev-shell-ordinary-fork-first-established-smoke.mjs:16–49,447–478`. Use a private packaged copy and synthetic profiles only. Require two independently live jobs before either terminal, both reservation and completion orders, double click and forged duplicate, third denial, Stop and Force each way, explicit Resume with the peer live, cancelled and confirmed active close of either child, later slot reuse, reload, revocation and active shutdown. Check immutable sibling history, distinct sessions, status order, retained evidence, database and WAL copies at barriers and exit, cleanup and process ownership. Fault each child before, during and after claim, insertion, capture and settlement. Check committed outcomes independently of receipt delivery. A missing receipt never justifies replay. Record the full case list and fail on missing cases.

Repeat both orders in ordinary unflagged Development with two pending tabs, distinct drafts, a deliberate first click per child, separate Stop controls and history after reload. Record what was directly observed. Keep forced timing and crashes in the private proof. No test selectors in ordinary launch. Run the gate below serially. Keep both comparisons unchanged at 19 matches, one deferred Browser gap and zero regressions. Comparison alone covers one chat.

**Validate** with `npm run tauri:dev` and the packaged command below. Update nearest guidance, review evidence and rollback instructions. Independent verifier reproduces the candidate measurement, proof receipts, protected hashes, gate results, native observations and cleanup. Require named independent technical PASS and separate named human security approval explicitly covering dual irreversible claims on this candidate. Do not infer either from T54.

## Execution Strategy

- **Task shape** — High-risk IPC, process supervision and SQLite coordination. Use evaluator-optimizer with independent review and verification. Prefer team when available and enabled, otherwise parallel subagents.
- **Ownership** — Lead owns entry, gate, integration, registration, documentation and report. Independent security reviewer owns design decision. Test-author owns reference and regression tests. After the reference, design and red checks, separate coders own Node, Rust and renderer/transport respectively under one agreed contract. Proof coder owns new proof code and provenance integration. A separate test-author owns oracle, mutation expectations and proof tests. Coordinate Rust test registration through the Rust owner. No shared-file concurrent edits.
- **Review** — Independent code-review covers IPC, database, renderer, packaging and process boundaries. A verifier who authored no implementation or tests challenges the final candidate. Human approval remains separate. Never merge main automatically.

## Execution Bounds

30 minutes or 40 calls per pass, whichever comes first. Checkpoint the measured digest, changed files, private log location, running session, blockers and next command. Monitor one owned long serial gate across checkpoints without relaunching. Stop after ten minutes without a verified finding or after two failures of a required dependency. Record exact failure and smallest safe remedy. Restore ordinary staging after the run.

## Validation Gate

Run from the repository root on unlocked native arm64 after Task 1. Preserve inherited umask. Use a private directory for exit codes, separate receipts and logs. Compare hashes with entry and inspect all skips. The following extends the T54 gate. Run the new standalone crate tests before the shell gate.

```bash
set -e
test -z "${SKIP_GATES:-}"
export CARGO_NET_OFFLINE=true
evidence=$(mktemp -d "${TMPDIR:-/tmp}/harness-t55.XXXXXX")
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
npm run tauri:compare -- --with-rust
node scripts/tauri-route-inventory.mjs --check
npm run build
bash ci/harness-gates.sh
git diff --check
shasum -a 256 scripts/tauri-workflow/baseline*.json reports/tauri-route-inventory.md spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

## Rollback and acceptance criteria

Restore only the recorded T55 changes from verified preimages. Preserve unrelated work. Discard owned disposable profiles, never restore a spent seed. Recheck the T54 denial, eight prior pairings, all historical receipts, packages and comparisons.

- [ ] Mac mini blockers resolved and unchanged entry gate green. Named independent design GO and executable Electron reference before runtime edits.
- [ ] Both first-send orders overlap with two distinct one-shot winners. All negative, budget, recovery and UI cases pass. No third job or ninth tab.
- [ ] Full gate, direct evidence, provenance chain, all previous Rust Anything proofs and both unchanged desktop comparisons pass on the same measured source.
- [ ] Independent technical PASS and named human security approval recorded before closure.
- [ ] Existing renderer, supervised sidecar, Node-owned SQLite, Electron, frozen contracts, synthetic execution and minimal native capabilities preserved. No real credentials, providers, imported writes, network services or production root `src-tauri`. Browser and Claude in Chrome deferred. Production Tauri remains **NO-GO**.
