# Workspace terminals

On macOS, new interactive tabs start the default shell with `-l` so zsh reads
`/etc/zprofile` and `~/.zprofile` before `~/.zshrc`. Keep the login flag out of
saved actions, managed scripts and explicit command launches such as onboarding.
Pass arguments as an array and let the shell initialize PATH.

Only saved custom actions register in ScriptExecutions. Their execution ID is the
host PTY ID. Keep live ownership through native exit, use bounded tree escalation
for targeted stops and retain only bounded completed snapshots. A renderer
disconnect must leave externally started actions running.

On POSIX, capture same-user descendants before signaling a saved action and
recheck their identity through escalation. A shell exit may leave live workers.
Keep the script busy until the terminal exit and descendant cleanup are both
confirmed. Archive joins outstanding stops even if the registry already removed
the leader. Evict the oldest completion, regardless of launch order.

Use the shared ProcessRegistry.scripts for all saved PTYs. Check startup
reservations immediately before native spawn. On quit, killAll closes script
admission and joins every tracked stop across workspaces, even after the PTY
handle disappears. Do not infer descendant cleanup from the handle count.
