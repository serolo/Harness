# Implementation Report: Skills Chat Discovery and Usage Hints

## Plan

`plans/skills-chat-discovery-plan.md`

## Orchestration

**Mechanism:** sequential subagents (the experimental team flag was enabled, but no TeamCreate capability was available)

| Agent / role | Task(s) | Outcome |
|---|---|---|
| test-author | Failing-first native discovery and composer regression coverage | DONE — red states reproduced for duplicate, namespace, enablement, path, tooltip, keyboard, and hint behavior |
| coder | Shared metadata, native deduplication, tooltip, ghost hint, keyboard interaction, subsystem docs | DONE |
| frontend-designer | Read-only visual/accessibility review | DONE — two P2 issues found and corrected before the full gate |
| code-review | Security, provider semantics, worktree behavior, and final diff review | PASS — no open findings |
| verifier | Independent acceptance criteria and gate reproduction | PASS — complete with non-blocking concerns |

## Tasks Completed

| # | Task | Status | Notes |
|---|---|---|---|
| 1 | Extend native skill metadata and remove exact duplicates | DONE | Added bounded `argumentHint` parsing; enabled active-plugin roots; qualified plugin namespaces; canonical path confinement; and exact identity coalescing while preserving real collisions |
| 2 | Add skill details and argument usage to the chat composer | DONE | Added full hover/focus details, muted non-input usage text, and keyboard-reachable listbox options |
| 3 | Document and run the feature gate | DONE | Subsystem invariants recorded; focused and full gates pass |

## Files Changed

- **Created:** `plans/skills-chat-discovery-plan.md`
- **Created:** `reports/skills-chat-discovery-implementation-report.md`
- **Modified:** `src/shared/slash.ts` — append-only optional argument usage metadata
- **Modified:** `src/main/slash/native.ts` — bounded frontmatter/settings/registry parsing, qualified enabled-plugin selection, canonical path confinement, and native catalogue identity coalescing
- **Modified:** `src/main/slash/native.test.ts` — active-vs-stale plugin, namespace collision, disabled plugin, escaped path, native command, and argument-hint regression coverage
- **Modified:** `src/renderer/components/ui/Tooltip.tsx` — direct interactive trigger support
- **Modified:** `src/renderer/features/chat/Composer.tsx` — detailed skill tooltip, muted ghost usage, and keyboard/listbox semantics
- **Modified:** `src/renderer/features/chat/ChatPanel.test.tsx` — tooltip, ghost-hint submission safety, and keyboard interaction coverage
- **Modified:** `src/main/slash/AGENTS.md` — duplicate identity and non-submitted usage-hint invariants

## Validation Gate Results

| Gate | Result |
|---|---|
| format | PASS |
| lint | PASS |
| typecheck | PASS |
| tests | PASS — 172 files / 1,716 tests; focused feature suite PASS — 129 tests |
| build | PASS |
| dispatch isolation | PASS |
| dependency verification | PASS (Node engine warning only; no dependency added) |
| dependency audit | ADVISORY — existing repository findings reported by `npm audit`; non-blocking and unrelated to this dependency-free change |

## Acceptance Criteria

- [x] Exact duplicate native skills with the same name, source, provider, and scope appear once in chat autocomplete.
- [x] Same-name skills from different sources or scopes remain individually selectable with provenance visible.
- [x] Claude plugin skills retain their manifest namespace, and same-leaf skills from different plugins remain distinct.
- [x] Installed-but-disabled plugins and registry paths escaping Claude plugin storage stay out of the catalogue.
- [x] Project/local Claude plugins remain enabled and qualified when Harness runs from a linked worktree.
- [x] Hovering or keyboard-focusing a skill row reveals its full, untruncated description and origin details.
- [x] Selecting a skill with `argument-hint` shows the usage suffix in muted text without adding it to actual composer input.
- [x] The muted usage hint disappears when the user starts entering arguments and is never submitted to the provider.
- [x] `*.test.ts(x)` coverage exercises duplicate removal, details, argument hints, and keyboard interaction.
- [x] `src/shared/**` changes are append-only and renderer hardening remains intact.
- [x] All blocking validation gates pass.

## Issues / Deviations

- The UI review found the initial hint color too faint and the tooltip unreachable through the real keyboard path. The implementation was revised to use `text-fg-3` and roving option focus with listbox semantics before the full gate.
- The first code review found that first-path deduplication could retain stale cached plugin content. Discovery now treats Claude's bounded, validated `installed_plugins.json` entries as authoritative and ignores inactive caches/marketplace checkouts; a failing-first regression covers both skill metadata and native command templates.
- The same review found that Tab handling also intercepted Shift+Tab. Backward navigation now remains native and is regression-tested.
- The final review then identified missing Claude plugin namespaces, enablement filtering, and install-path confinement. Discovery now follows per-plugin settings precedence, reads the manifest namespace for `/plugin:skill`, confines canonical plugin roots/components, and rejects symlink escapes; failing-first regressions cover every case.
- The worktree re-review identified that Claude project settings and plugin scope come from the main checkout. Discovery now resolves bounded linked-worktree `.git`/`commondir` metadata and tests both project and local scopes.
- The first full-gate rerun hit one unrelated `DiffService.watch` timing failure. That test passed in isolation and the complete gate passed on rerun (172 files / 1,714 tests).
- Existing React `act(...)` warnings remain in the broad ChatPanel suite; all tests pass and this change did not introduce a new failure.
- The repository stores rules under `.claude/rules/` although the root agreement references `.Codex/rules/`; the existing files were used.

## Heightened-scrutiny paths touched

None of the named heightened-scrutiny paths. The existing `slash:list` payload gained one optional bounded display-only field; no IPC channel, preload surface, process execution, database, secret, update, or workspace mutation capability changed.

## Completion

All tasks done; code review PASS; independent verification PASS; all blocking gates green.
