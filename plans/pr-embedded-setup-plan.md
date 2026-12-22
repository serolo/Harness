# Embedded PR workspace setup

## Execution Strategy

Sequential. Update regression tests first. Route PR lifecycle setup through the ordinary creation stream, remove implicit terminal runs and navigation, and keep explicitly selected startup actions separate. Verify checkout, streamed setup, completion and failure handling. Run bash ci/harness-gates.sh and exercise a local PR in Electron.
