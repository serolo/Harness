import { FixtureGitWorkbenchView } from './FixtureGitWorkbench';
import { useFixtureGitStaging } from './useFixtureGitStaging';

export function FixtureGitStaging({
  workspaceId,
}: {
  workspaceId: string;
}): React.JSX.Element {
  const workbench = useFixtureGitStaging(workspaceId);
  return <FixtureGitWorkbenchView {...workbench} />;
}
