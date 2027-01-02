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
import { api, type Project, type Provider, type Workspace } from './transport';
import '@xterm/xterm/css/xterm.css';
import './agents.css';
import { Review } from './review';

const providers = ['claude', 'codex'] as const;
const names = { claude: 'Claude Code', codex: 'Codex' };

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

type Context = { project: Project; workspace: Workspace; busy: boolean };

function AgentPanel({
  project: { id, path },
  workspace: { id: workspace, worktree },
  provider,
  visible,
  busy,
  activity,
}: Context & {
  provider: Provider;
  visible: boolean;
  activity: (provider: Provider, running: boolean) => void;
}) {
  const name = names[provider];
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [ended, setEnded] = useState('');
  const [stop, setStop] = useState<() => void>();
  const [stopping, setStopping] = useState(false);

  function launch() {
    activity(provider, true);
    setError('');
    setEnded('');
    setAttempt((n) => n + 1);
  }

  useEffect(() => {
    if (visible && !ended) terminal.current?.focus();
  }, [visible, ended]);

  // The effect owns the PTY for one explicit launch. Switching tabs only
  // hides the host. Both agents keep receiving output in the background.
  useEffect(() => {
    if (!attempt) return;
    const element = host.current!;
    let disposed = false;
    let token: string | undefined;
    let timer: number | undefined;
    let observer: ResizeObserver | undefined;
    let term: Terminal | undefined;

    function report(reason: unknown) {
      if (!disposed && token) setError(message(reason));
    }
    function finish(status: string) {
      token = undefined;
      observer?.disconnect();
      if (disposed) return;
      setEnded(status);
      setStopping(false);
      setStop(undefined);
      activity(provider, false);
    }
    async function stopSession() {
      if (!token || disposed) return;
      setStopping(true);
      try {
        await api.stopAgent(token);
        if (token) finish('Stopped');
      } catch (reason) {
        report(reason);
        if (!disposed) setStopping(false);
      }
    }
    async function poll() {
      if (!token || disposed) return;
      try {
        const { bytes, exit } = await api.readAgent(token);
        if (!token || disposed) return;
        // Backpressure prevents fast output from growing xterm's input queue.
        if (bytes.length) {
          await new Promise<void>((done) =>
            term!.write(Uint8Array.from(bytes), done),
          );
        }
        if (!token || disposed) return;
        if (exit !== null) finish('Exit code ' + exit);
        else timer = window.setTimeout(poll, bytes.length ? 0 : 40);
      } catch (reason) {
        if (message(reason) === 'This agent session has ended.') {
          finish('Session ended');
          return;
        }
        report(reason);
        if (token && !disposed) timer = window.setTimeout(poll, 1000);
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
        terminal.current = term;
        // Never delegate clipboard access or URL activation to CLI output.
        term.parser.registerOscHandler(52, () => true);
        term.parser.registerOscHandler(8, () => true);
        const fit = new FitAddon();
        term.loadAddon(fit);
        term.open(element);
        const layout = () => {
          if (element.clientWidth && element.clientHeight) fit.fit();
        };
        layout();
        token = await api.startAgent(
          id,
          workspace,
          provider,
          term.cols,
          term.rows,
        );
        if (disposed) {
          await api.stopAgent(token);
          return;
        }
        // Preserve input ordering for large pastes. A 16K UTF-16 slice
        // stays below the broker's 64 KiB UTF-8 request limit.
        let writes = Promise.resolve();
        term.onData((data) => {
          writes = writes
            .then(async () => {
              let start = 0;
              while (token && !disposed && start < data.length) {
                let end = Math.min(start + 16384, data.length);
                const last = data.charCodeAt(end - 1);
                if (end < data.length && last >= 0xd800 && last <= 0xdbff)
                  end--;
                await api.writeAgent(token, data.slice(start, end));
                start = end;
              }
            })
            .catch(report);
        });
        term.onResize(({ cols, rows }) => {
          if (token && !disposed)
            void api.resizeAgent(token, cols, rows).catch(report);
        });
        observer = new ResizeObserver(layout);
        observer.observe(element);
        setStop(() => () => void stopSession());
        if (element.clientWidth) term.focus();
        void poll();
      } catch (reason) {
        if (disposed) return;
        setError(message(reason));
        if (token) await stopSession();
        else {
          finish('');
          setAttempt(0);
        }
      }
    }
    void start();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      observer?.disconnect();
      terminal.current = undefined;
      term?.dispose();
      if (token) void api.stopAgent(token).catch(() => {});
    };
  }, [attempt, id, workspace, provider, activity]);

  if (!visible && !attempt) return null;
  return (
    <section
      className="agent-panel"
      hidden={!visible}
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
            · Review prompts in the terminal.
          </small>
        </div>
      ) : (
        <>
          <div className="bar agent-status">
            <strong>{name}</strong>
            <span role="status">
              {ended ||
                (stopping ? 'Stopping…' : stop ? 'Running' : 'Starting…')}
            </span>
            {ended ? (
              <button className="right" disabled={busy} onClick={launch}>
                <Play size={14} /> Start {name}
              </button>
            ) : stop ? (
              <button
                className="right"
                disabled={stopping || busy}
                onClick={stop}
              >
                <Square size={13} /> Stop {name}
              </button>
            ) : null}
          </div>
          <div className="agent-screen">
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
        Quitting Harness Local will interrupt running commands. Changes already
        made to files will remain on disk.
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
  const [active, setActive] = useState({ claude: false, codex: false });
  const [closing, setClosing] = useState(false);
  const running = active.claude || active.codex;
  const activity = useCallback((provider: Provider, live: boolean) => {
    setActive((previous) => ({ ...previous, [provider]: live }));
  }, []);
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
            {active[provider] && (
              <span className="agent-dot" title="Active session" />
            )}
          </button>
        ))}
        {running && (
          <span
            className="right agent-caution"
            title="Stop sessions before switching workspaces."
          >
            <TriangleAlert size={14} /> Real shell · Can run commands and edit
            files
          </span>
        )}
      </nav>
      {tab === 'changes' && (
        <Review
          id={context.project.id}
          workspace={context.workspace.id}
          revision={revision}
          agents={Number(active.claude) + Number(active.codex)}
        />
      )}
      <div className="agent-files" hidden={tab !== 'files'}>
        {children}
      </div>
      {providers.map((provider) => (
        <AgentPanel
          key={provider}
          {...context}
          visible={tab === provider}
          provider={provider}
          activity={activity}
        />
      ))}
      {closing && <QuitDialog cancel={() => setClosing(false)} />}
    </>
  );
}
