# Gemini/Kimi worker routing — implementation report

## Status

**Implemented; final review rerun pending.** The product surface, provider transports, routing,
evidence, dashboard, migration, and deterministic coverage are implemented, and the final gate
passes. The user explicitly accepted a v1 threat model that excludes a malicious process already
running as the same OS user and deliberately racing Harness's random temporary pathname. A human
heightened-scrutiny review remains required before merge.

Plan: [`plans/gemini-kimi-worker-routing-plan.md`](../plans/gemini-kimi-worker-routing-plan.md)

## Delivered

- Append-only delegation settings, DTOs, event, provider status, monthly usage, and typed IPC.
- Project-local settings UI with independent default-off roles, provider/model selection, threshold,
  CLI guidance, and content-egress disclosure.
- Gemini headless JSON/stdin and Kimi ACP embedded-resource adapters with private worker homes,
  bounded output, cancellation, protocol checks, permission denial, and Kimi session deletion.
- Run-scoped authenticated MCP broker, Claude enforced large-read hooks, Codex advisory routing,
  manual-turn scoping, plan-mode writer omission, and visible fail-open degradation.
- Bounded workspace reads with canonical secret-path filtering, symlink/binary/private-key rejection,
  hash-labelled untrusted blocks, and source-echo defenses.
- Creation-only `code_write`: existing targets are rejected before provider invocation. Windows
  rejects before reference reads or provider egress. POSIX publication uses pinned helper processes,
  no-replace linking, cancellation, deadlines, and inode-aware cleanup defenses.
- Migration 0021, metadata-only invocation persistence, transcript evidence cards, monthly Usage
  aggregates, estimate labels, and benchmark fixtures.

## Validation evidence

- `bash ci/harness-gates.sh`: **PASS**
  - 172 test files / 1,692 tests passed.
  - Production Electron/Vite build passed.
  - Dispatch isolation and dependency verification passed.
- Focused delegation verification: 16 files / 238 tests passed.
- Latest focused writer/provider suite: 3 files / 82 tests passed.
- Dependency audit remains advisory: 42 repository findings (21 moderate, 16 high, 5 critical).
- Real Gemini/Kimi smoke tests were not run because the CLIs are absent; fake executable/ACP
  protocol tests cover the plan-permitted automated path.

## Review and verification

- Earlier named heightened-scrutiny AI review: **FAIL under a malicious same-user race model**.
- Earlier independent acceptance verifier: **INCOMPLETE under the same model**.
- Review and verification against the user-approved v1 boundary: **pending rerun**.
- Required human security reviewer: **outstanding**.

The accepted residual is an intentionally racing same-user process replacing the visible temporary
pathname after descriptor identity validation but before `linkSync()`, or between identity checking
and cleanup. This does not permit overwriting an existing target. The v1 boundary continues to
protect accidental/conventional concurrency, workspace-controlled paths, symlinks, cancellation,
and provider failures. A future native descriptor-based publisher can remove the residual.

## Deviations and rollout notes

- User-approved v1 scope: writers create new files only; existing-file modification is deferred.
- User-approved v1 threat model: malicious same-user directory-watcher races are excluded; this is
  documented rather than represented as a guarantee.
- Windows `code_write` is fail-closed before any source access or provider egress pending equivalent
  platform security evidence.
- Kimi source-processing workers require environment API-key authentication and an explicit model;
  ambient profile-only login is deliberately unsupported to preserve the private-home boundary.
- No source bodies, generated content, prompts, stderr, or capability tokens are persisted.

## Orchestration summary

| Stage | Result |
| --- | --- |
| Contracts/settings/backend | Implemented |
| Renderer/evidence/dashboard | Implemented |
| Independent tests | Implemented |
| Full repository gate | Passed |
| Repeated security remediation | Seven prior finding groups fixed |
| Earlier named security review | Failed under malicious same-user race model |
| Earlier independent verification | Incomplete under the same model |
| User threat-model decision | Same-user malicious race explicitly excluded for v1 |

## Remaining release requirement

Rerun named AI review and independent verification against the approved boundary, then obtain the
repository-required human security approval. A native per-platform publisher remains a future
hardening option rather than a v1 blocker.
