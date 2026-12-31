import type { ScriptTab, TerminalActionInfo } from '@shared/ipc';
import { AppError } from '@shared/errors';
import { ScriptTree } from './scriptTree';

export interface SavedAction {
  projectId: string;
  action: TerminalActionInfo;
  remote: boolean;
}

interface Execution {
  projectId: string;
  tab: ScriptTab;
  remote: boolean;
  tree: ScriptTree;
  exited: boolean;
  stoppingRequested: boolean;
  publish: () => void;
  stopping?: Promise<void>;
  timer?: NodeJS.Timeout;
}

// Only custom action PTYs enter this table. Neither arbitrary terminals nor
// agent handles can be addressed, even with a valid PTY ID.
export class ScriptExecutions {
  private completed: string[] = [];
  private runs = new Map<string, Execution>();
  constructor(private emit: (tab: ScriptTab) => void = () => {}) {}

  tabs() {
    return [...this.runs.values()]
      .filter((r) => r.remote)
      .map((r) => ({ ...r.tab }));
  }
  list(projectId: string, workspaceId: string) {
    return [...this.runs.values()]
      .filter(
        (r) => r.projectId === projectId && r.tab.workspaceId === workspaceId,
      )
      .map(({ tab: { executionId, actionId, name, status, exitCode } }) => ({
        executionId,
        actionId,
        name,
        status,
        exitCode,
      }));
  }
  assertIdle(workspaceId: string, actionId: string) {
    for (const { tab } of this.runs.values())
      if (
        tab.workspaceId === workspaceId &&
        tab.actionId === actionId &&
        tab.status === 'running'
      )
        throw new AppError('conflict', 'Script already running.');
  }
  track(
    saved: SavedAction,
    workspaceId: string,
    executionId: string,
    pid: number,
  ) {
    const { action, projectId, remote } = saved;
    const tab: ScriptTab = {
      workspaceId,
      executionId,
      actionId: action.id,
      name: action.scriptName!,
      title: action.title,
      output: '',
      status: 'running',
      exitCode: null,
    };
    const publish = () => {
      run.timer = undefined;
      if (remote) this.emit({ ...tab });
    };
    const run: Execution = {
      projectId,
      remote,
      tree: new ScriptTree(pid),
      tab,
      exited: false,
      stoppingRequested: false,
      publish,
    };
    this.runs.set(executionId, run);
    publish();
    return {
      data: (data: string) => {
        if (!remote || tab.status !== 'running') return;
        tab.output = (tab.output + data).slice(-32768);
        run.timer ??= setTimeout(publish, 100);
      },
      exit: (code: number, signal?: number) => {
        clearTimeout(run.timer);
        tab.exitCode = signal ? null : code;
        run.exited = true;
        // A shell exit alone cannot prove its children have terminated.
        if (!run.stoppingRequested)
          this.finish(run, signal || code !== 0 ? 'failed' : 'exited');
      },
    };
  }
  private finish(
    run: Execution,
    status: Exclude<ScriptTab['status'], 'running'>,
  ) {
    run.tab.status = status;
    this.completed.push(run.tab.executionId);
    if (this.completed.length > 100) this.runs.delete(this.completed.shift()!);
    run.publish();
  }
  // The registry removes handles before awaiting teardown. Archive must also
  // join outstanding stops whose PTY leader has already exited.
  async drainWorkspace(workspaceId: string) {
    const pending = [...this.runs.values()].filter(
      ({ tab }) => tab.workspaceId === workspaceId && tab.status === 'running',
    );
    await Promise.all(
      pending.map(({ tab }) => this.stop(workspaceId, tab.executionId)),
    );
  }

  stopTracked(id: string) {
    const run = this.runs.get(id);
    if (run) return this.stop(run.tab.workspaceId, id);
    return undefined;
  }

  async stop(workspaceId: string, id: string, desktop = false) {
    const run = this.runs.get(id);
    if (!run || run.tab.workspaceId !== workspaceId || (desktop && !run.remote))
      throw new AppError('not_found', 'Unknown script execution.');
    if (run.tab.status !== 'running') return;
    run.stoppingRequested = true;
    run.stopping ??= run.tree
      .stop(() => run.exited)
      .then(() => this.finish(run, 'stopped'))
      .catch(() => {
        run.stopping = undefined;
        throw new AppError('io', 'Script exit could not be confirmed.');
      });
    await run.stopping;
  }
}
