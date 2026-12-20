# Embedded web validation

## Goal and plan

[Implementation plan](../plans/embedded-browser-plan.md). A manual chat and its user can test the same web page inside the workbench. A user can propose the validation path to project Knowledge for future search.

## Implementation

Parallel subagents handled the guest, provider and panel independently. The lead integrated the app, contracts, IPC, proposal and Electron scenario. A separate test author, security reviewer and verifier checked the work.

| Area | Files | Outcome |
| --- | --- | --- |
| Typed boundary | src/shared/browser.ts, src/shared/ipc.ts, src/shared/harness.ts, src/main/context.ts, src/main/index.ts, src/main/ipc/register.ts | Appended commands and events, owner binding, same-chat checks and cleanup through the existing renderer client and preload. |
| Browser | src/main/browser/{actions,session,service,knowledge}.ts, src/preload/browser.ts | Sandboxed page, private partition, origin grant, history, manual interaction capture, reviewed summary. |
| Agent | src/main/browser/{broker,protocol}.ts, src/main/browser-mcp.ts, src/main/meta-harness/proxy-client.ts, src/main/harness/{turnPreparation,supervisor,parser,codex}.ts, electron.vite.config.ts | Manual Claude Code and Codex turns get inspect, navigate, click, fill and check tools only when shared. Suppress external Chrome while the panel is open. |
| Interface | src/renderer/app/AppLayout.tsx, src/renderer/features/browser/{BrowserPanel.tsx,useBrowser.ts}, src/renderer/features/settings/fields.ts | Browser launcher, navigation, share/revoke, bounded step review and proposal submission. |
| Evidence | src/main/browser/{privacy,service}.test.ts, src/preload/browser.test.ts, src/main/harness/{turnPreparation,supervisor}.test.ts, src/main/harness/e2e-meta.ts, e2e/browser.spec.ts | Regression cases and built-app validation with an isolated Git project and local test server. |
| Documentation | README.md and the browser, harness, knowledge and renderer app AGENTS.md files | Usage, privacy and lifecycle rules. |

## Behavior demonstrated

With the panel closed, the Playwright test sends one chat message. The deterministic provider calls the shipped browser navigation tool to open the local site and completes sign-in and checkout within that same turn. The test then closes the browser and repeats checkout starting from a manually opened page.

The Playwright scenario opens the panel, rejects a file URL, waits for automatic sharing, checks that the HTTP guest lacks Harness and Node globals, and clicks a preview control with native input. A deterministic chat provider starts the shipped MCP server, identifies a password input, fills a generated test value and verifies sign-in on a local fixture. It then fills an item, submits the test order and checks for confirmation. The recorded route changes to `/orders/:id`. The proposal contains the sign-in click, ordered checkout controls and the user's note. It omits the password control, typed values, host, numeric ID, query and fragment. The test checks that search returns no match before approval and a validation page after approval. Returning from review restores sharing. The test pauses sharing, traverses both history directions, resumes sharing and closes the guest.

## Tradeoffs

- The temporary panel isolates authentication from personal Chrome. Agents can fill passwords on the shared origin. Users can pause automatic sharing before loading a page to sign in manually. Switching tools or chats ends the browser session. Browser tools become available on the next eligible manual turn.
- Agent interactions target the top-level document. Popups, downloads, device access and arbitrary scripts are unavailable. Complex third-party widgets, cross-origin frames and visual pixel comparisons may need manual checks.
- Accepted paths are searchable with the existing context budget. Token savings depend on the provider finding and using a relevant path. No live provider cost comparison was performed.
- The short structural record cannot classify every site-specific identifier. Review route names, test IDs and free-form notes before saving.
- No database migration or new dependency. [Security review](embedded-browser-review.md) covers IPC, guest isolation, process execution, secrets and the build.

## Verification

- The named security reviewer `security_review` confirmed the navigation, grant timing, archive and lint fixes. The independent `verify` review confirmed the privacy fix.
- Claude Code and Codex turn tests verify lazy launch and broker revocation. The renderer test checks that unrelated chat requests are ignored and React StrictMode acknowledges a single mount. A delayed request initially survived panel replacement. The new regression test now passes and `security_review` confirmed the fix.
- Automatic sharing initially failed the new service tests. The tests now cover a committed address, fresh access after reattachment, stale turn rejection, manual pause before and after loading, canceled cross-site loads and redirects.
- The password regression tests first reproduced the injected prohibition for both providers and the hidden input in the guest. All 52 focused tests passed after the changes, including filling by inspection handle and checking for disclosure of both the initial and replacement values.
- The initial history test timed out on Back. It now passes after direct indexed navigation. The grant timing and compound route regressions each failed before their fixes and passed after them.
- All 9 tests in the unrelated delegation broker file passed in isolation after a timing failure in a parallel run. The full rerun used five Vitest forks, with no changes to that test or any timeouts.
- Formatting, lint, TypeScript, production build and dispatch isolation passed in an isolated copy. Vitest reported 2,297 passed and 3 skipped across 226 files. Both modified existing shared contracts show zero deletions. The generic invoke and event bridge remains frozen.
- Dependency verification passed. The advisory audit reported 53 findings in the unchanged dependency tree (30 moderate, 16 high, 7 critical). No forced upgrades were applied.
- Final Playwright run on the production build passed all five checks in browser, boot and IPC specs in 5.8 seconds. The browser scenario took 3.1 seconds.

**Verified locally.** Human security review remains a pre-merge step.
