# Desktop performance benchmark

This benchmark captures paired Electron and disposable Tauri promotion-candidate evidence. It is a
manual release-host gate, not a PR-CI performance test: ordinary CI runs only deterministic parsing,
aggregation, cleanup, equivalence, and redaction tests. The Tauri result is architecture-candidate
evidence because the disposable candidate does not yet provide whole-application feature parity.

## What it measures

Each sample launches a supplied packaged macOS application with a new isolated profile, waits for a
runtime-equivalent ready round trip, and measures the launched root and descendants. The Tauri
collector also includes the three WebKit helper processes identified by that candidate's own
WebView. Electron readiness is the real `app:ping`, with Chromium's mock Keychain enabled in the
disposable profile. Tauri waits for the promotion renderer and a resident authenticated Node
sidecar with SQLite and native PTY loaded. The reviewed report contains
medians for wall-clock duration,
complete-tree RSS, CPU percentage, installed footprint, distributable size, and child count.

The versioned scenarios are:

| Scenario | Verified state before sampling |
| --- | --- |
| `cold-start` | Renderer loaded and `app:ping` returned `ok`. |
| `idle-5m` | Ready application remained idle for five minutes. |
| `workspace-idle` | A temporary local Git repository and one workspace were created, then settled for 30 seconds. |
| `terminal-idle` | The temporary workspace's active xterm surface was visible and an additional owned PTY child existed, then settled for 30 seconds. |
| `terminal-throughput` | The terminal surface remained mounted while an additional typed PTY stream carried exactly 10 MiB from fixed local `/usr/bin/yes` and `/usr/bin/head` commands. No output is retained. |

The throughput scenario keeps xterm resident in both runtimes and holds the producer at the first
64 KiB until the process sample is taken. It then releases the remaining data and validates the
exact 10 MiB total. A
later renderer-specific spike may add frame/render telemetry, but that is not inferred from these
transport numbers.

## Prerequisites and exact command

Use macOS arm64 or x64, installed dependencies rebuilt for Electron, and a release-equivalent
packaged `.app`. Supply the distributable (`.dmg` or `.zip`) as `--artifact` when available so the
report identifies and sizes that exact file; otherwise the executable inside the `.app` is the
explicit local identity fallback.

Before signing, write the closed provenance manifest into each freshly staged app. The utility
requires the native host target, exact `HEAD`, and an entirely clean tracked/untracked source tree;
it refuses both dirty provenance and replacement of an existing manifest. Run it once for the
Electron artifact and once for the Tauri artifact, using the same source commit:

```sh
npx tsx scripts/benchmark-provenance.ts \
  --app /absolute/path/to/Harness.app \
  --runtime electron \
  --commit "$(git rev-parse HEAD)" \
  --target darwin-arm64
```

Sign and package only after provenance is present so the manifest is covered by the artifact's
signature. The benchmark reads the embedded commit, target, release build class, and canonical
workload; it never substitutes the runner checkout's `HEAD`.

```sh
npm run benchmark:desktop -- \
  --runtime electron \
  --app /absolute/path/to/Harness.app \
  --artifact /absolute/path/to/Harness.dmg \
  --scenario all \
  --samples 5 \
  --pair-id 0123456789abcdef0123456789abcdef \
  --output /absolute/path/to/repository/reports/benchmarks/electron-baseline.json
```

For a non-committing launcher check, use exactly one sample and omit `--output`:

```sh
npm run benchmark:desktop -- \
  --runtime electron \
  --app /absolute/path/to/Harness.app \
  --scenario cold-start \
  --samples 1 \
  --smoke
```

The disposable Tauri candidate uses the same CLI with `--runtime tauri`. The runner reads the bundle
executable from `CFBundleExecutable`, launches it directly, and sends one authenticated bootstrap
frame over private stdin. Subsequent fixed readiness/workspace/terminal/shutdown operations use
bounded mode-`0600` files under the runner-owned temporary profile. There is no listening socket,
generic command, production profile discovery, or persistent control token.

```sh
npm run benchmark:desktop -- \
  --runtime tauri \
  --app /absolute/path/to/Harness\ Tauri\ Promotion\ Spike.app \
  --artifact /absolute/path/to/Harness-Tauri-Promotion.dmg \
  --scenario all \
  --samples 5 \
  --pair-id 0123456789abcdef0123456789abcdef \
  --output /absolute/path/to/repository/reports/benchmarks/tauri-promotion-arm64.json
```

`--profile-fixture` accepts only an absolute directory path. Fixtures must be synthetic, versioned,
and contain no real account, repository, credential, prompt, or terminal data. The built-in
workspace scenarios create their own local temporary repository and do not use a real provider CLI
or network service.

## Noise controls and comparison policy

Schema version 3 embeds a closed workload identity and operator-supplied pair ID. Use one fresh random
UUID or 32–64 digit hexadecimal pair ID for exactly one Electron/Tauri collection pair; comparison
refuses reports with different pair IDs. It fixes the five scenarios, synthetic Git
fixture class, five-minute and active settle intervals, 80×24 PTY, 10 MiB throughput payload,
disabled telemetry and release-equivalent build class. Workload version 2 requires renderer and
backend readiness, plus WebKit-aware process accounting. The
comparison command rejects reports with a different commit, machine, architecture, workload identity,
or missing scenario before evaluating a budget:

```sh
npm run benchmark:tauri:compare -- \
  --electron /absolute/path/to/electron.json \
  --tauri /absolute/path/to/tauri.json \
  --output /absolute/path/to/tauri-promotion-comparison.json
```

- Compare Electron and Tauri on the same physical machine, architecture, OS, power source, display
  setup, E2E mode, and equivalently optimized packaging/signing class.
- Close unrelated heavy workloads, disable OS update/indexing activity where practical, use AC
  power, wait for normal thermal state, and keep the app in the same foreground/background state.
- Run at least five samples per scenario. The runner preserves deterministic scenario order; reruns
  must use that same order. For promotion evidence, alternate complete Electron and Tauri collection
  runs and retain the operator log for review; the committed aggregate intentionally contains no raw
  samples. Do not discard outliers selectively. If the host is disturbed, discard
  the entire run, record why outside the committed report, restore the controls, and rerun.
- Run `--scenario all --samples 1 --smoke` on both packages first. This shortens the settle times
  while retaining readiness, live process attribution, and cleanup checks. WebKit helper IDs
  come from macOS WebKit probe selectors in the disposable candidate, through the private runner
  control only. A missing selector, role mismatch, changed process during sampling, or missing
  resident sidecar fails the sample. WebKit IDs are used for measurement and exit observation only.
- Warm-cache state must match between compared runtimes. A cold start here means a new app profile,
  not a reboot or forced OS filesystem-cache purge.
- Never mix architectures, app versions, commits, artifact hashes, or machines in one comparison.
  Hosted CI numbers are not substitutes for a same-hardware comparison.

The accepted budgets are at least 35% lower five-minute idle RSS, at least 25% lower active
workspace/terminal RSS, at least 50% smaller installed footprint, no more than 10% slower cold start,
and settled idle CPU below 1%. A missed budget blocks promotion; it does not justify deleting samples
or changing the formula. A pass authorizes planning the production shell only; stable-cutover
performance must be repeated against the parity-complete production application.

## Privacy, review, and cleanup

Committed reports contain only the schema version, runtime/platform identity, workload digest/class,
app version and commit,
artifact SHA-256, timestamp, coarse machine model/OS, scenario names, sample counts, and median numeric
measurements. They never contain usernames, paths, repository names, commands, command lines, PIDs,
environment values, prompts, output, IPC payloads, tokens, or raw samples. The validator rejects
unknown schema versions and unsafe labels before writing.

Temporary profiles and repositories are created under the OS temporary directory with a fixed
benchmark prefix. Cleanup first closes the app, then terminates only the captured owned descendant
set, verifies that no owned process survives, and removes only a validated benchmark-prefixed path.
Generated raw material belongs under `reports/benchmarks/raw/` and is ignored. Review the JSON diff
and run the focused benchmark test before committing the median summary.

When an architecture or usable packaged artifact is unavailable, keep that target explicitly
`pending`. Never manufacture values, mix CI results into a local report, or copy measurements from a
different machine.

Use `controlled-run-pending` when a release-equivalent artifact and smoke run exist but the reviewed
five-or-more-sample quiet-machine collection has not been completed. Artifact and hardware reasons
must describe an actual missing prerequisite, not a historical blocker.

Operator failures name only a controlled benchmark stage, JavaScript error class, and safe OS error
code when one exists (for example, `application-launch (Error/ENOENT)`). They deliberately omit
paths, subprocess output, command lines, environment values, and renderer content. Use the stage to
check the corresponding prerequisite; do not add raw exception messages to committed reports or CI
logs.
