# macOS workspace setup PATH

## Execution Strategy

Sequential. Reproduce the Finder-style PATH with an isolated login configuration and real workspace creation. Share a bounded login PATH between dependency inspection and setup. Cover restored workspaces, PR setup and saved startup steps. Preserve project PATH overrides, non-macOS behavior and script execution semantics.

## Validation Gate

Run the focused workspace tests, a temporary real Yarn smoke check and bash ci/harness-gates.sh.
