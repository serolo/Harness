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
- Workspace analytics must filter authoritative turns, span joins, origin joins, worker evidence,
  and trace detail by the exact workspace ID. Never fall back to project-wide facts when a workspace
  scope is missing, invalid, deleted, or does not own the requested trace.
- A future enterprise OTLP exporter must consume the sanitized projection, apply a second policy
  pass, and require separate authentication and consent. Never attach a raw exporter to this provider.
- Every local measure declares its evidence class: measured fact, derived estimate, association,
  partial coverage, or unavailable/provider-native. Missing or unreported values are never rendered
  as zero. Completion means the process ended normally; it does not prove correctness or quality.
- Keep requested and resolved model identity distinct. Harness time to first visible output includes
  visible activity/tool/question events and must never be labeled provider time to first token.
- Exact high-volume category analytics use one bounded summary event per closed category family.
  Historical event arrays capped by the SDK remain partial evidence and must expose their observed
  denominator.
- Skill evidence has distinct stages: made available, deterministically accessed/injected, and
  agent-reported as consulted. Names remain local-only, and no stage proves the model cognitively
  followed a skill or caused an outcome.
- Observability health must not report through the exporter it measures. Keep only bounded counters
  and closed failure categories; never persist or render raw database/export errors.
- Usage-coach rules consume a second positive-allowlist projection of exact-scope numeric facts,
  closed categories, coverage, and public model metadata. They must never consume renderer-supplied
  evidence or prompts, raw event content, local paths, identifiers beyond DB-only scope joins, or
  generated explanation text. Coach counters and analysis accounting never feed rule inputs.
- Recommendation eligibility, confidence, rank, impact, actions, and fingerprints are deterministic.
  Optional generated explanation may rewrite bounded public copy only; it cannot alter any structured
  decision. Counts and timing alone are not evidence that work is semantically recurring, so do not
  personalize scheduling or custom-agent advice from them.
- Global derived-data clear also invalidates coach explanation cache and in-flight generations, but
  preserves authoritative facts and exact-fingerprint dismiss/snooze preferences. A future portal
  receives only a separately sanitized aggregate coach projection after explicit consent,
  authentication, and tenant routing; never export the local coach DTO directly.
- Coach persistence stores only a digest of the closed evidence envelope, the pricing-catalog
  version, sanitized successful copy, closed analysis status, and bounded token/cost accounting.
  Failed, cancelled, and timed-out attempts persist no provider error or partial generated text and
  must never be returned as cached explanation copy.
