# Tauri 12 credential reauthentication evidence

**The native arm64 Keychain preflight, all five process-crash cases, and Electron rollback
passed in the disposable macOS account. Production Tauri remains NO-GO.**

On 2026-11-26, a non-admin disposable account was provisioned with the root-owned attestation
and a one-shot job that runs the Keychain preflight before the crash and rollback matrix.
The job started on the account's first graphical login. The packaged actor returned
`invalid_fixture` during preflight, and the runner stopped before the matrix. The public
result identifies the failure category. A metadata-only inspection found that macOS created
the disposable login Keychain with mode `0644`. The runner requires `0600`, and it stopped
before capturing the Keychain baseline or creating either test keychain. The retry set `0600`
on that one verified file before preflight. The same locally signed bundle then passed both
the standalone preflight and the full matrix. Both successful runs reported removal of their
temporary fixtures. The retry launcher was retired, and a process check found no remaining
Tauri or Electron proof processes.

| Check | Result |
| --- | --- |
| Durable transition and replay | Passed 16 Rust lifecycle tests using an injectable provider and real temporary journal files. They exercise all five interruption checkpoints, reopen, unknown or foreign state, exact deletion, and rollback. Accepted submissions stay consumed after compensation, rollback, and provider-open failure. |
| Runner and legacy SecretStore tests | Passed 21 focused Vitest tests. The runner rejected arbitrary paths and duplicate-key or credential-bearing output frames. |
| Fresh disposable Electron readback | Passed. A copied Electron process seeded the generated profile and a fresh one read its actual integration reference through `SecretStore` with the injected AES-GCM adapter. The SQLite database and ciphertext remained byte-identical. An independent run rejected a wrong fixture key. |
| Provider eligibility | The development login returned the redacted `ineligible` result before the runner staged a native provider operation. |
| Signed packaged eligibility | A locally ad-hoc-signed arm64 bundle independently returned `ineligible` through its private native entry. The refusal happened before the Keychain adapter could run. |
| Packaged Keychain write, relaunch, and deletion | Passed on native arm64. Verified replacement readback in a new process, exact-item deletion, same-account decoy preservation, and a clean disposable default. |
| Native process-kill matrix | Passed all five checkpoints: write intent, item written, connected published, rollback intent, and item deleted. |
| End-to-end rollback | Passed. Fresh Electron processes read the original fixture credential and the rehearsal verified unchanged database and ciphertext bytes. |
| Independent native rerun | Passed on 2026-11-26. The verifier observed fresh Tauri and Electron proof processes under the disposable login, checked the redacted result records, and confirmed preflight, all five crash cases, rollback, and cleanup. |
| Named human security review | Sebastian Romero approved the disposable-profile security boundary on 2026-11-26. |

Independent technical review passed after the replay, login environment, and child cleanup
fixes. Independent local verification reproduced the runner refusal and the standalone
Electron fixture readback. The independent native rerun used macOS 26.6.2 on arm64, Node
22.12.0, and Electron 43.1.0. The verifier independently checked the strict macOS signature
and SHA-256 of the same ad-hoc-signed Tauri executable used by both runs
(`dc44b74cbeb506a69490c9de51281d4ad96f614c8a2d4f85f3b7bda3add72cbc`). The packaged
proof rejected an ordinary login. After the rerun, the temporary fixture snapshot matched its
starting state, the private runner session was removed, and macOS reported that the verification
launcher was unloaded. No proof processes remained.

The Electron fixture uses the existing app storage path with isolated test encryption. The
native arm64 matrix exercised Security.framework, item isolation, locked-provider behavior,
process death, and rollback. The evidence covers the disposable account and profiles only.
