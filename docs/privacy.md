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
history powers the Usage → Analytics view for cost and tokens, reliability, duration, Harness time
to first visible output, interaction and context counts, knowledge and delegation, scheduled and
meta-agent activity, post-turn operations, data quality, and safe trace waterfalls. Global, project,
and workspace views keep their selected scope for every aggregate and trace. This works independently
of the two network telemetry choices above and does not initialize an OpenTelemetry MeterProvider or
network exporter.

Every displayed measure carries an evidence label. A **measured fact** comes from an authoritative
local row or a completed sanitized span. An **estimate** uses a documented calculation such as public
list-price cost or counterfactual coordinator-token avoidance. An **association** compares sufficiently
large local cohorts and is explicitly correlation, not causation or a recommendation. **Partial**
identifies incomplete historical or provider coverage. **Unavailable** means Harness cannot observe
the value honestly; it is never replaced with zero. Rates and per-turn values include their eligible
and observed sample counts.

The local span policy excludes prompts, responses, chat, tool input and output, commands, paths,
URLs, repository/workspace/branch/remote details, environment values, raw errors or stacks,
credentials, accounts, and provider session/request identifiers. Durable turn and worker tables
remain the source of truth for status, billing, and delegation usage; spans add derived timing and
correlation only.

Completed spans are retained for at most 90 days and capped at 50,000 rows. Only the explicitly
global Analytics control can clear this derived history; project and workspace views do not imply a
scoped deletion. Clearing does not delete turns, transcripts, billing records, worker evidence,
scheduled tasks, meta-agent records, projects, settings, or remote-telemetry consent. Queued completed
spans are flushed before clearing so old data is not immediately restored by the local batch processor.

Instrumentation is fail-open: a span, retention, or export failure cannot fail a turn, worker, or
post-turn operation. Data Trust reports process-lifetime export attempts, closed failure categories,
truncation and prune counts without recording exception text or reporting through the exporter being
measured. Retained-history coverage compares authoritative rows with completed local spans, so missing
instrumentation stays visible instead of removing the row from outcome or billing totals.

Migration 0023 is additive; an older app ignores the span table, and a rollback may drop only
`observability_spans`, losing derived analytics but no authoritative user data. Migration 0026 adds
only bounded analytics access-path indexes. Its rollback drops only those indexes: results remain
correct but may be slower, and no user or analytics rows are removed.

Harness does not currently have cross-provider access to true provider API-call count or latency,
time to first token, retries, refusals, tool success or runtime, permission-wait time, active-user
time, exact subscription billing, hidden subagent usage, AI-authored or accepted lines, task quality,
correctness, productivity, or human time saved. These stay visibly unavailable. Process completion
means only that the operation ended normally; it does not establish correctness or quality. Skill
availability, deterministic access, and agent-reported consultation are separate evidence stages and
none proves that a skill was followed or caused an outcome.

### Local AI usage coach

The Recommendations view evaluates versioned, deterministic rules over the same bounded local
facts. Rules may compare compatible model list prices or surface Project Knowledge, worker
delegation, context, Skills, and Data Trust controls. They receive only closed categories, numeric
aggregates, coverage, and public model metadata. They never inspect prompts, responses, tool
payloads, commands, paths, URLs, raw errors, account data, or provider session/request identifiers.
Recommendations describe local process evidence and limitations; they do not claim equivalent model
quality, improved productivity, correctness, cognition, or causal benefit. Scheduling and custom-agent
tips remain generic education because counts and timing cannot establish that work repeats
semantically.

Recommendation generation does not call a model or initialize a network connection. An optional
**Explain** action is user-initiated and fail-closed. Main constructs a fixed, versioned envelope from
the already-sanitized recommendation: rule/category, confidence, public labels, aggregate values,
units, and sample coverage. The renderer cannot provide an analysis prompt or evidence payload.
Explanation is unavailable unless a provider has a tested native contract that prevents tools,
workspace access, persistent sessions, and MCP. Analysis runs outside the ordinary turn supervisor in
a private disposable directory with strict time, output, event, and response-schema bounds. It never
creates chat, turn, billing, span, knowledge, delegation, scheduler, meta-agent, or post-turn records,
and its activity is excluded from recommendation inputs.

Dismiss and 30-day snooze preferences are stored locally against an exact scope, rule version,
target, material-evidence digest, and pricing version. Bounded sanitized explanation copy and
content-free run accounting may be cached locally. Failed, cancelled, and timed-out analysis stores
only a closed status and bounded accounting—not raw failure text or partial generated copy. Prompts,
raw evidence blobs, provider sessions, and raw errors are not stored. Migration 0027 is additive.
Rolling it back may drop the coach preference and explanation tables, losing only those preferences
and cached explanations. Global analytics clearing invalidates derived recommendations, cached
explanations, and late explanation responses while preserving dismiss/snooze preferences and every
authoritative turn, billing, worker, task, and meta-agent fact.

Coach actions never execute silently. A model trial only preselects one validated model for the next
unsent turn in the exact captured workspace and chat context; it neither sends a turn nor changes a
saved default. Feature actions only navigate to the captured workspace's owning UI and cannot create,
enable, or configure data.

No enterprise portal export exists in this release. A future OTLP exporter must operate only on the
same sanitized projection, apply another policy check, and require separate enterprise
authentication and explicit consent. It must not reuse PostHog identity or silently broaden the
local collection policy. Portal work must also add authenticated tenant routing, an explicit
administrator/user policy decision, a bounded durable delivery queue, observable delivery health,
and an official OpenTelemetry OTLP exporter. Local collection, existing local data, or anonymous
usage-analytics consent must never enable portal delivery implicitly.

The coach's local DTO is not an enterprise export contract. A future portal may transport only an
allowlisted aggregate rule/category/confidence/coverage projection after a second sanitizer, separate
authentication, explicit consent, and tenant routing. Local scope identifiers, model targets,
preferences, action history, and generated explanation text must not cross that boundary by default.

Provider-native Claude OTEL may later enrich provider-call timing and permission-wait detail only
after version and managed-settings coverage is reported and stricter filtering is applied. It is
optional enrichment, never canonical truth; Codex and Cursor analytics must remain complete without
it, and Harness must not mutate provider settings to turn it on.
