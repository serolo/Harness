import { useCallback, useEffect, useRef, useState } from 'react';

import { AppError } from '@shared/errors';

import { invoke, onEvent, subscribeStream } from './transport';

type CheckState = 'idle' | 'running' | 'passed' | 'failed';

interface ProofCheck {
  label: string;
  state: CheckState;
}

const INITIAL_CHECKS: ProofCheck[] = [
  { label: 'Typed request and response', state: 'idle' },
  { label: 'Structured AppError', state: 'idle' },
  { label: 'Broadcast subscribe and teardown', state: 'idle' },
  { label: 'Ordered channel stream', state: 'idle' },
  { label: 'Structured stream AppError', state: 'idle' },
  { label: 'AbortSignal cancellation', state: 'idle' },
];

function failedChecks(): ProofCheck[] {
  return INITIAL_CHECKS.map((check) => ({ ...check, state: 'failed' }));
}

async function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`${label} timed out`)),
          5_000,
        );
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

async function waitForBrokerCleanup(): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const state = await invoke('spike:state', undefined);
    if (state.activeProducers === 0 && state.activeSubscriptions === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('broker ownership did not settle');
}

function hasHardenedGlobals(): boolean {
  const globals = globalThis as typeof globalThis & {
    __TAURI__?: unknown;
    api?: unknown;
    ipcRenderer?: unknown;
    process?: unknown;
    require?: unknown;
  };
  return (
    globals.require === undefined &&
    globals.process === undefined &&
    globals.ipcRenderer === undefined &&
    globals.api === undefined &&
    globals.__TAURI__ === undefined
  );
}

export function TransportProof(): React.JSX.Element {
  const [checks, setChecks] = useState(INITIAL_CHECKS);
  const [diagnostic, setDiagnostic] = useState(
    'Ready to run synthetic checks.',
  );
  const hasStarted = useRef(false);

  const runProof = useCallback(async (): Promise<void> => {
    setChecks(INITIAL_CHECKS.map((check) => ({ ...check, state: 'running' })));
    setDiagnostic('Running through the minimum-capability broker…');

    try {
      const ping = await invoke('spike:ping', { value: 'transport-proof' });
      if (ping.value !== 'transport-proof' || ping.runtime !== 'tauri') {
        throw new Error('unexpected ping response');
      }

      let typedError = false;
      try {
        await invoke('spike:fail', { code: 'invalid_input' });
      } catch (reason) {
        typedError =
          reason instanceof AppError && reason.code === 'invalid_input';
      }
      if (!typedError) throw new Error('structured error was not revived');

      const broadcast = new Promise<void>((resolve) => {
        const unsubscribe = onEvent('spike:broadcast', (payload) => {
          if (payload.sequence === 1 && payload.source === 'rust') {
            unsubscribe();
            resolve();
          }
        });
      });
      await invoke('spike:broadcast', { sequence: 1 });
      await withTimeout(broadcast, 'broadcast');

      let streamBytes = 0;
      let streamChecksum = 0;
      let previousSequence = -1;
      await subscribeStream(
        'spike:bytes',
        { totalBytes: 4 * 1024 * 1024, chunkBytes: 64 * 1024 },
        (chunk) => {
          if (chunk.sequence !== previousSequence + 1) {
            throw new Error('stream ordering mismatch');
          }
          const expectedByte = 65 + (chunk.sequence % 26);
          const actualChecksum = [...chunk.data].reduce(
            (sum, character) => sum + character.charCodeAt(0),
            0,
          );
          if (
            chunk.data.length !== chunk.bytes ||
            chunk.checksum !== expectedByte * chunk.bytes ||
            actualChecksum !== chunk.checksum
          ) {
            throw new Error('stream payload checksum mismatch');
          }
          previousSequence = chunk.sequence;
          streamBytes += chunk.bytes;
          streamChecksum += chunk.checksum;
        },
      );
      if (streamBytes !== 4 * 1024 * 1024) {
        throw new Error('stream byte count mismatch');
      }

      let streamError = false;
      try {
        await subscribeStream(
          'spike:bytes',
          {
            totalBytes: 2 * 64 * 1024,
            chunkBytes: 64 * 1024,
            failAfterChunks: 1,
          },
          () => undefined,
        );
      } catch (reason) {
        streamError =
          reason instanceof AppError &&
          reason.code === 'internal' &&
          reason.message === 'synthetic stream failure' &&
          typeof reason.details === 'object' &&
          reason.details !== null &&
          (reason.details as { kind?: unknown }).kind === 'synthetic';
      }
      if (!streamError)
        throw new Error('structured stream error was not revived');

      const cancellation = new AbortController();
      let sawAbort = false;
      try {
        await subscribeStream(
          'spike:bytes',
          { totalBytes: 4 * 1024 * 1024, chunkBytes: 64 * 1024 },
          () => cancellation.abort(),
          { signal: cancellation.signal },
        );
      } catch (reason) {
        sawAbort =
          reason instanceof DOMException && reason.name === 'AbortError';
      }
      if (!sawAbort) throw new Error('stream cancellation did not settle');

      await waitForBrokerCleanup();
      const hardening = hasHardenedGlobals();
      if (!hardening) throw new Error('forbidden renderer global is present');

      setChecks(INITIAL_CHECKS.map((check) => ({ ...check, state: 'passed' })));
      setDiagnostic('All transport checks passed.');
      await invoke('spike:smokeComplete', {
        schemaVersion: 1,
        command: true,
        typedError: true,
        broadcast: true,
        stream: true,
        streamError,
        cancellation: true,
        hardening,
        streamBytes,
        streamChecksum,
      });
    } catch (reason) {
      setChecks(failedChecks());
      setDiagnostic(
        reason instanceof Error ? reason.message : 'Transport proof failed.',
      );
    }
  }, []);

  useEffect(() => {
    // StrictMode intentionally remounts effects in development; keep one owned proof run.
    if (hasStarted.current) return;
    hasStarted.current = true;
    void runProof();
  }, [runProof]);

  return (
    <main className="proof-shell">
      <header>
        <p className="eyebrow">Disposable architecture spike</p>
        <h1>Tauri transport proof</h1>
        <p className="lede">
          Synthetic traffic only. No Harness profile, workspace, credentials, or
          backend services are available to this WebView.
        </p>
      </header>

      <section aria-label="Transport checks" className="proof-card">
        <ul>
          {checks.map((check) => (
            <li key={check.label}>
              <span>{check.label}</span>
              <output data-state={check.state}>{check.state}</output>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => void runProof()}>
          Run transport proof
        </button>
        <p aria-live="polite" className="diagnostic">
          {diagnostic}
        </p>
      </section>
    </main>
  );
}
