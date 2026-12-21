# macOS login shells

## Execution Strategy
Sequential. Reproduce the missing login profile in a real macOS PTY, change the default interactive launch only, then verify the same test and run the full gate.

## Acceptance
A new macOS tab reads the user's login profile and remains interactive in the workspace. Explicit command arguments, saved actions, managed scripts and other platforms keep their existing behavior. Leave v0.0.8 unchanged.
