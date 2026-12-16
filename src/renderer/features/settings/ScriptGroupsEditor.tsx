import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';

import type { NamedScript } from '@shared/settings';
import {
  Button,
  Checkbox,
  Dialog,
  IconButton,
  Input,
} from '@renderer/components/ui';

interface GroupDraft {
  original?: string;
  name: string;
  members: string[];
}

const MAX_GROUP_NAME_LENGTH = 80;

function title(script: NamedScript): string {
  return script.label?.trim() || script.name;
}

export function ScriptGroupsEditor({
  scripts,
  onCommit,
}: {
  scripts: NamedScript[];
  onCommit: (scripts: NamedScript[]) => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState<GroupDraft | null>(null);
  const groups = new Map<string, NamedScript[]>();
  const counts = new Map<string, number>();
  for (const script of scripts) {
    counts.set(script.name, (counts.get(script.name) ?? 0) + 1);
    for (const group of new Set(script.groups)) {
      const members = groups.get(group) ?? [];
      members.push(script);
      groups.set(group, members);
    }
  }
  const eligible = scripts.filter(
    (script) =>
      script.name.trim() &&
      script.command.trim() &&
      counts.get(script.name) === 1,
  );
  const name = draft?.name.trim() ?? '';
  const duplicate = [...groups.keys()].some(
    (group) =>
      group !== draft?.original && group.toLowerCase() === name.toLowerCase(),
  );
  const selected = new Set(
    eligible.filter((script) => draft?.members.includes(script.name)),
  );

  // Membership travels with the script through renames and reordering. Commit all
  // affected rows in one scripts.run write so a rename never leaves a partial group.
  function commit(
    original: string | undefined,
    members: Set<NamedScript>,
  ): void {
    const next = scripts.map((script) => {
      const { groups, ...rest } = script;
      const updated = (groups ?? []).filter((group) => group !== original);
      if (members.has(script)) updated.push(name);
      return updated.length ? { ...rest, groups: updated } : rest;
    });
    onCommit(next);
    setDraft(null);
  }

  return (
    <section className="mt-8 space-y-3 border-t border-border-1 pt-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-fg-1">Script groups</h2>
          <p className="mt-1 text-sm text-fg-2">
            Launch multiple actions from the terminal’s Run menu. Each opens in
            its own tab. Running actions are skipped.
          </p>
          {eligible.length < 2 || counts.size !== scripts.length ? (
            <p className="mt-1 text-sm text-fg-3">
              Add at least two actions. Give each a unique name and a command.
            </p>
          ) : null}
        </div>
        <Button
          className="shrink-0"
          disabled={eligible.length < 2}
          onClick={() => setDraft({ name: '', members: [] })}
        >
          <Plus className="h-4 w-4" aria-hidden />
          Add group
        </Button>
      </div>

      {[...groups].map(([group, members]) => (
        <div
          key={group}
          className="flex items-center gap-2 rounded-3 border border-border-1 p-3"
        >
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-sm font-medium text-fg-1">
              {group}
            </h3>
            <p className="break-words text-sm text-fg-2">
              {members.map(title).join(' · ')}
            </p>
            {members.length < 2 ||
            members.some((script) => !eligible.includes(script)) ? (
              <p className="mt-1 text-sm text-warn">
                Edit this group to select at least two valid actions.
              </p>
            ) : null}
          </div>
          <IconButton
            label={`Edit group ${group}`}
            onClick={() =>
              setDraft({
                original: group,
                name: group,
                members: members.map((script) => script.name),
              })
            }
          >
            <Pencil className="h-4 w-4" aria-hidden />
          </IconButton>
          <IconButton
            label={`Remove group ${group}`}
            onClick={() => commit(group, new Set())}
          >
            <Trash2 className="h-4 w-4 text-danger" aria-hidden />
          </IconButton>
        </div>
      ))}

      {draft ? (
        <Dialog
          title={draft.original ? 'Edit script group' : 'New script group'}
          onClose={() => setDraft(null)}
          footer={
            <>
              <Button onClick={() => setDraft(null)}>Cancel</Button>
              <Button
                variant="primary"
                disabled={
                  !name ||
                  name.length > MAX_GROUP_NAME_LENGTH ||
                  duplicate ||
                  selected.size < 2
                }
                onClick={() => commit(draft.original, selected)}
              >
                Save group
              </Button>
            </>
          }
        >
          <label className="block text-sm font-medium text-fg-1">
            Group name
            <Input
              className="mt-1 w-full"
              placeholder="Development servers"
              value={draft.name}
              maxLength={MAX_GROUP_NAME_LENGTH}
              invalid={duplicate}
              aria-invalid={duplicate}
              onChange={(event) =>
                setDraft({ ...draft, name: event.target.value })
              }
            />
          </label>
          {duplicate ? (
            <p role="alert" className="mt-1 text-sm text-danger">
              This group name is already in use.
            </p>
          ) : null}
          <fieldset className="mt-4 flex min-w-0 flex-col gap-1">
            <legend className="mb-2 text-sm text-fg-2">
              Select at least two custom actions.
            </legend>
            {eligible.map((script) => (
              <Checkbox
                key={script.name}
                className="rounded-2 p-2 hover:bg-bg-3 focus-within:ring-2 focus-within:ring-accent"
                checked={selected.has(script)}
                label={
                  <span className="min-w-0 break-words">{title(script)}</span>
                }
                onChange={(checked) =>
                  setDraft({
                    ...draft,
                    members: checked
                      ? [...draft.members, script.name]
                      : draft.members.filter(
                          (member) => member !== script.name,
                        ),
                  })
                }
              />
            ))}
          </fieldset>
        </Dialog>
      ) : null}
    </section>
  );
}
