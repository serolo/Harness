interface QuitHost {
  on(
    event: 'will-quit',
    listener: (event: { preventDefault(): void }) => void,
  ): void;
  quit(): void;
}

/** A window can still cancel a before-quit request. Only tear down after it closes. */
export function registerShutdown(
  app: QuitHost,
  cleanup: () => Promise<void>,
  onError: (error: unknown) => void,
): void {
  let phase: 'running' | 'closing' | 'finished' = 'running';
  app.on('will-quit', (event) => {
    if (phase === 'finished') return;
    event.preventDefault();
    if (phase === 'closing') return;
    phase = 'closing';
    void cleanup()
      .catch(onError)
      .finally(() => {
        // Electron must finish handling the cancelled quit before it can retry.
        setImmediate(() => {
          phase = 'finished';
          app.quit();
        });
      });
  });
}
