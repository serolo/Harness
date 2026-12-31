import type { ScriptTab, TerminalActionInfo } from '@shared/ipc';
import { AppError } from '@shared/errors';
import { treeKillEscalate } from '../process/kill';

export interface SavedAction {
  projectId: string;
  action: TerminalActionInfo;
  remote: boolean;
}

interface Execution {
  projectId: string;
  tab: ScriptTab;
  remote: boolean;
  pid: number;
  stopping?: Promise<void>;
  timer?: NodeJS.Timeout;
}

// Only custom action PTYs enter this table. Neither arbitrary terminals nor
// agent handles can be addressed, even with a valid PTY ID.
export class ScriptExecutions {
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
    const run: Execution = { projectId, remote, pid, tab };
    this.runs.set(executionId, run);
    const publish = () => {
      run.timer = undefined;
      if (remote) this.emit({ ...tab });
    };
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
        tab.status = run.stopping
          ? 'stopped'
          : signal || code !== 0
            ? 'failed'
            : 'exited';
        publish();
        const completed = [...this.runs.values()].filter(
          (r) => r.tab.status !== 'running',
        );
        if (completed.length > 100)
          this.runs.delete(completed[0].tab.executionId);
      },
    };
  }
  async stop(workspaceId: string, id: string, desktop = false) {
    const run = this.runs.get(id);
    if (!run || run.tab.workspaceId !== workspaceId || (desktop && !run.remote))
      throw new AppError('not_found', 'Unknown script execution.');
    if (run.tab.status !== 'running') return;
    run.stopping ??= treeKillEscalate(run.pid, 1000, true).catch(() => {
      run.stopping = undefined;
      throw new AppError('io', 'Script exit could not be confirmed.');
    });
    await run.stopping;
  }
}
