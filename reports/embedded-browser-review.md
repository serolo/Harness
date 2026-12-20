# Review of embedded web validation

## Verdict

Local security review passed after changes. The independent reviewer was `security_review`. The `verify` agent also checked completion and identified a route masking gap. Human review of the privileged boundaries remains required before merge.

## Findings and fixes

| Severity | Location | Finding and resolution |
| --- | --- | --- |
| High | src/main/browser/session.ts | A canceled navigation could display another site while granting access to the prior document. Keep the committed address until navigation completes and compare the displayed URL with the guest before sharing. Covered by the wrong-site grant test. |
| High | src/main/ipc/register.ts and src/main/harness/turnPreparation.ts | Asynchronous project setup could allow the external Chrome preference to take effect after sharing stopped. Snapshot the panel and grant at submission. Revocation invalidates that captured grant. A regression test reproduced this before the fix. |
| High | src/main/browser/session.ts | Back skipped an agent-triggered single-page navigation. Traverse exact history indexes. The original failing Playwright scenario now goes back and forward. |
| High | src/main/browser/service.ts | A delayed launch could carry over to a replacement panel in the same chat. Bind the request to the first panel before database lookups and cancel it on close or replacement. The regression test reproduced the issue and now passes. |
| Medium | src/main/ipc/register.ts | Closing the guest after archive now covers both the command and streaming path. |
| Medium | src/main/browser/actions.ts | A short code following a compound password-reset route survived masking. Suppress the remaining path after authentication segments. Tests cover reset, invitation, authentication and project routes. |
| Low | src/shared/ipc.ts | Replaced inline type imports with an appended type declaration import. Existing definitions remain untouched. |

## Heightened scrutiny

- **IPC and preload** — The app uses the existing generic typed bridge and error boundary. The owner window, main frame, chat, workspace and mount are checked. The guest has a separate sandboxed preload with fixed commands and no window API.
- **Opening on demand** — `security_review` passed the revised launch flow. The first valid navigation requests a panel in the active chat. Only the matching mount can acknowledge the request. The service waits for a visible, loaded page on the intended origin before allowing subsequent actions. A timeout, interrupted turn or panel replacement cancels the pending request. The settings hint explains that embedded browser support takes precedence over external Chrome.
- **Automatic sharing** — `security_review` passed the grant changes and the canceled-navigation follow-up. The address bar selects an origin. Only a loaded, visible document matching that origin receives automatic access. Pausing survives navigation. A different origin after a redirect or a canceled cross-site load requires resuming on the displayed site. Reattaching creates fresh access for future turns and leaves old turns revoked.
- **Password entry** — `security_review` passed the follow-up. Shared turns can fill password controls. Inspection identifies the field without reading its value, and password actions stay out of the journal. Origin and chat checks still apply. A site that displays credentials in ordinary page text can expose them during inspection. Chat and provider history can retain credentials provided to an agent.
- **Process and credentials** — The per-turn MCP service uses the existing provider configuration paths, a random credential and a local socket. It exposes five fixed operations. Interrupted and completed turns lose their service. No raw script tool or remote debugging listener was added.
- **Knowledge and local storage** — Main creates a pending proposal tied to the resolved project. Captured steps exclude user-entered field values and page text. Route patterns and test IDs still require human inspection because a site can put private data in otherwise ordinary words.
- **Build** — Electron Vite emits a separate guest preload and stdio entry. No package, lockfile or schema change was needed.

## Verification scope

The built-app test covers an isolated local fixture with a deterministic provider using the shipped MCP client transport. It exercises manual and agent interactions, masked history, approval, search and teardown. This test does not measure live model token usage or third-party site compatibility.
