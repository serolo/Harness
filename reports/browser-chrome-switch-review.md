# Review of the browser switch

## Verdict

The independent security reviewer `security_review` passed the revised changes. Human review of settings, browser authority and provider execution remains a pre-merge step.

## Findings and resolution

| Severity | Location | Finding and resolution |
| --- | --- | --- |
| High | src/main/browser/protocol.ts L6, src/main/harness/parser.ts L462–495 | Native Chrome tool calls exposed raw inputs and page results to the transcript recorder. Recognize both Claude MCP name forms and filter inputs, permission details and matched results. On Chrome turns, omit results with no matching tool because the extension supplies no privacy marker. |
| Low | src/renderer/features/settings/fields.ts L104 | Clarify that Claude can use the signed-in Chrome session. The switch also explains that Codex loses browser access. |

The reviewer reran nine synthetic cases covering native and dotted tool names, delayed and duplicate results, cache eviction and missing identifiers. No sensitive test values passed through the protected events. Ordinary paired tool results and coarse activity remained visible.

## Heightened scrutiny

- **Settings and browser permissions.** Only the validated global user preference chooses Chrome. Browser revocation runs on startup and before change notification. A captured page or pending launch cannot regain authority after changing settings.
- **Provider execution.** Harness uses its existing discrete Chrome argument for eligible manual Claude turns. Both Claude launch paths apply transcript filtering. The selection is frozen at send time and cannot be triggered by a project or by a failed embedded browser launch.
- **Renderer and IPC.** The existing typed bridge remains intact. Main enforces the preference even for direct commands. The renderer drops disabled launch requests, hides the tool and unmounts the guest. Shared types, preload and database are unchanged.

The separate verifier checked 120 focused privacy, parser, command and turn tests. Live extension authentication and browsing with a real account were outside the isolated tests.
