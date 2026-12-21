# macOS update menu

## Execution Strategy

Sequential. Add a macOS application menu entry using the existing checkForUpdates command. Keep native roles and existing shortcuts. Validate with a menu unit test and exercise the built menu and update dialog in Electron. Run bash ci/harness-gates.sh.
