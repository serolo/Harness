# Renderer shell

- The chat titlebar is the workspace-tool launcher. GitHub, Terminal, Tasks, Jira, Pull Request,
  and Files are primary actions; Agents, Skills, and Knowledge stay in the More menu.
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
- Below the shell breakpoint, the right workbench overlays the chat edge and hides its resize
  divider; it must not add its minimum width to the center pane and create horizontal overflow.
- Settings use a bounded, centered modal with a fixed header, searchable navigation rail, and an
  independently scrolling detail pane. Keep User and Projects as scopes inside the navigation rail;
  do not return settings to a full-window route or put scope tabs above the content.
