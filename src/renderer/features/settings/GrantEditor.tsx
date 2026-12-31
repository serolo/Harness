import { useId, useState } from 'react';
import type { ControlChoices, ControlGrant, ControlPolicy } from '@shared/ipc';
import { Button, Select } from '@renderer/components/ui';

type Mode = ControlPolicy['mode'];
export const permissionModes: Record<Mode, string> = {
  ask: 'Ask each time',
  custom: 'Custom',
  unattended: 'Unattended',
};
const descriptions: Record<Mode, string> = {
  ask: 'Confirm each new write in Desktop.',
  custom: 'Allow selected actions automatically and ask about the rest.',
  unattended:
    'Allow selected actions automatically and deny the rest without asking.',
};

// Only offer actions whose effects this version of Desktop can explain.
const actions = [
  ['project.add', 'Add projects'],
  ['project.clone', 'Clone projects'],
  [
    'project.expand',
    'Extend access to new projects',
    'Required to add or clone without a prompt.',
  ],
  ['project.remove', 'Remove projects'],
  ['workspace.create', 'Create workspaces'],
  [
    'workspace.setup',
    'Run project scripts',
    'Includes setup and archive scripts.',
  ],
  ['workspace.open', 'Open workspaces'],
  [
    'workspace.archive',
    'Archive workspaces',
    'Can stop processes and delete worktrees.',
  ],
  ['chat.create', 'Create chats'],
  ['chat.rename', 'Rename chats'],
  ['chat.fork', 'Fork chats'],
  ['chat.close', 'Close chats'],
  ['chat.send', 'Send messages', 'Can start an agent and run code.'],
  ['question.answer', 'Answer questions', 'Can resume agent work.'],
  ['session.stop', 'Stop turns'],
  ['session.finish', 'Finish turns', 'May stop child services.'],
  [
    'script.start',
    'Start saved scripts and groups',
    'Can execute project code.',
  ],
  ['script.stop', 'Stop a saved script'],
  ['script.stopAll', 'Stop all saved scripts in a workspace'],
  ['task.run', 'Run saved tasks', 'Can execute saved instructions.'],
  ['run.start', 'Start batches'],
  ['run.retry', 'Retry batches'],
  ['run.resume', 'Resume batches'],
  ['run.cancel', 'Cancel batches'],
] as const;
const lifetimes = [1, 30, 90, 180, 365, 'until-revoked'] as const;

interface Props {
  grant: ControlGrant;
  pairing?: boolean;
  onSave: (choices: ControlChoices) => Promise<void>;
  onCancel: () => void;
}

export function GrantEditor({
  grant,
  pairing = false,
  onSave,
  onCancel,
}: Props): React.JSX.Element {
  const group = useId();
  const [mode, setMode] = useState(grant.policy.mode);
  const [selected, setSelected] = useState(grant.policy.actions);
  const [expiration, setExpiration] = useState('keep');
  const [expand, setExpand] = useState(false);
  const [permanent, setPermanent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const available = actions.filter(([id]) =>
    grant.availableActions.includes(id),
  );
  const trusted =
    mode === 'ask' ? [] : available.filter(([id]) => selected.includes(id));
  const lifetime = lifetimes.find((value) => String(value) === expiration);
  const indefinite =
    lifetime === 'until-revoked' ||
    (!lifetime && grant.lifetime === 'until-revoked');
  const expanding = trusted.some(([id]) => id === 'project.expand');
  const changed =
    mode !== grant.policy.mode ||
    lifetime !== undefined ||
    trusted.length !== grant.policy.actions.length ||
    trusted.some(([id]) => !grant.policy.actions.includes(id));
  const needsAcknowledgement =
    (expanding && !expand) ||
    (indefinite && mode === 'unattended' && !permanent);
  const current =
    grant.lifetime === 'until-revoked'
      ? 'Until revoked'
      : new Date(grant.expiresAt).toLocaleString();
  async function save() {
    if (saving || needsAcknowledgement || (!pairing && !changed)) return;
    setSaving(true);
    setError('');
    try {
      await onSave({
        policy: { version: 1, mode, actions: trusted.map(([id]) => id) },
        ...(lifetime !== undefined ? { lifetime } : {}),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save permissions.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <fieldset disabled={saving} className="min-w-0 space-y-4 text-sm text-fg-1">
      <legend className="mb-1 break-all font-semibold">
        <bdi>{grant.label}</bdi>{' '}
        {grant.clientId && (
          <code className="text-xs text-fg-3">
            {grant.clientId.slice(0, 8)}
          </code>
        )}
      </legend>
      <div className="space-y-1 text-xs text-fg-2">
        <p>
          Every CLI and MCP connection using this key shares these permissions.
          Granted reads stay available.
        </p>
        <p className="break-words">Scopes · {grant.scopes.join(', ')}</p>
        <details
          open={grant.projectIds.length > 0 && grant.projectIds.length <= 3}
        >
          <summary className="cursor-pointer">
            Projects ({grant.projectIds.length})
          </summary>
          <ul className="max-h-32 overflow-auto">
            {grant.projectIds.map((id) => (
              <li key={id} className="break-all">
                {Object.hasOwn(grant.projectNames, id) && (
                  <bdi>{grant.projectNames[id]} </bdi>
                )}
                <code>{id}</code>
              </li>
            ))}
          </ul>
        </details>
      </div>
      <fieldset className="space-y-2">
        <legend className="font-medium">Approval mode</legend>
        {(Object.keys(permissionModes) as Mode[]).map((value) => (
          <label key={value} className="flex cursor-pointer items-start gap-2">
            <input
              className="mt-1 accent-accent"
              type="radio"
              name={group}
              aria-label={permissionModes[value]}
              aria-describedby={group + value}
              checked={mode === value}
              onChange={() => {
                setMode(value);
                setPermanent(false);
                setExpand(false);
              }}
            />
            <span>
              {permissionModes[value]}
              <span id={group + value} className="block text-xs text-fg-3">
                {descriptions[value]}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      {mode !== 'ask' && available.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="font-medium">Automatic approvals</legend>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => {
                setSelected(available.map(([id]) => id));
                setExpand(false);
                setPermanent(false);
              }}
            >
              Select all granted actions
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSelected([]);
                setPermanent(false);
              }}
            >
              Clear selection
            </Button>
          </div>
          <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr))]">
            {available.map(([id, label, hint]) => (
              <label key={id} className="flex cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1 accent-accent"
                  checked={selected.includes(id)}
                  aria-label={label}
                  aria-describedby={hint ? group + id : undefined}
                  onChange={(e) => {
                    setSelected(
                      e.target.checked
                        ? [...selected, id]
                        : selected.filter((item) => item !== id),
                    );
                    if (id === 'project.expand') setExpand(false);
                    setPermanent(false);
                  }}
                />
                <span>
                  {label}
                  {hint && (
                    <span id={group + id} className="block text-xs text-fg-3">
                      {hint}
                    </span>
                  )}
                </span>
              </label>
            ))}
          </div>
          {trusted.some(([id]) =>
            ['run.start', 'run.resume', 'run.retry'].includes(id),
          ) && (
            <p className="text-xs">
              Automatic batch execution also requires permission to create
              workspaces, create chats and send messages.
            </p>
          )}
          {expanding && (
            <label className="flex items-start gap-2 font-medium">
              <input
                type="checkbox"
                className="mt-1 accent-accent"
                checked={expand}
                onChange={(e) => setExpand(e.target.checked)}
              />
              I understand that new projects will inherit these permissions
            </label>
          )}
        </fieldset>
      )}
      <label className="flex flex-wrap items-center justify-between gap-2">
        Expiration
        <Select
          aria-label="Expiration"
          className="max-w-full"
          value={expiration}
          onChange={(e) => {
            setExpiration(e.target.value);
            setPermanent(false);
          }}
          options={[
            {
              value: 'keep',
              label: (pairing ? 'Requested · ' : 'Keep · ') + current,
            },
            ...lifetimes.map((value) => ({
              value: String(value),
              label:
                value === 'until-revoked'
                  ? 'Until revoked'
                  : value === 1
                    ? '1 day'
                    : value + ' days',
            })),
          ]}
        />
      </label>
      {(mode === 'unattended' || indefinite) && (
        <div className="space-y-2 rounded-2 border border-border-2 bg-bg-3 p-3 text-xs">
          {mode === 'unattended' && (
            <p>
              Automatic actions ·{' '}
              {trusted.map(([, label]) => label).join(', ') || 'None'}. Other
              writes will be denied.
            </p>
          )}
          {indefinite && (
            <p className="font-medium">
              This key will never expire. Anyone with the key can use it until
              you revoke it in Settings → Advanced.
            </p>
          )}
          {indefinite && mode === 'unattended' && (
            <label className="flex items-start gap-2">
              <input
                className="mt-0.5 accent-accent"
                type="checkbox"
                checked={permanent}
                onChange={(e) => setPermanent(e.target.checked)}
              />
              I understand this key can act without prompts until revoked
            </label>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel}>{pairing ? 'Deny' : 'Cancel'}</Button>
        <Button
          variant="primary"
          disabled={saving || needsAcknowledgement || (!pairing && !changed)}
          onClick={() => void save()}
        >
          {pairing ? 'Approve pairing' : 'Save permissions'}
        </Button>
      </div>
    </fieldset>
  );
}
