# Harness telemetry privacy

Harness stores repositories, chat history, diffs, commands, and terminal output locally. Product
analytics and crash reporting are optional and independently disabled by default.

## Anonymous product analytics

When enabled, Harness sends a closed set of feature events to PostHog together with the app version,
operating system, architecture, a per-launch session id, and an anonymous installation id. The id is
created only after opt-in and deleted on opt-out. Events contain only allowlisted enum, boolean, count,
outcome, and duration properties.

Harness does not send repository or workspace identifiers, names, paths, remotes, branch names,
filenames, prompts, chat content, diffs, terminal output, commands, environment variables, tokens, or
account details.

## Crash and error reports

When enabled, Harness uses Sentry's Electron SDK for sanitized JavaScript errors and native crash
diagnostics. Reports do not carry an account or analytics identifier. Requests, user data, extras,
contexts, local paths, code context, secrets, and non-allowlisted breadcrumbs are removed before an
error is transmitted. Native crash dumps can contain diagnostic process data; enabling native crash
reporting after startup takes effect on the next app launch.

Both choices are available during onboarding and under Settings → Privacy. Opting out disables the
corresponding client; usage-event queues and the anonymous installation id are discarded.

## On-device analytics

Harness also derives a bounded, content-free OpenTelemetry trace history on this device. This local
history powers the Usage → Analytics view for reliability, duration, first-output timing, token and
cache efficiency, interaction counts, knowledge usage, delegated-worker outcomes, coverage health,
and a safe operation waterfall. It works independently of the two network telemetry choices above
and does not initialize a network exporter.

The local span policy excludes prompts, responses, chat, tool input and output, commands, paths,
URLs, repository/workspace/branch/remote details, environment values, raw errors or stacks,
credentials, accounts, and provider session/request identifiers. Durable turn and worker tables
remain the source of truth for status, billing, and delegation usage; spans add derived timing and
correlation only.

Completed spans are retained for at most 90 days and capped at 50,000 rows. The Analytics view can
clear this derived history without deleting turns, transcripts, billing records, worker evidence,
projects, settings, or remote-telemetry consent. Queued completed spans are flushed before clearing
so old data is not immediately restored by the local batch processor.

Instrumentation is fail-open: a span, retention, or export failure cannot fail a turn or worker
operation. Coverage compares authoritative completed turn rows with completed local turn spans, so
missing instrumentation stays visible instead of removing the turn from outcome or billing totals.
Migration 0023 is additive; an older app ignores the table, and a rollback may drop only
`observability_spans`, losing derived analytics but no authoritative user data.

No enterprise portal export exists in this release. A future OTLP exporter must operate only on the
same sanitized projection, apply another policy check, and require separate enterprise
authentication and explicit consent. It must not reuse PostHog identity or silently broaden the
local collection policy. Portal work must also add authenticated tenant routing, an explicit
administrator/user policy decision, a bounded durable delivery queue, observable delivery health,
and an official OpenTelemetry OTLP exporter. Local collection, existing local data, or anonymous
usage-analytics consent must never enable portal delivery implicitly.

Provider-native Claude OTEL may later enrich provider-call timing and permission-wait detail only
after version and managed-settings coverage is reported and stricter filtering is applied. It is
optional enrichment, never canonical truth; Codex and Cursor analytics must remain complete without
it, and Harness must not mutate provider settings to turn it on.
