// Electron renderer entry. The disposable Tauri shell installs its transport before
// dynamically importing the same bootstrap, so the React application stays single-source.

import { mountRenderer } from '@renderer/bootstrap';

mountRenderer();
