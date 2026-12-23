# Renderer shell

- The chat titlebar is the workspace-tool launcher. Open in leads the action row; Live Session,
  GitHub, Terminal, Files, and Workspace Metrics are primary actions. Jira joins that row only when
  the selected workspace has a linked Jira issue, and Pull Request joins only after the live lookup
  confirms an open PR. Tasks, Agents, Skills, and Knowledge stay in the More menu, in that order.
  Every action-row trigger has a stable, feature-name tooltip on pointer hover and keyboard focus;
  keep its dynamic accessible label separate so open/close state remains explicit to assistive
  technology.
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
- GitHub and Files intentionally share `DiffPanel`: GitHub requests Changes, while Files requests
  All files. Jira and Pull Request remain separate tools and must not be folded into GitHub.
- Chat banners, deep links, and command-palette actions must select the exact requested right-hand
  tool, not only reveal the last-opened panel.
- Both side panes can shrink from their saved widths to keep the workbench close button visible.
  Preserve the preferred widths across window changes and sidebar toggles.
- Below the shell breakpoint, the right workbench overlays the chat edge and hides its resize
  divider; it must not add its minimum width to the center pane and create horizontal overflow.
- Every renderer scroll owner, including chat, dialogs, workbench panes, terminal history, and
  embedded editors, uses the same compact scrollbar size established by the sidebar. Components may
  retain purpose-specific thumb colors, but must not restore wider native or editor scrollbars.
- Settings use a bounded, centered modal with a fixed header, searchable navigation rail, and an
  independently scrolling detail pane. Keep User and Projects as scopes inside the navigation rail;
  do not return settings to a full-window route or put scope tabs above the content.
