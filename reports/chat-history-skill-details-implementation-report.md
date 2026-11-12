# Implementation Report: Chat History Skill Details

## Outcome

Implemented chat-history exploration for invoked native skills. A uniquely resolvable leading skill token is now an accessible hover/focus trigger that shows the current catalogue description, origin, and usage while preserving the rest of the original Markdown message.

## Implementation

- Added `SlashCommandDetails.tsx` as the shared details presentation and command-identity seam used by both composer autocomplete and chat history.
- Loaded the existing typed `slash:list` catalogue once per transcript workspace lifecycle and guarded against stale async results after workspace changes.
- Enriched only exact leading `/` or `$` invocations, including qualified `:` names, when the turn provider and current catalogue resolve to exactly one native skill.
- Preserved the original Markdown parse and substituted only the leading plain-text token, so trailing arguments, line breaks, links, and block semantics remain unchanged.
- Added pointer hover, keyboard focus, Escape dismissal, accessible trigger/content association, and a viewport-bounded scrollable details surface.
- Kept missing, stale, ambiguous, provider-mismatched, non-skill, lookup-failure, non-leading, assistant, and code occurrences as ordinary readable text.
- Documented the current-catalogue and no-per-hover-lookup invariant in the chat subsystem agreement.

No shared contract, preload, IPC handler, main-process, database, migration, renderer-hardening, or dependency changes were required for this feature.

## Files

- `src/renderer/features/chat/SlashCommandDetails.tsx`
- `src/renderer/features/chat/Composer.tsx`
- `src/renderer/features/chat/Transcript.tsx`
- `src/renderer/features/chat/UserMessage.tsx`
- `src/renderer/features/chat/markdown.tsx`
- `src/renderer/features/chat/ChatPanel.test.tsx`
- `src/renderer/features/chat/AGENTS.md`
- `plans/chat-history-skill-details-plan.md`

## Validation Evidence

- Focused history behavior: 4/4 tests passed.
- ChatPanel plus Markdown regression coverage: 115/115 tests passed.
- Fast gate (`format lint typecheck`): passed.
- Full `bash ci/harness-gates.sh` rerun: passed.
  - 172 test files passed.
  - 1,720 tests passed.
  - Electron/Vite production build passed.
  - Dispatch isolation passed.
  - Dependency verification passed.
- `git diff --check`: passed.

The first full-suite attempt had one failure in an existing timing-sensitive `DiffService.watch` test. That test passed immediately in isolation (1/1), and the required full gate was rerun from the start and passed all 1,720 tests, including that test.

Existing React `act(...)` warnings and the repository's non-blocking `npm audit` advisory remain visible in gate output. This feature adds no dependencies and does not touch the affected dependency surface.

## Independent Review

- Test author: wrote failing-first integrated coverage and a Markdown regression before implementation.
- Frontend design review: initially found that reparsing the post-token remainder could change Markdown semantics; implementation was corrected to parse once and substitute within the first plain-text node. Re-review passed with no remaining visual or accessibility findings.
- Code review: pending.
- Completion verification: pending.

## Scope Notes

The working tree already contained unrelated skill-discovery work and an approve-plan fix. Those edits were preserved and were not reverted or attributed to this feature.
