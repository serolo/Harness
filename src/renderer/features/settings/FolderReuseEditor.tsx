import { useEffect, useState } from 'react';
import { Button, Input, Select } from '@renderer/components/ui';
import {
  isWorkspaceReusePath,
  type WorkspaceReuseFolder,
} from '@shared/settings';

export function FolderReuseEditor({
  folders,
  onSet,
}: {
  folders: WorkspaceReuseFolder[];
  onSet: (keyPath: string, value: unknown) => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState(folders);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDraft(folders);
    setError(null);
  }, [folders]);
  const save = (): void => {
    if (draft.some((folder) => !isWorkspaceReusePath(folder.path))) {
      setError(
        'Enter relative folder paths, such as node_modules or assets/models.',
      );
      return;
    }
    if (
      draft.some((folder, index) =>
        draft.slice(0, index).some((other) => {
          const a = folder.path.toLowerCase();
          const b = other.path.toLowerCase();
          return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
        }),
      )
    ) {
      setError('Folders must not overlap or repeat.');
      return;
    }
    setError(null);
    onSet('workspace.reuseFolders', draft);
  };
  return (
    <section
      className="mt-8 space-y-4 border-t border-border-1 pt-8"
      aria-label="Workspace folder reuse"
    >
      <div>
        <h2 className="text-base font-semibold text-fg-1">
          Workspace folder reuse
        </h2>
        <p className="mt-1 text-sm text-fg-2">
          Save disk space when creating or restoring workspaces. Existing
          folders are kept.
        </p>
      </div>
      <p className="text-sm text-fg-2">
        Copy-on-write keeps changes isolated on supported disks. Shared links
        use folders in the project checkout; edits and cleanup commands affect
        every linked workspace.
      </p>
      <p className="text-sm text-fg-2">
        For node_modules, Harness saves a snapshot after successful setup and
        reuses matching npm or Yarn installs. Yarn monorepos using the
        node-modules linker include nested dependencies and links to each
        workspace’s own source files. Only copy-on-write is available. Setup
        still runs: keep <code>yarn install --immutable</code> for Yarn, or use{' '}
        <code>test -d node_modules || npm ci</code> for npm.
      </p>
      {draft.map((folder, index) => (
        <div className="flex items-center gap-2" key={index}>
          <Input
            aria-label={`Folder ${index + 1}`}
            value={folder.path}
            placeholder="node_modules"
            className="min-w-0 flex-1"
            onChange={(event) => {
              const path = event.target.value;
              setDraft(
                draft.map((entry, item) =>
                  item === index
                    ? {
                        ...entry,
                        path,
                        mode: path === 'node_modules' ? 'clone' : entry.mode,
                      }
                    : entry,
                ),
              );
            }}
          />
          <Select
            aria-label={`Reuse mode ${index + 1}`}
            value={folder.mode}
            options={[
              { value: 'clone', label: 'Copy-on-write' },
              ...(folder.path === 'node_modules'
                ? []
                : [{ value: 'symlink', label: 'Shared link' }]),
            ]}
            onChange={(event) =>
              setDraft(
                draft.map((entry, item) =>
                  item === index
                    ? {
                        ...entry,
                        mode: event.target
                          .value as WorkspaceReuseFolder['mode'],
                      }
                    : entry,
                ),
              )
            }
          />
          <Button
            variant="ghost"
            aria-label={`Remove folder ${index + 1}`}
            onClick={() => setDraft(draft.filter((_, item) => item !== index))}
          >
            Remove
          </Button>
        </div>
      ))}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          disabled={draft.length >= 20}
          onClick={() => setDraft([...draft, { path: '', mode: 'clone' }])}
        >
          Add folder
        </Button>
        <Button onClick={save}>Save folder reuse</Button>
      </div>
    </section>
  );
}
