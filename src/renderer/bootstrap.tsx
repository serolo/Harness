import { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { installPricingCatalog } from '@shared/billing';
import { App } from '@renderer/app/App';
import { getRendererTransport } from '@renderer/ipc/transport';
import { invoke } from '@renderer/ipc';
import '@renderer/monaco';
import '@renderer/index.css';

let mountedRoot: Root | undefined;
let mountedElement: HTMLElement | undefined;

/** Mount the single Harness renderer root after Tauri transport discovery. */
export function mountRenderer(): void {
  const rootElement = document.getElementById('root');
  if (!rootElement) {
    throw new Error('Renderer bootstrap failed: #root element not found');
  }
  if (mountedRoot !== undefined) {
    if (mountedElement === rootElement) return;
    throw new Error('Renderer bootstrap failed: renderer is already mounted');
  }

  const transport = getRendererTransport();
  if (
    !transport.disposableFixtureDiff &&
    !transport.disposableFixtureGitStaging &&
    !transport.disposableFixtureGitWorkbench
  )
    void invoke('pricing:getCatalog', undefined)
      .then((catalog) => installPricingCatalog(catalog))
      .catch(() => {
        // The runtime retains bundled pricing when startup refresh/cache is unavailable.
      });

  mountedElement = rootElement;
  mountedRoot = createRoot(rootElement);
  mountedRoot.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
