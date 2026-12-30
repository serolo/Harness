// Keep this path free of Electron, Git and process dependencies. Both the
// application manager and the offline chat session use this status transition.
import type { EventPayload } from '@shared/ipc';
import type { Workspace } from '@shared/models';
import type { WorkspacesRepo } from '../db/repos/workspaces';

export type WorkspaceStatusEmitter = (
  event: 'workspace:status',
  payload: EventPayload<'workspace:status'>,
) => void;

export class WorkspaceStatusManager {
  constructor(
    private readonly workspaces: Pick<WorkspacesRepo, 'setStatus'>,
    private readonly emitStatus: WorkspaceStatusEmitter,
  ) {}

  /** Transactional callers must buffer notifications until commit. */
  async setStatus(id: string, status: Workspace['status']): Promise<void> {
    await this.workspaces.setStatus(id, status);
    this.emitStatus('workspace:status', { workspaceId: id, status });
  }
}
