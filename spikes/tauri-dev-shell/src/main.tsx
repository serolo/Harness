import { installRendererTransport } from '@renderer/ipc/transport';

import { createTauriRendererTransport } from './transport';

async function start(): Promise<void> {
  const transport = createTauriRendererTransport();
  installRendererTransport(transport);
  const mode = await transport.getRuntimeMode();
  if (mode !== 'synthetic') {
    const { mountImportedProfile } =
      await import('@renderer/app/ImportedProfile');
    mountImportedProfile({
      canInspectRepository: mode === 'imported-repository-read-only',
    });
    return;
  }
  const { mountRenderer } = await import('@renderer/bootstrap');
  mountRenderer();
}

void start().catch((reason: unknown) => {
  // Preserve the native uncaught-error path without placing transport data in logs.
  queueMicrotask(() => {
    throw reason;
  });
});
