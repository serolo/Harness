import type {
  CommandChannel,
  CommandReq,
  CommandRes,
  EventChannel,
  EventPayload,
  StreamArg,
  StreamChannel,
  StreamChunk,
} from '@shared/ipc';
export interface FixtureForkStream {
  intent: 'first' | 'send' | 'resume';
  expectedLatestTurnId: string | null;
}

export type Unsubscribe = () => void;
export type DisposableAgentProvider = 'claude' | 'codex';

/** Runtime-owned implementation behind the feature-facing renderer IPC facade. */
export interface RendererTransport {
  readonly confirmProjectRemovalInApp?: boolean;
  readonly confirmWorkspaceArchiveInApp?: boolean;
  /** The launcher-owned Settings experience has a smaller surface than Electron. */
  readonly disposableSettings?: true;
  readonly disposableFixtureDiff?: true;
  readonly disposableFixtureGitWorkbench?: true;
  readonly disposableFixtureGitStaging?: true;
  readonly disposableFixtureChat?: true;
  readonly disposableFixtureChatStream?: true;
  readonly disposableFixtureChatForkStream?: true;
  startFixtureForkStream?(
    arg: StreamArg<'turn:start'>,
    forkStream: FixtureForkStream,
    onChunk: (chunk: StreamChunk<'turn:start'>) => void,
    opts?: { signal?: AbortSignal },
  ): Promise<void>;
  readonly disposableFixtureChatResume?: true;
  resumeFixtureChat?(
    arg: StreamArg<'turn:start'>,
    resumeSourceTurnId: string,
    onChunk: (chunk: StreamChunk<'turn:start'>) => void,
    opts?: { signal?: AbortSignal },
  ): Promise<void>;
  readonly disposableFixtureChatEdit?: true;
  readonly disposableFixtureChatActions?: true;
  readonly disposableFixtureRuns?: true;
  readonly disposableGithubReads?: true;
  readonly disposableFixtureKnowledge?: true;
  readonly disposableFixtureKnowledgeRejection?: true;
  readonly disposableFixtureKnowledgeApproval?: true;
  /** The native broker admitted this launcher-owned, sign-in-only session. */
  readonly disposableAgentConnections?: true;
  disconnectDisposableAgent?(provider: DisposableAgentProvider): Promise<void>;
  invoke<C extends CommandChannel>(
    channel: C,
    req: CommandReq<C>,
  ): Promise<CommandRes<C>>;
  onEvent<K extends EventChannel>(
    event: K,
    cb: (payload: EventPayload<K>) => void,
  ): Unsubscribe;
  subscribeStream<S extends StreamChannel>(
    channel: S,
    arg: StreamArg<S>,
    onChunk: (chunk: StreamChunk<S>) => void,
    opts?: { signal?: AbortSignal },
  ): Promise<void>;
  getPathForFile(file: File): string;
}

/**
 * Electron remains the default runtime. Every `window.api` lookup is deliberately lazy:
 * renderer tests install their context-bridge double after importing feature modules.
 */
class ElectronRendererTransport implements RendererTransport {
  invoke<C extends CommandChannel>(
    channel: C,
    req: CommandReq<C>,
  ): Promise<CommandRes<C>> {
    return window.api.invoke(channel, req);
  }

  onEvent<K extends EventChannel>(
    event: K,
    cb: (payload: EventPayload<K>) => void,
  ): Unsubscribe {
    return window.api.on(event, cb);
  }

  subscribeStream<S extends StreamChannel>(
    channel: S,
    arg: StreamArg<S>,
    onChunk: (chunk: StreamChunk<S>) => void,
    opts?: { signal?: AbortSignal },
  ): Promise<void> {
    const id = globalThis.crypto.randomUUID();
    const signal = opts?.signal;

    if (signal?.aborted) {
      return Promise.reject(new DOMException('stream aborted', 'AbortError'));
    }

    return new Promise<void>((resolve, reject) => {
      let settled = false;

      const settle = (error?: unknown): void => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        if (error === undefined) resolve();
        else reject(error);
      };

      const onAbort = (): void => {
        // Renderer ownership ends at abort; do not wait for the preload/main producer
        // to acknowledge cancellation before releasing the feature-level promise.
        settle(new DOMException('stream aborted', 'AbortError'));
        try {
          window.api.cancelStream(id);
        } catch {
          // Local teardown is complete; main also owns producer cleanup on destruction.
        }
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      void window.api
        .stream(channel, arg, onChunk, { id })
        .then(() => settle())
        .catch((reason: unknown) => settle(reason));
    });
  }

  getPathForFile(file: File): string {
    return window.api.getPathForFile(file);
  }
}

const electronTransport: RendererTransport = new ElectronRendererTransport();
let installedTransport: RendererTransport | undefined;
let transportWasUsed = false;

/**
 * Install a non-Electron transport exactly once and before any feature accesses IPC.
 * Tests that need a fresh singleton use module isolation/reset rather than a production
 * mutation hook.
 */
export function installRendererTransport(transport: RendererTransport): void {
  if (transportWasUsed || installedTransport !== undefined) {
    throw new Error('Renderer transport must be installed before first use');
  }
  installedTransport = transport;
}

export function getRendererTransport(): RendererTransport {
  transportWasUsed = true;
  return installedTransport ?? electronTransport;
}
