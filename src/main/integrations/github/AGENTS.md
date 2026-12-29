# GitHub integration invariants

- Tokens remain owned by `IntegrationService` and the OS-backed secret store. Client DTOs, logs,
  errors, and IPC responses must never contain tokens, authorization headers, or raw request bodies.
- `GithubClient` uses fixed REST route strings and static GraphQL documents. Do not accept repository
  coordinates, PR numbers, routes, or GraphQL documents from the renderer.
- Every renderer-triggered operation begins with a persisted `workspaceId`; `PrWorkflow` resolves the
  workspace, project, repository, and current PR in main immediately before acting.
- Read connections are bounded and cursor-paginated. Nullable/deleted actors must map to safe empty
  states rather than crashing a snapshot.
- Cacheable/idempotent reads may use the bounded secondary-rate retry path. Content/state mutations
  (comments, reviews, reviewer requests, PR state, and merge queue) must never auto-retry because a
  duplicate request can send notifications or repeat an action.
- Mutations return a freshly read authoritative snapshot. Renderer optimistic state is presentational
  only and never substitutes for GitHub's response.
- Direct merge stays behind `PrWorkflow.merge`'s fresh `ChecksService.refresh` gate. Queue, close,
  reopen, reply, and thread-resolution actions must also re-check current GitHub capabilities/state.
- GitHub's web attachment uploader has no public comment-upload equivalent. Do not upload renderer
  files into the repository or invent a storage provider for PR comments.
- Octokit may synthesize status 500 for transport failures. Distinguish DNS errors
  using bounded cause codes only when no HTTP response exists. Saved logins do
  not prove the CLI is currently authenticated.
