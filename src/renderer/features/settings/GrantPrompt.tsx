import { useEffect, useState } from 'react';
import type { Events } from '@shared/ipc';
import { Dialog } from '@renderer/components/ui';
import { invoke, onEvent } from '@renderer/ipc';
import { GrantEditor } from './GrantEditor';

type Prompt = Events['control:grantPrompt'];

export function GrantPrompt() {
  const [prompt, setPrompt] = useState<Prompt>();
  useEffect(() => {
    const open = onEvent('control:grantPrompt', setPrompt);
    const close = onEvent('control:grantClosed', ({ requestId }) =>
      setPrompt((current) =>
        current?.requestId === requestId ? undefined : current,
      ),
    );
    return () => {
      open();
      close();
    };
  }, []);
  if (!prompt) return null;
  const { grant, requestId, code } = prompt;
  const dismiss = () =>
    setPrompt((current) =>
      current?.requestId === requestId ? undefined : current,
    );
  const cancel = () => {
    dismiss();
    if (code)
      void invoke('control:resolvePair', { requestId, choices: null }).catch(
        () => {
          /* Desktop already closed this request. */
        },
      );
  };
  return (
    <Dialog
      key={requestId}
      width={680}
      title={code ? 'Pair CLI and MCP' : 'Manage permissions'}
      onClose={cancel}
    >
      {code ? (
        <p className="mb-3 text-sm text-fg-1">
          Continue only if your terminal shows{' '}
          <strong className="font-mono tracking-widest">{code}</strong>. Pairing
          replaces the local credential. Revoke unused keys in Settings.
        </p>
      ) : (
        <p className="mb-3 text-sm text-fg-2">
          Retry the original request after saving your changes.
        </p>
      )}
      <GrantEditor
        grant={grant}
        pairing={!!code}
        onCancel={cancel}
        onSave={async (choices) => {
          if (code) await invoke('control:resolvePair', { requestId, choices });
          else
            await invoke('control:updateGrant', {
              clientId: grant.clientId,
              expectedRevision: grant.revision,
              ...choices,
            });
          dismiss();
        }}
      />
    </Dialog>
  );
}
