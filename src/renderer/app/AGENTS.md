# Renderer shell

- Require the Tauri transport before mounting React. Keep every feature behind
  the typed IPC facade. A missing transport must stop startup.
- Keep the temporary profile, simulated reply and real shell notices visible.
  Do not offer sample setup, fork creation examples or diagnostic reload controls.
  Retire the workspace owner on transport loss without falling back to live routes.

- In ordinary disposable Development route only the chat panel to the
  simulated composer. Retain the title bar, tool panes, disconnected
  GitHub banner and sidebar. Other workspaces stay restricted. Never
  infer ordinary chat from a fixture flag or a workspace name.

- Ordinary registered projects show a Settings-only view when selected without a workspace.
  Require the current registered identity. Do not mount tools inherited from Development.
- Mount disposable workspace review only on explicit transport discovery
  and only for the visible tool. Keep it inside the ordinary split pane.
  Changing workspace or tool must invalidate pending selections. An
  ineligible workspace stays in the restricted view without live hooks.

- In the disposable chat fixture keep the workspace picker and conversation
  tabs available. Do not mount the workbench, palette or terminal, even with
  an open pane preference. Keep the saved pane preference unchanged.
- The chat titlebar is the workspace-tool launcher. Open in leads the action row; Live Session,
  GitHub, Terminal, Browser, Files, and Workspace Metrics are primary actions. Jira joins that row only when
  the selected workspace has a linked Jira issue, and Pull Request joins only after the live lookup
  confirms an open PR. Tasks, Agents, Skills, and Knowledge stay in the More menu, in that order.
  Every action-row trigger has a stable, feature-name tooltip on pointer hover and keyboard focus;
  keep its dynamic accessible label separate so open/close state remains explicit to assistive
  technology.
- Keep the embedded browser and its reveal subscription disabled. Disposable Tauri may
  expose the separate Run tool only with its fixture permission.
- Workspace Metrics is a direct titlebar action and first-class right-workbench tool. While it is
  open, follow the selected workspace and its active context: remount on workspace changes so data,
  range, and recommendation targets never remain stale. Keep Harness-global Usage in the sidebar
  footer.
- Usage always represents the whole Harness scope and opens as a full-window application surface;
  its fixed titlebar reserves the native macOS traffic-light inset while analytics scrolls inside.
  Settings remains bounded and Workspace Metrics remains a right-workbench tool. Workspace Metrics
  uses one captured rolling 366-day range across every tab and has no calendar-month paging. Only
  global analytics request or display previous-period comparisons; within-scope provider/model/mode/
  origin/effort breakdowns remain available for workspace decisions.
- In the ordinary disposable Tauri workspace, show only the synthetic read-only overview.
  Bind Workspace Metrics to the initial active Development workspace and retire its request on
  close or tool switch even if the pane stays mounted. Never fall back to global Usage. Drop stale
  results on scope or month changes. Keep Retry explicit and omit Coach, details and clearing.
- Decision analytics load the overview first and each named view only when selected. Preserve stale
  response guards across scope, date, view, and trace changes; show measured, estimated, association,
  partial, and unavailable evidence explicitly. Every chart needs a readable table or semantic-tree
  equivalent, and clearing derived instrumentation is available only from an explicit global scope.
- Recommendations remain lazy, exact-scope, and visibly separate deterministic evidence from optional
  generated explanation. Preserve generation/fingerprint guards across list, disposition, explain,
  action, and clear responses. Confidence, coverage, limitations, and unavailable reasons need text;
  never communicate them through color alone.
- Coach actions do not mutate owning features. Feature actions navigate to the captured workspace
  only; if no exact workspace/context is available, disable the action rather than retargeting. A
  model trial is an exact-once workspace-and-context handoff consumed only by an idle, empty composer;
  it never sends a turn, replaces a draft, interrupts work, or writes saved model preferences.
- The right workbench is closed on a fresh install and displays one full-height tool at a time.
  Selecting the active tool again, or using the panel close button, closes it and returns focus to
  the launcher that opened it.
- Do not mount the workspace-tool host before a non-Git tool is requested. After Terminal has been
  requested, keep its host mounted while switching or closing the workbench so live PTY sessions
  are not recreated. Other tools may follow their existing mount lifecycle.
- The disposable Knowledge browser follows the project and displays sample pages only
  after explicit fixture admission. Unmount it while hidden and reset its results when
  switching workspaces. After the last workspace is archived the selected project can
  still browse its pages. Never initialize a wiki. Keep the original fixture free of
  Knowledge mutation subscriptions.
- Start the offline browser on Content. Load History or Review only on explicit selection.
  Review displays pending summaries and operation labels as text. Omit operation bodies,
  links and all decision controls in the read-only fixture. Invalidate pending work on tab changes.
  Clear rows, counts and errors on loss of authority. Search availability has no bearing
  on the two previews.
- Only the explicit disposable rejection grant adds a synthetic reason field and Reject.
  Only the additional approval grant enables Approve on the pending queue update.
  Keep the draft local, never include it in approval and drop it on exit.
  Listen for the current project's `knowledge:changed` while mounted. Refresh an open
  Review from authorized state, without navigating or polling. Recover uncertain results
  by reading the full list. Never replay a decision or apply a stale result to a new view.
  In approval mode refresh the active view, including History, the open reader or a
  visible search. Reauthorize and fetch the page body even when its path and ID match.
- For the offline fixture, subscribe to `settings:changed` before reading config, including
  while disabled. Invalidate pending reads and timers on every event. Show a page again only
  after authorization, refresh a valid query on a limit change and keep browsing when search
  alone is off. Use the effective leaf badges and default edits to Project shared.
  If a Knowledge save loses its reply, ask the mounted browser for that project to
  recheck access even if the modal has closed. The commit may also have lost its event.
  Keep this recovery local to the renderer. Never replay the write or synthesize an IPC event.
- GitHub and Files intentionally share `DiffPanel`: GitHub requests Changes, while Files requests
  All files. Jira and Pull Request remain separate tools and must not be folded into GitHub.
- Chat banners, deep links, and command-palette actions must select the exact requested right-hand
  tool, not only reveal the last-opened panel.
- Below the shell breakpoint, the right workbench overlays the chat edge and hides its resize
  divider; it must not add its minimum width to the center pane and create horizontal overflow.
- Every renderer scroll owner, including chat, dialogs, workbench panes, terminal history, and
  embedded editors, uses the same compact scrollbar size established by the sidebar. Components may
  retain purpose-specific thumb colors, but must not restore wider native or editor scrollbars.
- Settings use a bounded, centered modal with a fixed header, searchable navigation rail, and an
  independently scrolling detail pane. Keep User and Projects as scopes inside the navigation rail;
  do not return settings to a full-window route or put scope tabs above the content.
- Browser owns one temporary page per panel mount and active workspace chat. Close the native
  guest when the tool closes, when switching tools, or when its chat changes. Send null bounds
  during path review and overlays because a native view draws above renderer content. Hiding
  ends the current turn's control. Show automatic sharing and let the user pause it before
  loading any site. Returning to the visible page restores access for future turns unless
  paused. Only an explicit user action may submit a path to Knowledge for review.
- In ordinary User Environment, show the simulation label and only closed sample
  choices. Never mount a command or credential field, pass live Settings into the
  sample editor or submit a sample through Settings writes. Clear reveals on all
  draft and ownership transitions. Keep Electron and exclusive fixtures separate.
- Mount the offline Jira simulation only in ordinary Tauri User Integrations.
  Keep the simulation warning visible in every state. Never mount live Jira effects,
  links or the onboarding terminal in disposable Settings. Cancel pending attempts
  on exit. After loss, clear the view and require a fresh read before any action.
- Keep ordinary Tauri's offline agent simulation in User Settings. Never populate the
  global harness cache, onboarding or chat with sample status. Keep the offline warning
  visible, accept only predefined actions and retire pending setup on panel or method
  changes. A selected card and the currently connected method may differ. Preserve
  Electron's real connection controls and the separate auth-only Tauri fixture.
- The user setting **Disable built-in browser** reuses `agent.claudeChromeEnabled`. When on,
  omit the launcher, unmount Browser, clear any pending request and ignore `browser:reveal`.
  Restoring Browser must leave the previous page closed.
- Honor `browser:reveal` only in the visible, matching workspace chat. Open the Browser
  workbench without switching chats or focusing the address field. Only the surviving
  mount may acknowledge the request after its open command completes.
