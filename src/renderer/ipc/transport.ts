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
  /** The launcher grants only a restricted Settings surface. */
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

let installedTransport: RendererTransport | undefined;
let transportWasUsed = false;

/**
 * Install the Tauri transport exactly once and before any feature accesses IPC.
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
  if (!installedTransport) {
    throw new Error(
      'Tauri transport must be installed before renderer startup',
    );
  }
  return installedTransport;
}
