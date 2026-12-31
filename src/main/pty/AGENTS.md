# Workspace terminals

On macOS, new interactive tabs start the default shell with `-l` so zsh reads
`/etc/zprofile` and `~/.zprofile` before `~/.zshrc`. Keep the login flag out of
saved actions, managed scripts and explicit command launches such as onboarding.
Pass arguments as an array and let the shell initialize PATH.

Only saved custom actions register in ScriptExecutions. Their execution ID is the
host PTY ID. Keep live ownership through native exit, use bounded tree escalation
for targeted stops and retain only bounded completed snapshots. A renderer
disconnect must leave externally started actions running.
