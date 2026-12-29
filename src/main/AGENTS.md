# Main process shutdown

Keep the app context and SQLite available while windows can still cancel a quit.
Begin teardown at Electron's `will-quit`, after the windows have closed. Block Dock
reactivation during cleanup and resume quitting on the next event-loop turn.
Stop database consumers before destroying the database. Closing the last window
on macOS alone must leave the app usable.

# Workspace notifications

Count unseen notified workspaces once per app session. A focused workspace or
archive acknowledges only its own badge. Subscribe to nav:deepLink before sending
nav:workspaceVisible so a click that recreates the window survives renderer startup.
