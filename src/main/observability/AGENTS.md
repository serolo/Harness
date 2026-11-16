# Local observability contract

- This subsystem records bounded, content-free OpenTelemetry spans on the user's device. It is
  independent from consented PostHog/Sentry telemetry and never initializes a network transport.
- Every resource, span attribute, and event field uses a positive allowlist in `policy.ts`. Never
  record prompts, responses, chat, tool input/output, commands, paths, URLs, repository/workspace
  names, branches, remotes, environment values, raw errors, credentials, accounts, or provider
  session/request identifiers.
- `harness.internal.*` attributes are local correlation hints. The SQLite exporter extracts them
  into dedicated columns and removes them from stored/exportable attribute JSON.
- Instrumentation is fail-open: export, pruning, and shutdown failures may log a bounded category,
  but must never fail or delay the instrumented operation.
- Keep span names low-cardinality and centralized in `catalog.ts`. One completed span represents one
  meaningful operation; never emit spans per text delta or opaque agent event.
- Local history is derived data, retained for 90 days and capped at 50,000 spans. Clearing it must
  not remove turns, events, billing, worker evidence, or consent state.
- A future enterprise OTLP exporter must consume the sanitized projection, apply a second policy
  pass, and require separate authentication and consent. Never attach a raw exporter to this provider.
