# macOS login shell implementation

Followed the [sequential plan](../plans/macos-login-shell-plan.md). The regression test in
`src/main/pty/index.test.ts` failed with `login=off interactive=on` before the fix.
It passed after the change to `src/main/pty/index.ts`. Documented startup behavior in
`src/main/pty/AGENTS.md`.

## Verification

Launched the production build under Electron with Playwright, an isolated profile, zsh
and a temporary Git repository. Created a workspace and opened a real terminal through
`window.api`. The shell reported `login=on interactive=on`, put the directory from the
test profile first in PATH and started in the new worktree. The PTY suite also confirmed
that explicit arguments and saved actions retained non-login behavior.

## Process and terminal execution review

Reviewed the workspace and onboarding call sites and the managed script launch path.
Only the default macOS shell receives the fixed argument array `['-l']`. No workspace
values are interpolated into commands. Environment merging, IPC, teardown, and explicit
commands are unchanged. User login profiles now run when opening new tabs and can
customize PATH or the working directory.

## Validation

Apple Git 2.39.5 failed two missing-object recovery tests in the workspace suite.
Both passed with the already installed Git 2.50.1 from Fork. The alternate PATH was
scoped to validation.

The full gate passed with Git 2.50.1, including formatting, lint, type checking,
2,272 passing tests (3 skipped), production build, dispatch isolation and dependency
verification. The advisory audit reported 46 dependency findings. No dependencies changed.
