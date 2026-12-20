# Tauri 17 plan — Real agent sign-in in a disposable profile

## Outcome

Connect **Claude Code** and **Codex** from the existing Harness **Settings → Agents** panel in
an explicitly enabled disposable Tauri session. Each provider's unmodified CLI owns its sign-in.
Harness displays connection status and lets the user refresh, cancel a pending attempt, and
disconnect the disposable connection. The connection survives a WebView reload or supervised
sidecar restart during the same run. The next disposable run begins signed out.

This phase covers CLI account sign-in. Cursor, API key entry and reveal, CLI installation, agent
execution, account import, and imported Harness profiles are outside its scope. Preserve the
Electron flow, frozen shared contracts, and the three existing Tauri broker permissions.
Production Tauri remains **NO-GO**. Keep all implementation under the disposable spike and its
supporting code. The repository root has no `src-tauri`.

## Current behavior and authority

- The shared renderer's `DisposableAgentsSettings` in
  `src/renderer/features/settings/SettingsPanel.tsx` renders preference controls only. Electron's
  `AgentsSettings` uses `harness:list`, `onboarding:login`, and separate `agent:*ApiKey` routes.
- Electron's `OnboardingLoginTerminal` forwards interactive CLI output and input through the
  renderer. For Tauri, use the existing settings tabs and a status-only connection surface.
  Provider login URLs, device codes, browser callbacks, privileged terminal input, and provider
  output stay outside the Harness WebView.
- The Tauri 12 rehearsal verified the disposable macOS account and Keychain boundary. It exercised
  a fixture provider and did not connect the Settings UI to either real CLI. The root-owned
  attestation for `harness-credential-proof` is present on the arm64 host. The current regular
  desktop login fails `requireProvisionedLogin()` as expected. [Tauri 12 verification](../reports/tauri-12-credential-reauthentication-implementation-report.md)
- Tauri 15 and 16 provide editable preferences and a tested disposable launcher. They grant no
  agent detection, login, or execution authority. [Settings parity audit](../reports/tauri-settings-parity-audit.md), [Tauri 16 results](../reports/tauri-16-disposable-settings-behavior-implementation-report.md)
- Claude Code keys macOS Keychain entries to `CLAUDE_CONFIG_DIR` when set. Its fallback file also
  uses that directory. Anthropic requires account sign-in to complete in its own flow. The user
  signs directly into the unmodified CLI, and Harness neither obtains nor intermediates its
  account credentials. [Claude Code authentication](https://code.claude.com/docs/en/authentication), [Anthropic authentication terms](https://code.claude.com/docs/en/legal-and-compliance)
- Codex supports `cli_auth_credentials_store = "file"` under a private `CODEX_HOME`. Sign-in
  uses the official browser flow. Verify that the installed CLI obeys the private configuration
  and credential-store mode with the exact version used in the native proof. [Codex authentication and credential storage](https://learn.chatgpt.com/docs/auth#credential-storage)

## Ordered tasks

### 1. Add a fail-closed opt-in and preflight

- Add an explicit `--agent-sign-in` disposable mode in `scripts/tauri-dev-shell.mjs`. Reuse the
  eligibility conditions from `scripts/tauri-credential-smoke.mjs` and the native Tauri 12 check.
  Require the attested non-admin graphical macOS test login before starting the agent connection
  service. Reject root, the regular account, an inactive console login, missing or replaced
  attestation, both imported modes, GitHub fixtures, and arbitrary checkout or profile paths.
- Run in a dedicated authentication-only session. Disable general terminals, workspace
  mutations, project registration, and external app actions in this mode. The existing terminal
  runs with the same user privileges as the sidecar, so a private directory alone cannot protect
  credentials from that terminal. Keep the default disposable workspaces and terminal mode intact.
- Validate exact provider executables and supported CLI versions under the test account. Avoid
  ambient `PATH` search at request time, live CLI configuration, automatic installs, and renderer
  arguments for executable, command, path, environment, provider endpoint, or browser URL.
- Check launcher arguments and admission with offline fixtures and verify regular-account denial
  without running either provider command. Both native layers and Node must enforce their own
  relevant route and owner constraints.

### 2. Wire provider-owned sign-in and minimal status

- Reuse existing typed command and stream contracts where their inputs and outputs suit the
  boundary. `harness:list` may return verified installed and authenticated booleans, with a
  bounded version if checked. Allow `onboarding:login` only for Claude Code and Codex CLI with
  the exact supported request. Emit fixed progress and authenticated outcome frames. Reject
  terminal `started` and `data` frames, API key methods, other providers, and foreign owners.
  A disconnect route, if needed, uses an append-only typed contract with a provider enum.
- Launch only fixed commands in the isolated native session. The user's browser or native CLI
  terminal handles the provider instructions and interaction. No raw CLI output or stdin reaches
  the bridge. General PTY routes remain unavailable. Honor user initiation for the browser or
  native CLI handoff and permit at most one active attempt. Use verified status rather than
  successful process exit alone to report **Connected**. Report absent binaries, expired or
  cancelled attempts, account denial, and local failures using fixed status messages.
- Start providers with a minimal environment and private working directory. Claude uses a
  launcher-created `CLAUDE_CONFIG_DIR`; Codex uses a separate `CODEX_HOME` containing the pinned
  credential store policy. Scrub ambient API keys, OAuth tokens, user configuration overrides,
  provider endpoint overrides, and secret-store variables. Keep credentials, session URLs,
  codes, labels, and raw CLI output out of SQLite, logs, reports, and all broker frames.
- Reuse the existing Agents tabs and preference editors. Show real state and Connect, Refresh,
  Cancel, or Disconnect as applicable. Preserve pending state across render changes and ignore
  results from an obsolete view or generation. Make clear that the disposable connection grants
  no authority to run an agent turn.

### 3. Prove ownership, recovery, and disposal

- Model one attempt with explicit starting, awaiting provider, connected, cancelled, failed, and
  cleanup outcomes. Fence duplicate launches and keep process ownership through cancellation and
  shutdown. Reconcile a lost reply against an authenticated status probe without replaying sign-in.
- Reserve and pin provider directories and state before any CLI launch. Claude's Keychain entry
  must remain associated with the exact disposable directory. Clean it using the provider's own
  logout under that directory and verify disconnected state. Keep a private, content-free
  recovery record if the owner dies before cleanup and resolve it before granting a new attempt.
  Account or directory identity mismatch fails closed. Never enumerate, read, or clear unrelated
  Keychain entries. For Codex, reap processes before deleting its private credential store.
- Test deterministic mocked CLI and status flows with a secret canary that never appears at the
  renderer, bridge, log, or evidence boundary. Include cancellation before and after a provider
  outcome, duplicate starts, stale completion, `SIGTERM`, a sidecar crash, shutdown while the
  provider is pending, mismatched cleanup authority, and a new run starting signed out. Recheck
  denial of terminal, imported profiles, arbitrary paths, and malformed responses.

### 4. Verify the packaged app and record the handoff

- Run the real renderer on the attested macOS test login using separate test accounts for Claude
  Code and Codex. The human tester completes each official CLI sign-in. Verify state in Settings,
  reload, sidecar crash/restart, disconnect, and deterministic cleanup. Compare account and
  credential-store isolation with disposable controls. No personal Harness or CLI profile is
  used for comparison. Capture only fixed outcomes, counts, versions, and booleans.
- Run deterministic renderer, transport, sidecar, launcher, and Rust tests, `npm run
  tauri:dev:typecheck`, Rust fmt/Clippy with warnings denied, `bash ci/harness-gates.sh`, prior
  Settings/workspace and both imported-mode smokes, `git diff --check`, and the protected path
  comparison. Record the exact source, provider versions, technical review, and named human
  review. Keep an unobserved native sign-in marked pending.

## Acceptance criteria

- The disposable Agents panel connects each real provider using its official CLI and shows
  verified status in the same Settings view. Failure and cancel keep the UI usable.
- The regular login, default disposable shell, and imported modes cannot trigger the provider logic.
  Credentials and auth output never cross into the renderer or evidence.
- Connections survive a reload and supervised sidecar restart within the same session. Logout or
  cleanup removes the disposable credentials only. A new fixture starts disconnected, including
  after recoverable interruption.
- Electron, pre-existing development modes, frozen contracts, and native capability files remain
  intact. Production Tauri remains **NO-GO**.
