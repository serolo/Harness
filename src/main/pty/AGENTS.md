# Workspace terminals

On macOS, new interactive tabs start the default shell with `-l` so zsh reads
`/etc/zprofile` and `~/.zprofile` before `~/.zshrc`. Keep the login flag out of
saved actions, managed scripts and explicit command launches such as onboarding.
Pass arguments as an array and let the shell initialize PATH.
