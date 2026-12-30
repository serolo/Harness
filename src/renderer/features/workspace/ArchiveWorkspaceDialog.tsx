import { useEffect } from 'react';

import { Button, Dialog } from '@renderer/components/ui';
import {
  dismissArchiveConfirmation,
  dismissWorkspaceLifecycleError,
  useArchiveConfirmation,
} from './actions';

export function ArchiveWorkspaceDialog(): React.JSX.Element | null {
  const confirmation = useArchiveConfirmation((state) => state.current);
  const error = useArchiveConfirmation((state) => state.error);
  useEffect(
    () => () => {
      dismissArchiveConfirmation();
      dismissWorkspaceLifecycleError();
    },
    [],
  );
  if (confirmation === null && error !== null) {
    return (
      <Dialog
        title={error.title}
        onClose={dismissWorkspaceLifecycleError}
        footer={<Button onClick={dismissWorkspaceLifecycleError}>Close</Button>}
      >
        <p className="text-sm text-fg-2">{error.message}</p>
      </Dialog>
    );
  }
  if (confirmation === null) return null;
  const restoring = confirmation.action === 'restore';

  return (
    <Dialog
      title={confirmation.title}
      onClose={dismissArchiveConfirmation}
      data-testid={
        restoring ? 'workspace-restore-dialog' : 'workspace-archive-dialog'
      }
      footer={
        <>
          <Button
            variant="secondary"
            onClick={dismissArchiveConfirmation}
            data-testid="workspace-archive-cancel"
          >
            Cancel
          </Button>
          <Button
            variant={confirmation.willDeleteWorktree ? 'danger' : 'primary'}
            onClick={() => confirmation.settle(true)}
            data-testid={
              restoring
                ? 'workspace-restore-confirm'
                : 'workspace-archive-confirm'
            }
          >
            {restoring
              ? 'Restore workspace'
              : confirmation.willDeleteWorktree
                ? 'Archive and delete worktree'
                : 'Archive and keep worktree'}
          </Button>
        </>
      }
    >
      {confirmation.details.map((detail) => (
        <p key={detail} className="mb-2 text-sm text-fg-2">
          {detail}
        </p>
      ))}
    </Dialog>
  );
}
