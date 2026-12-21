# macOS update menu

Implemented [the menu plan](../plans/mac-update-menu-plan.md) sequentially.

- Added Check for Updates… directly after About Harness in `src/main/index.ts`. It uses the existing command palette action. The item is disabled when the last window closes and re-enabled when a window is ready.
- Tested command dispatch and the up-to-date result in `src/renderer/app/AppLayout.nav.test.tsx`. Tested the native menu and local build dialog in `e2e/boot.spec.ts`.
- All blocking gates passed with Git 2.50.1, including build, lint, type checking and 2,276 tests with 3 skipped. All four Electron checks passed. A separate Electron check verified menu order and enablement through Dock reopening. The advisory dependency audit reported 51 findings.

## Updater and IPC review

The native item uses the existing menu action and manual updater. It preserves the native roles, installer consent and renderer isolation. The development build reported unsupported as expected. No signed release feed was contacted.

Ready for review.
