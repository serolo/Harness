# Review: Skills Chat Discovery and Usage Hints

## Verdict

PASS

## Findings

No open findings.

## Resolved Findings

- Stale cache/marketplace copies could win discovery: resolved by using bounded active install records.
- Claude plugin namespaces were lost and same-leaf skills collapsed: resolved by retaining manifest-qualified names such as `/qa:ticket-verification`.
- Installed-but-disabled plugins appeared: resolved by applying per-plugin user, project, local, and managed settings precedence.
- Registry paths and recursive symlinks could escape plugin storage: resolved with canonical root/component confinement.
- Project/local plugins disappeared in linked worktrees: resolved through bounded `.git`/`commondir` main-checkout discovery and canonical project matching.
- Shift+Tab was intercepted and skill details were not keyboard reachable: resolved with roving listbox focus while preserving native backward navigation.

## Acceptance Criteria

- Duplicate entries are removed without hiding distinct provider namespaces or scopes.
- Hovering or keyboard-focusing a skill shows its complete description, origin, and usage.
- Selecting a skill shows a muted argument hint that never enters textarea state or the provider payload.

## Evidence

- Focused feature suite: PASS — 129 tests.
- Full repository gate: PASS — 172 files / 1,716 tests, build, dispatch isolation, and dependency verification.
- Dependency audit remains advisory with pre-existing repository findings; no dependency was added.

## Heightened-Scrutiny Paths

None of the repository's named heightened-scrutiny paths were changed. Main-process filesystem discovery received an explicit security review; paths and settings payloads are bounded and no filesystem path crosses to the renderer.
