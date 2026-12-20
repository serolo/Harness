import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { WebContentsView, type BrowserWindow } from 'electron';
import { AppError } from '@shared/errors';
import type {
  BrowserAction,
  BrowserBounds,
  BrowserControl,
  BrowserState,
} from '@shared/browser';
import { interactionStep, routePattern, webUrl } from './actions';

const ACCESS_ENDED =
  'Browser access ended. Check sharing and send a new message.';
const FAILED = 'Page could not load. Check the address or reload.';

/** One guest per panel lifetime. A grant never follows navigation to another origin. */
export class BrowserSession {
  private readonly view: WebContentsView;
  private attached = false;
  private closed = false;
  private error?: string;
  private url = '';
  private loaded = false;
  private paused = false;
  private selectedOrigin?: string;
  private blankId = randomUUID();
  private access?: { origin: string; id: string };
  private steps: string[] = [];
  private pending?: { id: string; finish: (text: string) => void };

  constructor(
    private readonly owner: BrowserWindow,
    private readonly publish: (state: BrowserState) => void,
  ) {
    this.view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, '../preload/browser.cjs'),
        partition: 'validation-' + randomUUID(),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        webviewTag: false,
        devTools: false,
        disableDialogs: true,
        navigateOnDragDrop: false,
        spellcheck: false,
      },
    });
    const guest = this.view.webContents;
    guest.session.setPermissionRequestHandler((_wc, _permission, respond) =>
      respond(false),
    );
    guest.session.setPermissionCheckHandler(() => false);
    guest.session.setDevicePermissionHandler(() => false);
    guest.session.setDisplayMediaRequestHandler((_req, respond) => respond({}));
    guest.session.on('will-download', (event) => event.preventDefault());
    guest.setWindowOpenHandler(() => ({ action: 'deny' }));
    guest.on('will-attach-webview', (event) => event.preventDefault());
    const guard = (event: {
      url: string;
      isMainFrame: boolean;
      preventDefault(): void;
    }): void => {
      const url = webUrl(event.url);
      if (
        !url ||
        (event.isMainFrame && this.access && this.access.origin !== url.origin)
      ) {
        event.preventDefault();
        if (event.isMainFrame) {
          this.error = url
            ? 'Pause sharing before following a link to another site.'
            : 'Only HTTP and HTTPS pages are supported.';
          this.update();
        }
      }
    };
    guest.on('will-frame-navigate', guard);
    guest.on('will-redirect', guard);
    guest.on('did-start-navigation', (event) => {
      if (!event.isMainFrame) return;
      const url = webUrl(event.url);
      if (this.access && url?.origin !== this.access.origin) this.revoke();
      this.error = undefined;
      this.update();
    });
    guest.on('did-navigate', (_event, url) => this.arrived(url));
    guest.on('did-navigate-in-page', (_event, url, main) => {
      if (main) this.arrived(url);
    });
    guest.on('did-start-loading', () => this.update());
    guest.on('did-stop-loading', () => {
      this.tryShare();
      this.update();
    });
    guest.on('did-fail-load', (_e, code, _msg, _url, main) => {
      if (main && code !== -3) this.failed();
    });
    guest.on('render-process-gone', () => this.failed());
    guest.ipc.on(
      'guest:step',
      (
        event,
        action: unknown,
        tag: unknown,
        testId: unknown,
        ordinal: unknown,
      ) => {
        if (event.senderFrame !== guest.mainFrame || !this.attached) return;
        const step = interactionStep(action, tag, testId, ordinal);
        if (step) this.record(step);
      },
    );
    guest.ipc.on('guest:result', (event, id: unknown, result: unknown) => {
      if (
        event.senderFrame !== guest.mainFrame ||
        !this.pending ||
        id !== this.pending.id ||
        typeof result !== 'string' ||
        result.length > 8192
      )
        return;
      this.pending.finish(result);
    });
  }

  get blank(): string | undefined {
    if (
      !this.closed &&
      !this.paused &&
      !this.url &&
      !this.selectedOrigin &&
      !this.view.webContents.isDestroyed() &&
      !this.view.webContents.isLoadingMainFrame()
    )
      return this.blankId;
    return undefined;
  }

  get grant(): string | undefined {
    if (
      !this.attached ||
      !this.access ||
      this.closed ||
      this.view.webContents.isDestroyed()
    )
      return;
    return webUrl(this.view.webContents.getURL())?.origin === this.access.origin
      ? this.access.id
      : undefined;
  }

  get state(): BrowserState {
    const guest = this.view.webContents;
    return {
      url: this.url,
      shared: !!this.grant,
      sharingPaused: this.paused,
      steps: [...this.steps],
      error: this.error,
      loading: guest.isLoadingMainFrame(),
      canGoBack: guest.navigationHistory.getActiveIndex() > 0,
      canGoForward:
        guest.navigationHistory.getActiveIndex() + 1 <
        guest.navigationHistory.length(),
    };
  }

  private update(): void {
    if (!this.closed && !this.view.webContents.isDestroyed())
      this.publish(this.state);
  }

  private record(step: string): void {
    this.steps.push(step);
    if (this.steps.length > 40) this.steps.shift();
    this.update();
  }

  private arrived(value: string): void {
    const url = webUrl(value);
    if (!url) return this.failed();
    if (this.access && this.access.origin !== url.origin) this.revoke();
    this.error = undefined;
    this.url = url.origin + url.pathname;
    this.loaded = true;
    this.tryShare();
    this.record('Visit ' + routePattern(url));
  }

  private failed(): void {
    const current = webUrl(this.view.webContents.getURL());
    if (current) this.url = current.origin + current.pathname;
    this.error = FAILED;
    this.loaded = false;
    this.revoke();
    this.update();
  }

  private revoke(): void {
    this.access = undefined;
    this.pending?.finish(ACCESS_ENDED);
  }

  // The first document may finish loading before the renderer attaches its
  // viewport. Reattaching creates a fresh grant, never reviving an old turn.
  private tryShare(): void {
    const guest = this.view.webContents;
    if (
      this.closed ||
      this.paused ||
      this.access ||
      !this.attached ||
      !this.loaded ||
      guest.isDestroyed() ||
      guest.isLoadingMainFrame()
    )
      return;
    const current = webUrl(guest.getURL());
    if (!current || this.url !== current.origin + current.pathname) return;
    // Redirects, history, and canceled loads can leave a different site visible
    // from the one entered in the toolbar. Let the user resume on that site.
    if (current.origin !== this.selectedOrigin) {
      this.paused = true;
      return;
    }
    this.access = { origin: current.origin, id: randomUUID() };
  }

  private place(bounds: BrowserBounds | null): void {
    const zoom = this.owner.webContents.getZoomFactor();
    const [width, height] = this.owner.getContentSize();
    const x = Math.max(0, Math.round((bounds?.x ?? 0) * zoom));
    const y = Math.max(0, Math.round((bounds?.y ?? 0) * zoom));
    const w = Math.min(width - x, Math.round((bounds?.width ?? 0) * zoom));
    const h = Math.min(height - y, Math.round((bounds?.height ?? 0) * zoom));
    if (w <= 0 || h <= 0) {
      if (this.attached) this.owner.contentView.removeChildView(this.view);
      this.attached = false;
      this.revoke();
      this.update();
      return;
    }
    this.view.setBounds({ x, y, width: w, height: h });
    if (!this.attached) {
      this.owner.contentView.addChildView(this.view);
      this.attached = true;
      this.tryShare();
      this.update();
    }
  }

  control(command: BrowserControl): void {
    const guest = this.view.webContents;
    if (this.closed || guest.isDestroyed())
      throw new AppError('conflict', ACCESS_ENDED);
    switch (command.action) {
      case 'bounds':
        return this.place(command.bounds);
      case 'share': {
        if (!command.enabled) {
          this.blankId = randomUUID();
          this.paused = true;
          this.revoke();
        } else if (
          !this.url &&
          !command.expectedUrl &&
          !guest.isLoadingMainFrame()
        ) {
          this.paused = false;
        } else {
          const url = webUrl(guest.getURL());
          if (
            !url ||
            !this.loaded ||
            this.url !== command.expectedUrl ||
            command.expectedUrl !== url.origin + url.pathname ||
            !this.attached ||
            guest.isLoadingMainFrame()
          ) {
            throw new AppError('conflict', 'Load a page before sharing.');
          }
          this.selectedOrigin = url.origin;
          this.paused = false;
          this.tryShare();
        }
        break;
      }
      case 'navigate': {
        const url = webUrl(command.url.trim());
        if (!url)
          throw new AppError(
            'invalid_input',
            'Enter an HTTP or HTTPS address without credentials.',
          );
        if (this.access && this.access.origin !== url.origin) this.revoke();
        this.selectedOrigin = url.origin;
        // Keep the committed address visible until navigation succeeds. A download,
        // cancelled load or 204 may leave the preceding document on screen.
        this.error = undefined;
        // did-fail-load handles non-cancellation failures without exposing the URL.
        void guest.loadURL(url.href).catch(() => {});
        break;
      }
      case 'back':
      case 'forward': {
        // Chromium may skip SPA entries created by scripted interactions when
        // using goBack(). The workbench traverses the exact recorded entries.
        const history = guest.navigationHistory;
        const index =
          history.getActiveIndex() + (command.action === 'back' ? -1 : 1);
        if (index >= 0 && index < history.length()) {
          const target = webUrl(history.getEntryAtIndex(index).url);
          if (target) {
            if (this.access && this.access.origin !== target.origin)
              this.revoke();
            history.goToIndex(index);
          }
        }
        break;
      }
      case 'reload':
        guest.reload();
        break;
      case 'stop':
        guest.stop();
        break;
      case 'clear':
        this.steps = [];
        break;
    }
    this.update();
  }

  async run(action: BrowserAction, grant: string): Promise<string> {
    const guest = this.view.webContents;
    if (!this.access || this.grant !== grant)
      throw new AppError('conflict', ACCESS_ENDED);
    if (this.pending || guest.isLoadingMainFrame())
      throw new AppError('conflict', 'Browser busy. Inspect again when ready.');
    const origin = this.access.origin;
    if (action.action === 'navigate') {
      let url: URL | undefined;
      try {
        url = webUrl(new URL(action.url, guest.getURL()).href);
      } catch {
        // Invalid URL falls through to the same fixed error as an invalid origin.
      }
      if (!url || url.origin !== origin)
        throw new AppError('invalid_input', 'Use a URL on the shared site.');
      try {
        await guest.loadURL(url.href);
      } catch {
        throw new AppError('io', FAILED);
      }
      if (grant !== this.grant) throw new AppError('conflict', ACCESS_ENDED);
      return 'Navigated. Inspect or check to confirm the result.';
    }
    const result = await new Promise<string>((resolve) => {
      const id = randomUUID();
      const finish = (text: string): void => {
        clearTimeout(timer);
        this.pending = undefined;
        resolve(text);
      };
      const timer = setTimeout(
        () => finish('No response. Inspect before retrying.'),
        4000,
      );
      this.pending = { id, finish };
      try {
        guest.mainFrame.send('guest:action', id, origin, action);
      } catch {
        finish('Page unavailable. Inspect again when ready.');
      }
    });
    if (grant !== this.grant) throw new AppError('conflict', ACCESS_ENDED);
    if (action.action === 'check') {
      if (result.startsWith('PASS:'))
        this.record('Check visible text — passed');
      if (result.startsWith('FAIL:'))
        this.record('Check visible text — failed');
    }
    return result;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.revoke();
    if (this.attached && !this.owner.isDestroyed())
      this.owner.contentView.removeChildView(this.view);
    const guest = this.view.webContents;
    if (!guest.isDestroyed()) {
      const partition = guest.session;
      guest.close({ waitForBeforeUnload: false });
      void partition.clearStorageData().catch(() => {});
    }
  }
}
