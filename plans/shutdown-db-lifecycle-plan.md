# Database lifetime on quit

## Execution Strategy
Sequential. Reproduce a cancelled window close in Electron, then move teardown to the point where all windows have closed. Exercise repeated quit, Dock activation, and normal exit. Run the repository gate and Electron regression tests.

## Acceptance
A cancelled quit leaves the window and IPC usable. An accepted quit runs teardown once and keeps the database available to cleanup work. No new window can open during teardown. Preserve normal macOS Dock reopening and update installation.

The supervisor must drain pending turn writes even after a terminal event frees the active slot.
