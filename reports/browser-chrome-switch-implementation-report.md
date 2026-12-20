# Implementation report for the browser switch

[Plan](../plans/browser-chrome-switch-plan.md) · [Review](browser-chrome-switch-review.md)

## Behavior

**Settings → Agents → Disable built-in browser** closes the temporary page across workspaces. The switch reuses the global Claude in Chrome opt-in, so existing choices carry over. Fresh installations keep the built-in browser. Manual Claude Code messages outside plan and read-only modes request Chrome from the next turn. Codex has no replacement browser. Restoring Browser leaves the old page closed.

## Implementation and verification

Parallel subagents split the main process, renderer and tests. The lead integrated and exercised the built app. An independent reviewer found a privacy issue and a separate coder fixed it against failing regression tests.

| Area | Implementation | Evidence |
| --- | --- | --- |
| Selection | src/main/harness/turnPreparation.ts L99–144 and L234–272 | turnPreparation.test.ts reproduces the former conflict. The new cases verify user-only selection, sent-message snapshots, plan and read-only exclusion, Codex exclusion and reserved-server filtering. claude-code.test.ts verifies the single native flag. |
| Revocation | src/main/browser/service.ts L90–122, L200, L293, src/main/index.ts L449–455 and src/main/settings/index.ts L186–214 | service.test.ts covers the active page, pending reveals, discarded launches and stale grants. settings/index.test.ts covers synchronous writes and invalid values. |
| Settings | src/renderer/features/settings/fields.ts L101–104, SettingRow.tsx L71–112, SettingsPanel.tsx L769–825 | SettingsPanel.test.tsx verifies search, accessible label, description and keyboard activation. |
| Workbench | src/renderer/app/providers.tsx L28–105 and AppLayout.tsx L319–391, L689, L1056 | AppLayout.nav.test.tsx covers live closure and late reveal events. e2e/browser.spec.ts checks native guest teardown, reload and restoration via Space. |
| Privacy | src/main/browser/protocol.ts L6–13, src/main/harness/claude-code.ts L236 and L437, parser.ts L172–186 and L462–495 | browser/privacy.test.ts reproduced four failures. Both native Chrome naming conventions, missing IDs, cache eviction and delayed results now have regression cases. Matched ordinary results remain visible. |
| Documentation | README.md, browser, harness and renderer app AGENTS.md, settings/CLAUDE.md | Describes switching, prerequisites, authority and privacy. |

## Scope and tradeoffs

The existing typed settings bridge, sandbox, shared contract and database are unchanged. The setting affects Harness launches and leaves external Claude configuration alone. Signed-in Chrome extension connectivity was not tested. The built-app scenario uses an isolated user profile, a deterministic provider and a local website. An additional isolated startup check verified a saved opt-in blocks direct browser IPC and that external file changes restore and hide the tool.

Chrome results lack a Harness marker. On Chrome turns, a tool result without a known call is omitted from Harness history because it could contain page data. This can hide an unrelated result if it arrived late. User and assistant messages and provider-side history are outside this filter.

## Validation gate

| Check | Result |
| --- | --- |
| Format, ESLint, TypeScript | Passed |
| Vitest under Electron | 2,309 passed and 3 skipped, using five forks |
| Production build, dispatch isolation, dependency verification | Passed |
| Advisory audit | 53 existing findings in unchanged dependencies, including 7 critical and 16 high |
| Playwright browser, boot and IPC | All 5 passed in 10.3 seconds on the isolated rerun. An earlier boot check timed out waiting for a window while dependency verification was rebuilding native modules. No timeouts or assertions changed. |
| Named review | Passed after the privacy fix. Human review remains a pre-merge step. |

**Verified locally.** The reversible setting, browser shutdown and Chrome routing meet the acceptance criteria. The app was built locally and no release was published.
