import { randomUUID } from 'node:crypto';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';

import type {
  BrowserAction,
  BrowserRequest,
  BrowserScope,
  BrowserState,
} from '@shared/browser';
import { AppError } from '@shared/errors';
import type { ChatContextsRepo } from '../db/repos/chatContexts';
import type { WorkspaceManager } from '../workspace';
import type { WikiService } from '../knowledge';
import { emit } from '../ipc/events';
import { BrowserSession } from './session';
import type { BrowserAccess } from './broker';
import { webUrl } from './actions';
import { validationProposal } from './knowledge';

const coordinate = z.number().int().min(0).max(65536);
const scope = z.object({
  workspaceId: z.string().uuid(),
  contextId: z.string().uuid(),
  panelId: z.string().uuid(),
});
const command = z.discriminatedUnion('action', [
  scope
    .extend({ action: z.literal('ready'), requestId: z.string().uuid() })
    .strict(),
  scope
    .extend({
      action: z.enum([
        'open',
        'close',
        'back',
        'forward',
        'reload',
        'stop',
        'clear',
      ]),
    })
    .strict(),
  scope
    .extend({
      action: z.literal('navigate'),
      url: z.string().trim().min(1).max(4096),
    })
    .strict(),
  scope
    .extend({
      action: z.literal('bounds'),
      bounds: z
        .object({
          x: coordinate,
          y: coordinate,
          width: coordinate,
          height: coordinate,
        })
        .strict()
        .nullable(),
    })
    .strict(),
  scope
    .extend({
      action: z.literal('share'),
      enabled: z.boolean(),
      expectedUrl: z.string().max(4096),
    })
    .strict(),
  scope
    .extend({
      action: z.literal('propose'),
      title: z.string().trim().min(1).max(80),
      note: z.string().max(500),
      steps: z.array(z.string().min(1).max(120)).min(1).max(40),
    })
    .strict(),
]);

interface Panel {
  scope: BrowserScope;
  session?: BrowserSession;
  projectId?: string;
  starting?: { changed: (state: BrowserState) => void; cancel: () => void };
}

/** The application has a single workbench. A request can address only its own mount. */
export class BrowserService {
  private enabled = true;
  private owner?: BrowserWindow;
  private panel?: Panel;
  private revision = 0;
  private reveal?: {
    workspaceId: string;
    contextId: string;
    requestId: string;
    panel?: Panel;
    start: (panel: Panel) => void;
    cancel: () => void;
  };

  constructor(
    private readonly workspaces: Pick<WorkspaceManager, 'get'>,
    private readonly contexts: Pick<ChatContextsRepo, 'get'>,
    private readonly knowledge: Pick<
      WikiService,
      'createProposal' | 'getConfig'
    >,
    private readonly changed: (projectId: string) => void,
  ) {}

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      // Invalidate even a launch captured before there was a panel to close.
      this.revision++;
      this.close();
    }
  }

  bind(owner: BrowserWindow): void {
    this.close();
    this.owner = owner;
    const reset = (): void => {
      if (this.owner === owner) this.close();
    };
    owner.webContents.on(
      'did-start-navigation',
      (_event, _url, inPlace, main) => {
        if (main && !inPlace) reset();
      },
    );
    owner.webContents.on('render-process-gone', reset);
    owner.once('closed', () => {
      reset();
      if (this.owner === owner) this.owner = undefined;
    });
  }

  close(workspaceId?: string, contextId?: string): void {
    const reveal = this.reveal;
    if (
      reveal &&
      (!workspaceId || reveal.workspaceId === workspaceId) &&
      (!contextId || reveal.contextId === contextId)
    )
      reveal.cancel();
    this.disposePanel(workspaceId, contextId);
  }

  private disposePanel(workspaceId?: string, contextId?: string): void {
    const panel = this.panel;
    if (
      !panel ||
      (workspaceId && panel.scope.workspaceId !== workspaceId) ||
      (contextId && panel.scope.contextId !== contextId)
    )
      return;
    this.panel = undefined;
    if (this.reveal?.panel === panel) this.reveal.cancel();
    panel.starting?.cancel();
    panel.session?.close();
  }

  hasPanel(workspaceId: string, contextId: string): boolean {
    return (
      this.panel?.scope.workspaceId === workspaceId &&
      this.panel.scope.contextId === contextId
    );
  }

  access(
    workspaceId: string,
    contextId: string,
  ): ((action: BrowserAction) => Promise<string>) | undefined {
    const panel = this.panel;
    const session = panel?.session;
    const grant = session?.grant;
    if (!panel || !session || !grant || !this.hasPanel(workspaceId, contextId))
      return undefined;
    // Never resolve a subsequent tool call against a replacement panel or a new grant.
    return async (action) => {
      if (this.panel !== panel || session.grant !== grant) {
        throw new AppError('conflict', 'Browser access ended.');
      }
      return session.run(action, grant);
    };
  }

  /** Capture only an empty workbench or the current untouched blank panel.
   * The first navigation binds this turn permanently to its resulting grant. */
  onDemand(workspaceId: string, contextId: string): BrowserAccess | undefined {
    const owner = this.owner;
    const panel = this.panel;
    const revision = this.revision;
    const blank = panel?.session?.blank;
    if (
      !this.enabled ||
      !owner ||
      owner.isDestroyed() ||
      (panel && (!blank || !this.hasPanel(workspaceId, contextId)))
    )
      return;
    let bound: ReturnType<BrowserService['access']>;
    let started = false;
    return async (action, signal) => {
      if (signal.aborted) throw new AppError('conflict', 'Turn ended.');
      if (bound) return bound(action);
      if (
        started ||
        this.revision !== revision ||
        this.panel !== panel ||
        owner !== this.owner ||
        owner.isDestroyed() ||
        this.reveal ||
        (panel && panel.session?.blank !== blank)
      )
        throw new AppError('conflict', 'Browser session changed.');
      if (action.action !== 'navigate')
        return 'No page open. Call navigate with an absolute HTTP or HTTPS URL first.';
      const url = webUrl(action.url.trim());
      if (!url) throw new AppError('invalid_input', 'Invalid browser address.');
      started = true;
      return new Promise<string>((resolve, reject) => {
        const requestId = randomUUID();
        let opening: Panel | undefined;
        const cleanup = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
          if (this.reveal?.requestId === requestId) this.reveal = undefined;
          if (opening) opening.starting = undefined;
        };
        const cancel = () => {
          cleanup();
          reject(new AppError('conflict', 'Browser launch ended.'));
        };
        const timer = setTimeout(cancel, 12_000);
        signal.addEventListener('abort', cancel, { once: true });
        const start = (target: Panel) => {
          if (!target.session?.blank || !this.hasPanel(workspaceId, contextId))
            return cancel();
          this.reveal = undefined;
          opening = target;
          target.starting = {
            cancel,
            changed: (state) => {
              if (
                state.error ||
                state.sharingPaused ||
                (state.url && webUrl(state.url)?.origin !== url.origin)
              )
                return cancel();
              if (!state.shared || state.loading) return;
              bound = this.access(workspaceId, contextId);
              if (!bound) return cancel();
              cleanup();
              resolve('Navigated. Inspect or check to confirm the result.');
            },
          };
          try {
            target.session.control({ action: 'navigate', url: url.href });
          } catch {
            cancel();
          }
        };
        if (panel) return start(panel);
        const request = { workspaceId, contextId, requestId };
        this.reveal = { ...request, start, cancel };
        try {
          emit(owner.webContents, 'browser:reveal', request);
        } catch {
          cancel();
        }
      });
    };
  }

  async control(event: IpcMainInvokeEvent, input: unknown): Promise<void> {
    const owner = this.owner;
    if (
      !owner ||
      owner.isDestroyed() ||
      event.sender !== owner.webContents ||
      event.senderFrame !== owner.webContents.mainFrame
    ) {
      throw new AppError('invalid_input', 'Invalid browser owner.');
    }
    const parsed = command.safeParse(input);
    if (!parsed.success)
      throw new AppError('invalid_input', 'Invalid browser request.');
    if (!this.enabled && parsed.data.action !== 'close')
      throw new AppError('conflict', 'Built-in browser is disabled.');
    try {
      await this.apply(owner, parsed.data);
    } catch (error) {
      if (error instanceof AppError) throw error;
      // Do not let native exceptions (which may include URLs) reach boundary logging.
      throw new AppError('io', 'Browser operation failed.');
    }
  }

  private async apply(
    owner: BrowserWindow,
    request: BrowserRequest,
  ): Promise<void> {
    const { workspaceId, contextId, panelId } = request;
    if (request.action === 'open') {
      this.revision++;
      this.disposePanel();
      // Reserve synchronously so a close or newer open wins during the DB lookups.
      const panel: Panel = { scope: { workspaceId, contextId, panelId } };
      this.panel = panel;
      // Bind before the first await. A replacement panel cannot acknowledge
      // an earlier reveal, even if the user returns to the same chat.
      if (this.reveal) {
        if (
          this.reveal.workspaceId === workspaceId &&
          this.reveal.contextId === contextId
        )
          this.reveal.panel = panel;
        else this.reveal.cancel();
      }
      const [workspace, context] = await Promise.all([
        this.workspaces.get(workspaceId),
        this.contexts.get(contextId),
      ]);
      if (this.panel !== panel) return;
      if (
        !workspace ||
        workspace.status === 'archived' ||
        context?.workspaceId !== workspaceId
      ) {
        this.close();
        throw new AppError('not_found', 'Browser chat is unavailable.');
      }
      panel.projectId = workspace.projectId;
      const publish = (state: BrowserState): void => {
        if (this.panel === panel && !owner.isDestroyed()) {
          emit(owner.webContents, 'browser:state', {
            ...panel.scope,
            ...state,
          });
          panel.starting?.changed(state);
        }
      };
      panel.session = new BrowserSession(owner, publish);
      publish(panel.session.state);
      return;
    }
    const panel = this.panel;
    if (
      !panel ||
      panel.scope.panelId !== panelId ||
      panel.scope.workspaceId !== workspaceId ||
      panel.scope.contextId !== contextId
    ) {
      if (request.action === 'close') return;
      throw new AppError('conflict', 'Browser session ended.');
    }
    if (request.action === 'close') {
      this.disposePanel();
      return;
    }
    if (!panel.session || !panel.projectId)
      throw new AppError('conflict', 'Browser is not ready.');
    if (request.action === 'ready') {
      const reveal = this.reveal;
      if (
        reveal?.panel === panel &&
        reveal.requestId === request.requestId &&
        reveal.workspaceId === workspaceId &&
        reveal.contextId === contextId
      )
        reveal.start(panel);
      return;
    }
    if (
      request.action === 'navigate' ||
      request.action === 'share' ||
      request.action === 'stop' ||
      request.action === 'back' ||
      request.action === 'forward' ||
      request.action === 'reload' ||
      (request.action === 'bounds' &&
        !request.bounds &&
        panel.session.state.url)
    ) {
      if (this.reveal?.panel === panel) this.reveal.cancel();
      panel.starting?.cancel();
    }
    if (request.action === 'propose') {
      const { projectId } = panel;
      const proposal = validationProposal(
        projectId,
        request,
        panel.session.state.steps,
      );
      const config = await this.knowledge.getConfig(projectId);
      if (!config.enabled || config.storage !== 'local') {
        throw new AppError(
          'invalid_input',
          'Enable local project knowledge to save browser steps.',
        );
      }
      try {
        await this.knowledge.createProposal(proposal);
      } catch {
        throw new AppError('io', 'Could not create a Knowledge proposal.');
      }
      this.changed(projectId);
      return;
    }
    panel.session.control(request);
  }
}
