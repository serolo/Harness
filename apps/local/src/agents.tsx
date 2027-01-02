import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Files,
  GitCompare,
  Play,
  Square,
  TerminalSquare,
  TriangleAlert,
} from 'lucide-react';
import type { Terminal } from '@xterm/xterm';
import {
  api,
  type AgentSession,
  type Project,
  type Provider,
  type Workspace,
} from './transport';
import '@xterm/xterm/css/xterm.css';
import './agents.css';
import { Review } from './review';

const providers = ['claude', 'codex'] as const;
const names = { claude: 'Claude Code', codex: 'Codex' };

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

type Context = { project: Project; workspace: Workspace; busy: boolean };

function available(project: Project, workspace: Workspace) {
  const tree = workspace.worktree;
  return project.available && (!tree || (tree.ready && !!tree.path));
}

function AgentPanel({
  project: { id, path },
  workspace: { id: workspace, worktree, name: workspaceName },
  provider,
  visible,
  busy,
  activity,
  unavailable,
}: Context & {
  provider: Provider;
  visible: boolean;
  unavailable: boolean;
  activity: (key: string, running: boolean) => void;
}) {
  const name = names[provider];
  const key = workspace + ':' + provider;
  const interactive = useRef(false);
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal>();
  const [starting, setStarting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [ended, setEnded] = useState('');
  const [stop, setStop] = useState<() => void>();
  const [stopping, setStopping] = useState(false);
  const [unknown, setUnknown] = useState(false);

  // xterm mixes user input and protocol replies on onData. Block user
  // events before xterm sees them, leaving its parser live in the background.
  useLayoutEffect(() => {
    interactive.current = visible;
    const element = host.current;
    if (!element || visible) return;
    terminal.current?.blur();
    element.inert = true;
    const events = [
      'keydown',
      'keypress',
      'keyup',
      'paste',
      'beforeinput',
      'input',
      'compositionstart',
      'compositionupdate',
      'compositionend',
      'focus',
    ];
    function block(event: Event) {
      event.preventDefault();
      event.stopPropagation();
      if (event.type === 'focus' && event.target instanceof HTMLElement)
        event.target.blur();
    }
    for (const type of events) element.addEventListener(type, block, true);
    return () => {
      element.inert = false;
      for (const type of events) element.removeEventListener(type, block, true);
    };
  }, [visible, attempt]);

  function launch() {
    activity(key, true);
    setError('');
    setUnknown(false);
    setStarting(true);
    setAttempt((n) => n + 1);
  }

  useEffect(() => {
    if (visible && !ended) terminal.current?.focus();
  }, [visible, ended]);

  // An ended terminal outlives its launch effect, including failed retries.
  useEffect(() => () => terminal.current?.dispose(), []);

  // Keep the same xterm and poller across view changes. Only an explicit
  // stop, terminal completion or native document/quit handling ends the PTY.
  useEffect(() => {
    if (!attempt) return;
    const element = host.current!;
    const previous = terminal.current;
    let disposed = false;
    let session: AgentSession | undefined;
    let timer: number | undefined;
    let observer: ResizeObserver | undefined;
    let term: Terminal | undefined;

    function report(reason: unknown) {
      if (!disposed && session) setError(message(reason));
    }
    function finish(status: string) {
      session = undefined;
      observer?.disconnect();
      if (disposed) return;
      setEnded(status);
      setStopping(false);
      setStop(undefined);
      activity(key, false);
    }
    async function stopSession() {
      if (!session || disposed) return;
      setStopping(true);
      try {
        await api.stopAgent(session);
        if (session) finish('Stop requested');
      } catch (reason) {
        report(reason);
        if (!disposed) setStopping(false);
      }
    }
    async function poll() {
      if (!session || disposed) return;
      try {
        const { bytes, exit } = await api.readAgent(session);
        if (!session || disposed) return;
        setUnknown(false);
        // Backpressure prevents fast output from growing xterm's input queue.
        if (bytes.length) {
          await new Promise<void>((done) =>
            term!.write(Uint8Array.from(bytes), done),
          );
        }
        if (!session || disposed) return;
        if (exit !== null) finish('Exit code ' + exit);
        else timer = window.setTimeout(poll, bytes.length ? 0 : 40);
      } catch (reason) {
        if (!session || disposed) return;
        if (
          message(reason) === 'Session unavailable. Process status unknown.'
        ) {
          finish(message(reason));
          return;
        }
        report(reason);
        setUnknown(true);
        timer = window.setTimeout(poll, 1000);
      }
    }
    async function start() {
      try {
        const [{ Terminal }, { FitAddon }] = await Promise.all([
          import('@xterm/xterm'),
          import('@xterm/addon-fit'),
        ]);
        if (disposed) return;
        term = new Terminal({
          fontFamily: 'Menlo, monospace',
          fontSize: 13,
          cursorBlink: true,
          scrollback: 5000,
          theme: {
            background: '#141518',
            foreground: '#ebedf0',
            cursor: '#f3b865',
          },
          linkHandler: { activate: () => {} },
        });
        // Never delegate clipboard access or URL activation to CLI output.
        term.parser.registerOscHandler(52, () => true);
        term.parser.registerOscHandler(8, () => true);
        const fit = new FitAddon();
        term.loadAddon(fit);

        const layout = () => {
          if (element.clientWidth && element.clientHeight) fit.fit();
        };
        if (!previous) {
          term.open(element);
          layout();
        }
        const started = await api.startAgent(
          id,
          workspace,
          provider,
          previous?.cols ?? term.cols,
          previous?.rows ?? term.rows,
        );
        if (disposed) return;
        if (
          started.id !== id ||
          started.workspace !== workspace ||
          started.provider !== provider ||
          !started.token
        ) {
          throw new Error(
            'Cannot verify the session owner. Process status unknown.',
          );
        }
        session = started;
        setStarting(false);
        setEnded('');
        if (previous) {
          previous.dispose();
          term.open(element);
        }
        terminal.current = term;
        // Preserve input ordering for large pastes. A 16K UTF-16 slice
        // stays below the broker's 64 KiB UTF-8 request limit.
        let writes = Promise.resolve();
        term.onData((data) => {
          writes = writes
            .then(async () => {
              let start = 0;
              while (session && !disposed && start < data.length) {
                let end = Math.min(start + 16384, data.length);
                const last = data.charCodeAt(end - 1);
                if (end < data.length && last >= 0xd800 && last <= 0xdbff)
                  end--;
                await api.writeAgent(session, data.slice(start, end));
                start = end;
              }
            })
            .catch(report);
        });
        term.onResize(({ cols, rows }) => {
          if (session && !disposed)
            void api.resizeAgent(session, cols, rows).catch(report);
        });
        if (previous) layout();
        observer = new ResizeObserver(layout);
        observer.observe(element);
        setStop(() => () => void stopSession());
        if (interactive.current && element.clientWidth) term.focus();
        void poll();
      } catch (reason) {
        if (disposed) return;
        setStarting(false);
        setError(message(reason));
        if (session) await stopSession();
        else {
          term?.dispose();
          term = undefined;
          activity(key, false);
          if (!previous) setAttempt(0);
        }
      }
    }
    void start();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      observer?.disconnect();
      if (term !== terminal.current) term?.dispose();
    };
  }, [attempt, id, workspace, provider, activity, key]);

  if (!visible && !attempt) return null;
  // Keep Stop accessible when verification prevents selecting the owner.
  const recovery = unavailable && !!attempt && !ended;
  return (
    <section
      className={recovery ? 'agent-recovery' : 'agent-panel'}
      hidden={!visible && !recovery}
      aria-label={name + ' terminal'}
    >
      {!attempt ? (
        <div className="empty welcome agent-launch">
          <div className="mark">
            <TerminalSquare size={38} />
          </div>
          <h2>{name}</h2>
          <p className="agent-path" dir="auto">
            {worktree ? worktree.path : path}
          </p>
          <p>
            This starts the installed CLI in a <strong>real shell</strong>. It
            can run commands, change files and send data to its provider. Your
            CLI permissions and usage charges apply.
          </p>
          <button className="primary" disabled={busy} onClick={launch}>
            <Play size={15} /> Start {name}
          </button>
          <small>
            {provider === 'claude'
              ? 'Manual permissions'
              : 'Workspace write · Approvals on request'}{' '}
            · Review prompts in the terminal. Sessions are not restored after
            restart.
          </small>
        </div>
      ) : (
        <>
          <div className="bar agent-status">
            <strong>
              {name}
              {recovery && ' · Checkout unavailable'}
            </strong>
            <span role="status">
              {ended ||
                (stopping
                  ? 'Stopping…'
                  : unknown
                    ? 'Status unknown'
                    : stop
                      ? 'Running'
                      : 'Starting…')}
            </span>
            {ended ? (
              <button
                className="right"
                disabled={busy || starting}
                onClick={launch}
              >
                <Play size={14} /> Start {name}
              </button>
            ) : stop ? (
              <button
                className="right"
                disabled={stopping || busy}
                onClick={stop}
              >
                <Square size={13} /> Stop {name}
                {recovery && ' in ' + workspaceName}
              </button>
            ) : null}
          </div>
          <div className="agent-screen" hidden={!visible}>
            <div ref={host} />
          </div>
        </>
      )}
      {error && (
        <div className="warning" role="alert">
          {error}
          <button className="right" onClick={() => setError('')}>
            Dismiss
          </button>
        </div>
      )}
    </section>
  );
}

function QuitDialog({ cancel }: { cancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  async function quit() {
    setPending(true);
    try {
      await api.quitAgents();
    } catch (reason) {
      setError(message(reason));
      setPending(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="agent-quit-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) cancel();
      }}
    >
      <h2 id="agent-quit-title">Stop active sessions?</h2>
      <p>
        Quitting requests a stop for all local sessions. Detached jobs may
        continue. Changes already made to files will remain on disk.
      </p>
      {error && (
        <div role="alert" className="warning">
          {error}
        </div>
      )}
      <div className="actions">
        <button disabled={pending} onClick={cancel}>
          Cancel
        </button>
        <button
          disabled={pending}
          className="primary"
          onClick={() => void quit()}
        >
          Stop all and quit
        </button>
      </div>
    </dialog>
  );
}

export function Agents({
  children,
  onRunning,
  onFiles,
  revision = 0,
  ...context
}: Context & {
  children: ReactNode;
  revision?: number;
  onRunning: (running: boolean) => void;
  onFiles: () => void;
}) {
  const [tab, setTab] = useState<'files' | 'changes' | Provider>('files');
  const { project, workspace } = context;
  const [owner, setOwner] = useState(workspace.id);
  if (owner !== workspace.id) {
    setOwner(workspace.id);
    setTab('files');
  }
  const [sessions, setSessions] = useState<Record<string, boolean>>({});
  const [closing, setClosing] = useState(false);
  const active = (item: Workspace, provider: Provider) =>
    sessions[item.id + ':' + provider];
  // Browsing workspaces share the project's verified root. Each linked
  // worktree has its own checkout, even when branches have identical content.
  const checkoutAgents = project.workspaces.reduce((count, item) => {
    if (item.id !== workspace.id && (item.worktree || workspace.worktree))
      return count;
    return (
      count + providers.filter((provider) => active(item, provider)).length
    );
  }, 0);
  const running = Object.values(sessions).some(Boolean);
  const activity = useCallback((key: string, live: boolean) => {
    setSessions((previous) => ({ ...previous, [key]: live }));
  }, []);
  const ready = available(project, workspace);
  useLayoutEffect(() => onRunning(running), [running, onRunning]);
  useEffect(() => {
    function requestClose() {
      setClosing(true);
    }
    window.addEventListener('harness-close-agents', requestClose);
    return () =>
      window.removeEventListener('harness-close-agents', requestClose);
  }, []);
  return (
    <>
      {ready && (
        <nav className="agent-tabs" aria-label="Workspace views">
          <button
            aria-pressed={tab === 'files'}
            disabled={context.busy}
            onClick={() => {
              if (tab !== 'files') onFiles();
              setTab('files');
            }}
          >
            <Files size={15} /> Files
          </button>
          <button
            aria-pressed={tab === 'changes'}
            disabled={context.busy}
            onClick={() => setTab('changes')}
          >
            <GitCompare size={15} /> Changes
          </button>
          {providers.map((provider) => (
            <button
              key={provider}
              aria-pressed={tab === provider}
              disabled={context.busy}
              onClick={() => setTab(provider)}
            >
              <TerminalSquare size={15} /> {names[provider]}
              {active(workspace, provider) && (
                <span className="agent-dot" title="Active session" />
              )}
            </button>
          ))}
          {running && (
            <span
              className="right agent-caution"
              title="Sessions keep running across workspaces."
            >
              <TriangleAlert size={14} /> Real shell · Can run commands and edit
              files
            </span>
          )}
        </nav>
      )}
      {ready && tab === 'changes' && (
        <Review
          id={context.project.id}
          workspace={context.workspace.id}
          revision={revision}
          agents={checkoutAgents}
        />
      )}
      <div className="agent-files" hidden={!!ready && tab !== 'files'}>
        {children}
      </div>
      {project.workspaces.flatMap((item) =>
        providers.map((provider) => (
          <AgentPanel
            key={item.id + ':' + provider}
            {...context}
            workspace={item}
            visible={!!ready && item.id === workspace.id && tab === provider}
            unavailable={!available(project, item)}
            provider={provider}
            activity={activity}
          />
        )),
      )}
      {closing && <QuitDialog cancel={() => setClosing(false)} />}
    </>
  );
}
