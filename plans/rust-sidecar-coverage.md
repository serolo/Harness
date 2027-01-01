# Rust migration coverage ledger

Baseline 276569d. Run `node scripts/runtime-parity/ledger.mjs --check` to detect drift. Review policy changes in the generator before refreshing this document with `--print`.

## Reading the ledger

Each row identifies a distinct channel. Commands and streams originate at the Tauri transport. Events flow back to the registered document. Internal operations are broker controls. All operations require current generation and ownership. Reject malformed payloads, revoked grants and unknown channels without effects. Never replay writes after lost replies.

Daily means the disposable synthetic session. Daily review requires the ordinary workspace review grant. Preserve these paths in Rust. Private and imported variants are denied in daily development. Port retained tests in isolation or document retirement before deletion. Probe results never authorize operations.

The owner column gives the proposed Rust responsibility. Source hits are quoted literals in shell/src, src/main/tauri and shell/src-tauri/src, including guards and negative controls. The scanner does not infer authorization from source hits or resolve computed names. Shared names come from src/shared/ipc.ts. Shell means spikes/tauri-dev-shell.

Test references point to a matching literal in shell/src/transport*.test.ts or src/main/tauri/*.test.ts. These are investigation anchors only. Confirm assertions, mode and actual execution before closing a row. The daily Vitest configuration excludes src/main/tauri. No row constitutes a parity pass.

## Reviewed routes (100)

Operation | Kind | Mode | Rust owner | State, effect or restriction | Source hits | Test anchor
--- | --- | --- | --- | --- | --- | ---
`app:ping` | Commands | daily + imported | read model | current profile only, reject foreign IDs | transport.ts, devShellSidecar.ts, importedProfileRead.ts, agent_sign_in.rs, broker.rs, chat.rs, lib.rs | transport.test.ts:1532
`project:list` | Commands | daily + imported | read model | current profile only, reject foreign IDs | transport.ts, devShellSidecar.ts, importedProfileRead.ts, agent_sign_in.rs, broker.rs, chat.rs, project_registration.rs, supervisor.rs, workflow_comparison.rs | transport.test.ts:1533
`workspace:list` | Commands | daily + imported | read model | current profile only, reject foreign IDs | transport.ts, devShellSidecar.ts, agent_sign_in.rs, broker.rs, chat.rs, lib.rs, project_folder.rs, supervisor.rs, workflow_comparison.rs | transport.test.ts:1555
`workspace:get` | Commands | daily + imported | read model | current profile only, reject foreign IDs | transport.ts, devShellSidecar.ts, agent_sign_in.rs, broker.rs, chat.rs, lib.rs, project_folder.rs, supervisor.rs, workflow_comparison.rs | transport.test.ts:1556
`project:getCurrentBranch` | Commands | daily + imported repository | workspace | pinned checkout HEAD, deny replacement | transport.ts, devShellWorkspace.ts, broker.rs, lib.rs, supervisor.rs | transport.test.ts:1551
`project:listBranches` | Commands | daily | workspace | read branches and names within pinned project | transport.ts, devShellWorkspace.ts, broker.rs, supervisor.rs | transport.test.ts:1546
`workspace:suggestNames` | Commands | daily | workspace | read branches and names within pinned project | transport.ts, devShellWorkspace.ts, broker.rs | transport.test.ts:1558
`project:pickDirectory` | Commands | daily | project registration | picker selection and one-use grants, reject stale owner | transport.ts, broker.rs, supervisor.rs, workflow_comparison.rs | transport.test.ts:1534
`project:add` | Commands | daily | project registration | picker selection and one-use grants, reject stale owner | transport.ts, devShellProjectRegistration.ts, devShellSidecar.ts, broker.rs, project_registration.rs, supervisor.rs, workflow_comparison.rs | transport.test.ts:1436
`project:remove` | Commands | daily | project registration | picker selection and one-use grants, reject stale owner | transport.ts, devShellProjectRegistration.ts, devShellSidecar.ts, broker.rs, project_registration.rs, supervisor.rs, workflow_comparison.rs | transport.test.ts:1541
`workspace:archivePreview` | Commands | daily | workspace | single-use preview, journal mutation, post-commit feed, retain primary | transport.ts, devShellWorkspace.ts, broker.rs, project_folder.rs | transport.test.ts:1562
`workspace:archive` | Commands | daily | workspace | single-use preview, journal mutation, post-commit feed, retain primary | transport.ts, devShellSidecar.ts, devShellWorkspace.ts, broker.rs, project_folder.rs | transport.test.ts:1563
`workspace:archiveStream` | StreamChannels | daily | workspace | single-use preview, journal mutation, post-commit feed, retain primary | transport.ts, devShellWorkspace.ts, broker.rs, project_folder.rs, supervisor.rs | transport.test.ts:2088
`workspace:create` | StreamChannels | daily | workspace | single-use preview, journal mutation, post-commit feed, retain primary | transport.ts, devShellWorkspace.ts, broker.rs, project_folder.rs, supervisor.rs | transport.test.ts:2088
`workspace:restore` | Commands | daily | workspace | single-use preview, journal mutation, post-commit feed, retain primary | transport.ts, devShellSidecar.ts, devShellWorkspace.ts, broker.rs, project_folder.rs, supervisor.rs | transport.test.ts:1564
`workspace:update` | Commands | daily | workspace | single-use preview, journal mutation, post-commit feed, retain primary | transport.ts, devShellSidecar.ts, devShellWorkspace.ts, broker.rs, supervisor.rs | transport.test.ts:202
`workspace:created` | Events | daily | workspace | live feed only, suppress retired delivery | transport.ts, devShellWorkspace.ts, broker.rs, project_folder.rs, supervisor.rs | transport.test.ts:1967
`workspace:archived` | Events | daily | workspace | live feed only, suppress retired delivery | transport.ts, devShellWorkspace.ts, broker.rs, project_folder.rs, supervisor.rs | transport.combinedDiff.test.ts:339
`workspace:updated` | Events | daily | workspace | live feed only, suppress retired delivery | transport.ts, devShellWorkspace.ts, broker.rs, supervisor.rs | transport.test.ts:1675
`workspace:status` | Events | daily | workspace | live feed only, suppress retired delivery | transport.ts, devShellChat.ts, devShellChatStream.ts, devShellWorkspace.ts, broker.rs, project_folder.rs, supervisor.rs | transport.test.ts:2003
`settings:getEffective` | Commands | daily | settings | bounded project or global reads, one event after commit | transport.ts, devShellSettings.ts, devShellSidecar.ts, broker.rs, chat.rs, settings_boundary.rs | transport.test.ts:205
`settings:getProvenance` | Commands | daily | settings | bounded project or global reads, one event after commit | transport.ts, devShellSettings.ts, broker.rs, settings_boundary.rs | transport.test.ts:929
`settings:getIssues` | Commands | daily | settings | bounded project or global reads, one event after commit | transport.ts, devShellSettings.ts, broker.rs, settings_boundary.rs | transport.test.ts:930
`settings:set` | Commands | daily | settings | bounded project or global reads, one event after commit | transport.ts, devShellSettings.ts, broker.rs, settings_boundary.rs, supervisor.rs | transport.test.ts:825
`settings:getProject` | Commands | daily | settings | bounded project or global reads, one event after commit | transport.ts, devShellSettings.ts, devShellSidecar.ts, broker.rs, project_registration.rs, settings_boundary.rs, supervisor.rs, workflow_comparison.rs | transport.test.ts:939
`settings:setProject` | Commands | daily | settings | bounded project or global reads, one event after commit | transport.ts, devShellSettings.ts, broker.rs, project_registration.rs, settings_boundary.rs, supervisor.rs | transport.test.ts:944
`settings:setProjectLayer` | Commands | daily | settings | bounded project or global reads, one event after commit | transport.ts, devShellSettings.ts, broker.rs, project_registration.rs, settings_boundary.rs, supervisor.rs | transport.test.ts:957
`settings:changed` | Events | daily | settings | bounded project or global reads, one event after commit | transport.ts, devShellSidecar.ts, supervisor.rs | transport.test.ts:999
`notifications:previewSound` | Commands | daily | sound preview | local allowlisted selection only | transport.ts, sound_preview.rs | transport.test.ts:931
`pty:open` | StreamChannels | daily | PTY | owned cwd, 4 terminals, 8 credits, 32 KiB chunks, 64 KiB writes, confirm close | transport.ts, devShellSidecar.ts, broker.rs, supervisor.rs | transport.test.ts:340
`pty:write` | Commands | daily | PTY | owned cwd, 4 terminals, 8 credits, 32 KiB chunks, 64 KiB writes, confirm close | transport.ts, devShellSidecar.ts, broker.rs | transport.test.ts:1433
`pty:resize` | Commands | daily | PTY | owned cwd, 4 terminals, 8 credits, 32 KiB chunks, 64 KiB writes, confirm close | transport.ts, devShellSidecar.ts, broker.rs | transport.test.ts:1597
`pty:requestClose` | Commands | daily | PTY | owned cwd, 4 terminals, 8 credits, 32 KiB chunks, 64 KiB writes, confirm close | transport.ts, devShellSidecar.ts, broker.rs | transport.test.ts:915
`pty:close` | Commands | daily | PTY | owned cwd, 4 terminals, 8 credits, 32 KiB chunks, 64 KiB writes, confirm close | transport.ts, devShellSidecar.ts, broker.rs | transport.test.ts:823
`workspace:listDirectory` | Commands | daily review | workspace review | Development listing bound to selected README.md | transport.ts, devShellWorkspaceReview.ts, workspace_review.rs | transport.test.ts:2895
`workspace:readFile` | Commands | daily review | workspace review | Development listing bound to selected README.md | transport.ts, devShellWorkspaceReview.ts, workspace_review.rs | transport.test.ts:2898
`git:fileChange` | Commands | daily review + private workbench/staging | Git workbench | scope working changes to exact listing, reject stale file | transport.ts, devShellGitStaging.ts, devShellGitWorkbench.ts, devShellWorkspaceReview.ts, git_workbench.rs | transport.test.ts:204
`git:workingChanges` | Commands | daily review + private workbench/staging | Git workbench | scope working changes to exact listing, reject stale file | transport.ts, devShellGitStaging.ts, devShellGitWorkbench.ts, devShellWorkspaceReview.ts, git_workbench.rs | transport.test.ts:203
`diff:query` | Commands | daily review + private diff | combined diff | selection ticket, reject stale or replaced paths | combinedDiff.ts, transport.ts, devShellCombinedDiff.ts, devShellDiff.ts, devShellWorkspaceReview.ts, diff.rs | transport.test.ts:320
`diff:fileQuery` | Commands | daily review + private diff | combined diff | selection ticket, reject stale or replaced paths | combinedDiff.ts, transport.ts, devShellCombinedDiff.ts, devShellDiff.ts, diff.rs | transport.test.ts:321
`diff:menu` | Commands | private diff | diff | read menu only | transport.ts, devShellDiff.ts, diff.rs | transport.test.ts:188
`git:stage` | Commands | private staging | Git staging | index mutation and scoped change notification | transport.ts, devShellGitStaging.ts, devShellGitStagingProjection.ts, git_staging.rs | transport.test.ts:322
`git:unstage` | Commands | private staging | Git staging | index mutation and scoped change notification | transport.ts, devShellGitStaging.ts, devShellGitStagingProjection.ts, git_staging.rs | transport.test.ts:323
`diff:changed` | Events | private staging | Git staging | index mutation and scoped change notification | transport.ts, devShellGitStaging.ts, git_staging.rs | transport.test.ts:2067
`github:getWorkspacePr` | Commands | daily review + private GitHub | offline GitHub | exact selectors, offline disconnected result in daily | transport.ts, devShellGithub.ts, devShellOfflineGithub.ts, broker.rs, offline_github.rs, supervisor.rs | transport.test.ts:1571
`github:listIssues` | Commands | daily review + private GitHub | offline GitHub | exact selectors, offline disconnected result in daily | transport.ts, devShellGithub.ts, devShellOfflineGithub.ts, broker.rs, offline_github.rs, supervisor.rs | transport.test.ts:1587
`github:listPrs` | Commands | daily review + private GitHub | offline GitHub | exact selectors, offline disconnected result in daily | transport.ts, devShellGithub.ts, devShellOfflineGithub.ts, broker.rs, offline_github.rs, supervisor.rs | transport.test.ts:826
`github:findOpenPr` | Commands | private GitHub | GitHub fixture | bounded fixture projection only | transport.ts, devShellGithub.ts, broker.rs, supervisor.rs | transport.test.ts:858
`github:getPrWorkspace` | Commands | private GitHub | GitHub fixture | bounded fixture projection only | transport.ts, devShellGithub.ts, broker.rs, supervisor.rs | transport.test.ts:1576
`github:getPrActivityPage` | Commands | private GitHub | GitHub fixture | bounded fixture projection only | transport.ts, devShellGithub.ts, broker.rs, supervisor.rs | transport.test.ts:1581
`github:listWorkspacePrs` | Commands | private GitHub | GitHub fixture | bounded fixture projection only | transport.ts, devShellGithub.ts, broker.rs, supervisor.rs | transport.test.ts:857
`observability:dashboard` | Commands | daily review | analytics | latest overview ticket per scope only | transport.ts, devShellSidecar.ts, analytics.rs | transport.test.ts:3019
`chat:contexts:list` | Commands | daily review + private chat | ordinary chat | ordered reads, scoped grants, at most 8 tabs | transport.ts, devShellChat.ts, devShellChatEditPolicy.ts, devShellSidecar.ts, chat.rs | transport.test.ts:806
`chat:history` | Commands | daily review + private chat | ordinary chat | ordered reads, scoped grants, at most 8 tabs | transport.ts, devShellChatEditPolicy.ts, chat.rs | transport.test.ts:791
`chat:contexts:create` | Commands | daily review + private chat | ordinary chat | ordered reads, scoped grants, at most 8 tabs | transport.ts, devShellChatEditPolicy.ts, devShellSidecar.ts, chat_edit.rs | transport.test.ts:756
`chat:contexts:rename` | Commands | daily review + private chat | ordinary chat | ordered reads, scoped grants, at most 8 tabs | transport.ts, devShellChatEditPolicy.ts, chat_edit.rs | transport.test.ts:741
`chat:contexts:close` | Commands | daily review + private chat | ordinary chat | ordered reads, scoped grants, at most 8 tabs | transport.ts, devShellChatEditPolicy.ts, devShellChatStream.ts, chat_edit.rs | transport.test.ts:536
`chat:contexts:fork` | Commands | daily review + private chat actions | ordinary fork | independent claims, no rearm after clear or detach | transport.ts, devShellChat.ts, devShellChatEditPolicy.ts, devShellChatStream.ts, devShellSidecar.ts, chat_actions.rs | transport.test.ts:655
`chat:clear` | Commands | daily review + private chat actions | ordinary fork | independent claims, no rearm after clear or detach | transport.ts, devShellChatEditPolicy.ts, devShellChatStream.ts, devShellSidecar.ts, chat_actions.rs | transport.test.ts:535
`chat:clearContext` | Commands | daily review + private chat actions | ordinary fork | independent claims, no rearm after clear or detach | transport.ts, devShellChatEditPolicy.ts, devShellChatStream.ts, devShellSidecar.ts, chat_actions.rs | transport.test.ts:654
`turn:start` | StreamChannels | daily review + private chat stream | ordinary stream | explicit Send or Resume, bound Stop target, no automatic provider | transport.ts, devShellSidecar.ts, chat_stream.rs | transport.test.ts:387
`turn:interruptContext` | Commands | daily review + private chat stream | ordinary stream | explicit Send or Resume, bound Stop target, no automatic provider | transport.ts, devShellSidecar.ts, chat_stream.rs | transport.test.ts:498
`turn:forceInterruptContext` | Commands | daily review + private chat stream | ordinary stream | explicit Send or Resume, bound Stop target, no automatic provider | transport.ts, devShellSidecar.ts, chat_stream.rs | transport.test.ts:543
`run:start` | StreamChannels | private runs | fixture runs | scoped fixture start, list and stop only | transport.ts, devShellSidecar.ts, broker.rs, fixture_runs.rs, supervisor.rs | transport.test.ts:1376
`run:list` | Commands | private runs | fixture runs | scoped fixture start, list and stop only | transport.ts, devShellSidecar.ts, broker.rs, fixture_runs.rs | transport.test.ts:1363
`run:stop` | Commands | private runs | fixture runs | scoped fixture start, list and stop only | transport.ts, devShellSidecar.ts, broker.rs, fixture_runs.rs | transport.test.ts:1624
`knowledge:config` | Commands | private knowledge | knowledge | offline projections only, deny creation | transport.ts, devShellKnowledge.ts, broker.rs, knowledge.rs | transport.test.ts:1013
`knowledge:listPages` | Commands | private knowledge | knowledge | offline projections only, deny creation | transport.ts, devShellKnowledge.ts, broker.rs, knowledge.rs | transport.test.ts:1014
`knowledge:search` | Commands | private knowledge | knowledge | offline projections only, deny creation | transport.ts, devShellKnowledge.ts, broker.rs, knowledge.rs | transport.test.ts:1016
`knowledge:getPage` | Commands | private knowledge | knowledge | offline projections only, deny creation | transport.ts, devShellKnowledge.ts, broker.rs, knowledge.rs | transport.test.ts:1015
`knowledge:history` | Commands | private knowledge | knowledge | offline projections only, deny creation | transport.ts, devShellKnowledge.ts, broker.rs, knowledge.rs | transport.test.ts:1017
`knowledge:listProposals` | Commands | private knowledge | knowledge | offline projections only, deny creation | transport.ts, devShellKnowledge.ts, broker.rs, knowledge.rs | transport.test.ts:1018
`knowledge:rejectProposal` | Commands | private rejection | knowledge | one pending decision, project-only event | transport.ts, devShellKnowledge.ts, broker.rs, knowledge.rs | transport.test.ts:1021
`knowledge:changed` | Events | private rejection | knowledge | one pending decision, project-only event | transport.ts, devShellSidecar.ts, supervisor.rs | transport.test.ts:1027
`knowledge:acceptProposal` | Commands | private approval | knowledge | current synthetic base only, conflict without write | transport.ts, devShellKnowledge.ts, broker.rs, knowledge.rs | transport.test.ts:1028
`harness:list` | Commands | private sign-in | agent sign-in | disposable grant only, never return credentials | transport.ts, devShellSidecar.ts, agent_sign_in.rs | transport.test.ts:1402
`onboarding:login` | StreamChannels | private sign-in | agent sign-in | disposable grant only, never return credentials | transport.ts, devShellSidecar.ts, agent_sign_in.rs | transport.test.ts:1455
`__harness:disconnectDisposableAgent` | Internal | private sign-in | agent sign-in | disposable grant only, never return credentials | transport.ts, devShellSidecar.ts, agent_sign_in.rs | transport.test.ts:1445
`__harness:authorizedRepositoryProject` | Internal | private import | verified repository | broker only, single authorized project | devShellSidecar.ts, broker.rs, supervisor.rs | transport.test.ts:1742
`__harness:offlineAgents` | Internal | daily review | offline stores | revision and lease bound simulations only | transport.ts, devShellSidecar.ts, offline_agents.rs | transport.test.ts:3287
`__harness:offlineEnvironment` | Internal | daily review | offline stores | revision and lease bound simulations only | transport.ts, devShellSidecar.ts, offline_environment.rs | transport.test.ts:3845
`__harness:offlineIntegrations` | Internal | daily review | offline stores | revision and lease bound simulations only | transport.ts, devShellSidecar.ts, offline_integrations.rs | transport.test.ts:3561
`__harness:runtimeMode` | Internal | daily | broker | mode and scoped feed, no renderer-provided grant | transport.ts, broker.rs | transport.test.ts:56
`__harness:workspaceReviewEnabled` | Internal | daily | broker | mode and scoped feed, no renderer-provided grant | transport.ts, workspace_review.rs | transport.test.ts:54
`__harness:workspaceEvents` | Internal | daily | broker | mode and scoped feed, no renderer-provided grant | transport.ts, broker.rs | transport.test.ts:1867
`__harness:fixtureGithubReadsEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, broker.rs | transport.test.ts:80
`__harness:agentSignInEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, agent_sign_in.rs | transport.test.ts:60
`__harness:fixtureRunsEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, fixture_runs.rs | transport.test.ts:83
`__harness:fixtureKnowledgeApprovalEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, knowledge.rs | transport.test.ts:94
`__harness:fixtureKnowledgeRejectionEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, knowledge.rs | transport.test.ts:89
`__harness:fixtureKnowledgeEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, knowledge.rs | transport.test.ts:86
`__harness:fixtureDiffEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, diff.rs | transport.test.ts:99
`__harness:fixtureGitWorkbenchEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, git_workbench.rs | transport.test.ts:102
`__harness:fixtureGitStagingEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, git_staging.rs | transport.test.ts:107
`__harness:fixtureChatEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, chat.rs | transport.test.ts:77
`__harness:fixtureChatEditEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, chat_edit.rs | transport.test.ts:74
`__harness:fixtureChatActionsEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, chat_actions.rs | transport.test.ts:71
`__harness:fixtureChatStreamEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, chat_stream.rs | transport.test.ts:68
`__harness:fixtureChatResumeEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, chat_resume.rs | transport.test.ts:65
`__harness:fixtureChatForkStreamEnabled` | Internal | probe only | broker | discovery may return false, never grant from probe | transport.ts, chat_fork_stream.rs | transport.test.ts:63

## Control frames

Rust supervisor and devShellSidecar.ts exchange authenticated ordered frames. Keep the 64 KiB request, 1 MiB response, 128 KiB sidecar input and 2 MiB supervisor buffer limits. Preserve 32 live requests and 4096 requests per generation.

Frame | Required outcome | Test anchor
--- | --- | ---
ready | admit after bootstrap, exclusive ownership and recovery | devShellOrdinaryRegistration.test.ts:122
request | authorize per owner, bound live requests | devShellOrdinaryRegistration.test.ts:124
response | match generation, request and sequence | devShellOrdinaryRegistration.test.ts:179
staging_scratch | private staging scratch only | devShellSidecar.test.ts:3269
error | typed sanitized failure | transport.test.ts:2274
stream_start | admit one scoped stream | devShellSidecar.test.ts:469
stream_chunk | ordered delivery to live subscriber | devShellSidecar.test.ts:1447
stream_credit | replenish bounded producer credit | devShellPty.test.ts (registry.grant)
stream_end | single terminal delivery | devShellSidecar.test.ts:481
stream_cancel | cancel only the original target | devShellSidecar.test.ts:490
workspace_retire | revoke document before replacement reads | devShellOrdinaryRegistration.test.ts:124
event | live scoped post-commit feed | transport.test.ts:566
shutdown | stop admission and drain | devShellProjectFolder.test.ts:379
shutdown_ack | acknowledge cleanup before exit | devShellSidecar.test.ts:497

## Native retirement messages

Message | Expected effect | Test anchor
--- | --- | ---
retiredCombinedList | invalidate the old diff list | transport.combinedDiff.test.ts:367
retiredIntegrationsLease | reject obsolete integrations replies | transport.test.ts:3709
retiredEnvironmentLease | reject obsolete environment replies | transport.test.ts:3751

## Lifecycle and special operations

Operation | Owner and expected boundary | Evidence to review
--- | --- | ---
dev_shell_invoke | broker validates request and typed errors | transport.test.ts
dev_shell_stream_start | broker validates stream and document | transport.test.ts
dev_shell_stream_cancel | broker binds original stream owner | transport.test.ts
Launch | scripts/dev.mjs rejects flags and overrides | scripts/dev.test.ts
Stage and seed | scripts/tauri-dev-shell.mjs uses staged Node and SQLite before ready | npm run tauri:dev:stage and npm run dev, capture.ts uses insertDevelopment
Recovery | devShellOrdinaryChat.ts reconciles interrupted turns once before traffic, explicit Resume only | devShellOrdinaryResumeSqlite.test.ts
Restart | supervisor.rs invalidates grants, allows one restart, then opens circuit | supervisor.rs:7110 and :7605, native crash equivalence pending
Quit | scripts/tauri-dev-shell.mjs checks descendants and residue, retains uncertain roots | supervisor.rs:7862 and ordinary quit, forced app death pending
Offline agents | read, begin, complete, cancel, configure, remove, disconnect, installed, missing, error | devShellOfflineAgents.test.ts
Offline environment | read, prepare, commit, cancel | devShellOfflineEnvironment.test.ts
Offline integrations | read, sample, refresh, begin, cancel, complete, logout | devShellOfflineIntegrationsStore.test.ts
Native test oracle | analytics_tests.rs invokes Node for comparison only | retain as isolated test tooling

## Denied shared channels (171)

Keep denied at transport and broker. No sidecar dispatch, user data access, event delivery or mutation. Test anchors may cover denials in a different mode.

Operation | Kind | Test anchor
--- | --- | ---
`agent:claudeApiKeyStatus` | Commands | transport.runtime.test.ts (denial matrix)
`agent:codexApiKeyStatus` | Commands | transport.runtime.test.ts (denial matrix)
`agent:deleteClaudeApiKey` | Commands | transport.runtime.test.ts (denial matrix)
`agent:deleteCodexApiKey` | Commands | transport.runtime.test.ts (denial matrix)
`agent:revealClaudeApiKey` | Commands | transport.runtime.test.ts (denial matrix)
`agent:revealCodexApiKey` | Commands | transport.runtime.test.ts (denial matrix)
`agent:setClaudeApiKey` | Commands | transport.runtime.test.ts (denial matrix)
`agent:setCodexApiKey` | Commands | transport.runtime.test.ts (denial matrix)
`app:echoStream` | Commands/StreamChannels | transport.runtime.test.ts (denial matrix)
`app:getRootDirectory` | Commands | transport.runtime.test.ts (denial matrix)
`app:info` | Commands | transport.runtime.test.ts (denial matrix)
`app:isDevelopment` | Commands | transport.runtime.test.ts (denial matrix)
`app:pickRootDirectory` | Commands | transport.runtime.test.ts (denial matrix)
`app:resetDevelopmentData` | Commands | transport.runtime.test.ts (denial matrix)
`app:setRootDirectory` | Commands | transport.runtime.test.ts (denial matrix)
`attachment:imagePreview` | Commands | transport.runtime.test.ts (denial matrix)
`browser:control` | Commands | transport.runtime.test.ts (denial matrix)
`browser:reveal` | Events | transport.runtime.test.ts (denial matrix)
`browser:state` | Events | transport.runtime.test.ts (denial matrix)
`checkpoint:list` | Commands | transport.runtime.test.ts (denial matrix)
`checkpoint:revert` | Commands | transport.runtime.test.ts (denial matrix)
`checks:get` | Commands | transport.runtime.test.ts (denial matrix)
`checks:updated` | Events | transport.runtime.test.ts (denial matrix)
`comment:create` | Commands | transport.runtime.test.ts (denial matrix)
`comment:list` | Commands | transport.runtime.test.ts (denial matrix)
`comment:remove` | Commands | transport.runtime.test.ts (denial matrix)
`comment:resolve` | Commands | transport.runtime.test.ts (denial matrix)
`comment:sendToAgent` | Commands | transport.runtime.test.ts (denial matrix)
`deepLink:resolve` | Commands | transport.runtime.test.ts (denial matrix)
`delegation:monthly` | Commands | transport.runtime.test.ts (denial matrix)
`delegation:providers` | Commands | transport.runtime.test.ts (denial matrix)
`diff:commits` | Commands | transport.runtime.test.ts (denial matrix)
`diff:file` | Commands | transport.runtime.test.ts (denial matrix)
`diff:get` | Commands | transport.runtime.test.ts (denial matrix)
`external:openUrl` | Commands | transport.runtime.test.ts (denial matrix)
`file:copyPath` | Commands | transport.runtime.test.ts (denial matrix)
`file:revealInFinder` | Commands | transport.runtime.test.ts (denial matrix)
`git:applyStash` | Commands | transport.runtime.test.ts (denial matrix)
`git:commit` | Commands | transport.runtime.test.ts (denial matrix)
`git:getUpstream` | Commands | transport.runtime.test.ts (denial matrix)
`git:listStashes` | Commands | transport.runtime.test.ts (denial matrix)
`git:popStash` | Commands | transport.runtime.test.ts (denial matrix)
`git:pullBase` | Commands | transport.runtime.test.ts (denial matrix)
`git:pullBranch` | Commands | transport.runtime.test.ts (denial matrix)
`git:pull` | Commands | transport.runtime.test.ts (denial matrix)
`git:push` | Commands | transport.runtime.test.ts (denial matrix)
`git:setBaseBranch` | Commands | transport.runtime.test.ts (denial matrix)
`git:sshKeys` | Commands | transport.runtime.test.ts (denial matrix)
`git:stash` | Commands | transport.runtime.test.ts (denial matrix)
`github:accounts` | Commands | transport.runtime.test.ts (denial matrix)
`github:addPrComment` | Commands | transport.runtime.test.ts (denial matrix)
`github:cliStatus` | Commands | transport.runtime.test.ts (denial matrix)
`github:connectGhCli` | Commands | transport.runtime.test.ts (denial matrix)
`github:connect` | StreamChannels | transport.runtime.test.ts (denial matrix)
`github:disconnect` | Commands | transport.runtime.test.ts (denial matrix)
`github:logoutGhCli` | Commands | transport.runtime.test.ts (denial matrix)
`github:openPrUrl` | Commands | transport.runtime.test.ts (denial matrix)
`github:removePrReviewer` | Commands | transport.runtime.test.ts (denial matrix)
`github:replyPrThread` | Commands | transport.runtime.test.ts (denial matrix)
`github:requestPrReviewers` | Commands | transport.runtime.test.ts (denial matrix)
`github:rerequestPrReview` | Commands | transport.runtime.test.ts (denial matrix)
`github:searchPrReviewers` | Commands | transport.runtime.test.ts (denial matrix)
`github:setPrMergeQueue` | Commands | transport.runtime.test.ts (denial matrix)
`github:setPrState` | Commands | transport.runtime.test.ts (denial matrix)
`github:setPrThreadResolved` | Commands | transport.runtime.test.ts (denial matrix)
`github:submitPrReview` | Commands | transport.runtime.test.ts (denial matrix)
`harness:detect` | Commands | transport.runtime.test.ts (denial matrix)
`ide:open` | Commands | transport.runtime.test.ts (denial matrix)
`jira:attach` | Commands | transport.runtime.test.ts (denial matrix)
`jira:cliStatus` | Commands | transport.runtime.test.ts (denial matrix)
`jira:comment` | Commands | transport.runtime.test.ts (denial matrix)
`jira:detach` | Commands | transport.runtime.test.ts (denial matrix)
`jira:getDetails` | Commands | transport.runtime.test.ts (denial matrix)
`jira:getIssue` | Commands | transport.runtime.test.ts (denial matrix)
`jira:listIssues` | Commands | transport.runtime.test.ts (denial matrix)
`jira:listWorkspaceRecommendations` | Commands | transport.runtime.test.ts (denial matrix)
`jira:logout` | Commands | transport.runtime.test.ts (denial matrix)
`jira:openIssue` | Commands | transport.runtime.test.ts (denial matrix)
`jira:refresh` | Commands | transport.runtime.test.ts (denial matrix)
`jira:transition` | Commands | transport.runtime.test.ts (denial matrix)
`knowledge:createAgentMemoryProposal` | Commands | transport.runtime.test.ts (denial matrix)
`knowledge:createProposal` | Commands | transport.runtime.test.ts (denial matrix)
`knowledge:discoverAgentMemory` | Commands | transport.runtime.test.ts (denial matrix)
`knowledge:extractionCompleted` | Events | transport.runtime.test.ts (denial matrix)
`knowledge:importZip` | Commands | transport.runtime.test.ts (denial matrix)
`knowledge:initialize` | Commands | transport.runtime.test.ts (denial matrix)
`knowledge:installQmd` | Commands | transport.runtime.test.ts (denial matrix)
`knowledge:lint` | Commands | transport.runtime.test.ts (denial matrix)
`knowledge:proposalsCreated` | Events | transport.runtime.test.ts (denial matrix)
`knowledge:qmdStatus` | Commands | transport.runtime.test.ts (denial matrix)
`knowledge:updateCatalog` | Commands | transport.runtime.test.ts (denial matrix)
`linear:accounts` | Commands | transport.runtime.test.ts (denial matrix)
`linear:connect` | StreamChannels | transport.runtime.test.ts (denial matrix)
`linear:disconnect` | Commands | transport.runtime.test.ts (denial matrix)
`linear:link` | Commands | transport.runtime.test.ts (denial matrix)
`linear:listIssues` | Commands | transport.runtime.test.ts (denial matrix)
`linear:transition` | Commands | transport.runtime.test.ts (denial matrix)
`menu:action` | Events | transport.runtime.test.ts (denial matrix)
`metaAgent:changed` | Events | transport.runtime.test.ts (denial matrix)
`metaAgent:create` | Commands | transport.runtime.test.ts (denial matrix)
`metaAgent:delete` | Commands | transport.runtime.test.ts (denial matrix)
`metaAgent:duplicate` | Commands | transport.runtime.test.ts (denial matrix)
`metaAgent:get` | Commands | transport.runtime.test.ts (denial matrix)
`metaAgent:import` | Commands | transport.runtime.test.ts (denial matrix)
`metaAgent:list` | Commands | transport.runtime.test.ts (denial matrix)
`metaAgent:readFile` | Commands | transport.runtime.test.ts (denial matrix)
`metaAgent:saveBundleFiles` | Commands | transport.runtime.test.ts (denial matrix)
`metaAgent:saveFile` | Commands | transport.runtime.test.ts (denial matrix)
`metaAgent:startRun` | Commands | transport.runtime.test.ts (denial matrix)
`metaAgent:validateFile` | Commands | transport.runtime.test.ts (denial matrix)
`metaRun:cancel` | Commands | transport.runtime.test.ts (denial matrix)
`metaRun:changed` | Events | transport.runtime.test.ts (denial matrix)
`metaRun:get` | Commands | transport.runtime.test.ts (denial matrix)
`metaRun:list` | Commands | transport.runtime.test.ts (denial matrix)
`metaRun:takeOver` | Commands | transport.runtime.test.ts (denial matrix)
`metaRun:turnStarted` | Events | transport.runtime.test.ts (denial matrix)
`nav:deepLink` | Events | transport.runtime.test.ts (denial matrix)
`notify:needsAttention` | Events | transport.runtime.test.ts (denial matrix)
`observability:clearLocalData` | Commands | transport.runtime.test.ts (denial matrix)
`observability:dashboardPanel` | Commands | transport.runtime.test.ts (denial matrix)
`observability:scopedTrace` | Commands | transport.runtime.test.ts (denial matrix)
`observability:summary` | Commands | transport.runtime.test.ts (denial matrix)
`observability:trace` | Commands | transport.runtime.test.ts (denial matrix)
`observability:workspaceSummary` | Commands | transport.runtime.test.ts (denial matrix)
`observability:workspaceTrace` | Commands | transport.runtime.test.ts (denial matrix)
`onboarding:acknowledge` | Commands | transport.runtime.test.ts (denial matrix)
`onboarding:state` | Commands | transport.runtime.test.ts (denial matrix)
`plan:read` | Commands | transport.runtime.test.ts (denial matrix)
`pr:fixChecks` | Commands | transport.runtime.test.ts (denial matrix)
`pr:fixReviews` | Commands | transport.runtime.test.ts (denial matrix)
`pr:merge` | Commands | transport.runtime.test.ts (denial matrix)
`pr:open` | Commands | transport.runtime.test.ts (denial matrix)
`pricing:getCatalog` | Commands | transport.runtime.test.ts (denial matrix)
`privacy:getTelemetryConsent` | Commands | transport.runtime.test.ts (denial matrix)
`privacy:setTelemetryConsent` | Commands | transport.runtime.test.ts (denial matrix)
`project:clone` | StreamChannels | transport.runtime.test.ts (denial matrix)
`pty:data` | Events | transport.runtime.test.ts (denial matrix)
`review:resolveThread` | Commands | transport.runtime.test.ts (denial matrix)
`review:run` | Commands | transport.runtime.test.ts (denial matrix)
`run:log` | Events | transport.runtime.test.ts (denial matrix)
`settings:schema` | Commands | transport.runtime.test.ts (denial matrix)
`slash:list` | Commands | transport.runtime.test.ts (denial matrix)
`speech:control` | Commands | transport.runtime.test.ts (denial matrix)
`task:changed` | Events | transport.runtime.test.ts (denial matrix)
`task:create` | Commands | transport.runtime.test.ts (denial matrix)
`task:delete` | Commands | transport.runtime.test.ts (denial matrix)
`task:list` | Commands | transport.runtime.test.ts (denial matrix)
`task:markDone` | Commands | transport.runtime.test.ts (denial matrix)
`task:runNow` | Commands | transport.runtime.test.ts (denial matrix)
`task:turnStarted` | Events | transport.runtime.test.ts (denial matrix)
`task:update` | Commands | transport.runtime.test.ts (denial matrix)
`terminal:listActions` | Commands | transport.runtime.test.ts (denial matrix)
`todo:create` | Commands | transport.runtime.test.ts (denial matrix)
`todo:list` | Commands | transport.runtime.test.ts (denial matrix)
`todo:toggle` | Commands | transport.runtime.test.ts (denial matrix)
`turn:event` | Events | transport.runtime.test.ts (denial matrix)
`turn:forceInterrupt` | Commands | transport.runtime.test.ts (denial matrix)
`turn:interrupt` | Commands | transport.runtime.test.ts (denial matrix)
`update:check` | Commands | transport.runtime.test.ts (denial matrix)
`update:getStatus` | Commands | transport.runtime.test.ts (denial matrix)
`update:install` | Commands | transport.runtime.test.ts (denial matrix)
`update:status` | Events | transport.runtime.test.ts (denial matrix)
`usage:monthly` | Commands | transport.runtime.test.ts (denial matrix)
`usageCoach:explain` | Commands | transport.runtime.test.ts (denial matrix)
`usageCoach:list` | Commands | transport.runtime.test.ts (denial matrix)
`usageCoach:recordAction` | Commands | transport.runtime.test.ts (denial matrix)
`usageCoach:setDisposition` | Commands | transport.runtime.test.ts (denial matrix)
`workspace:listOpenApps` | Commands | transport.runtime.test.ts (denial matrix)
`workspace:openInApp` | Commands | transport.runtime.test.ts (denial matrix)
`workspace:pickFile` | Commands | transport.runtime.test.ts (denial matrix)
`workspace:runSetup` | StreamChannels | transport.runtime.test.ts (denial matrix)
