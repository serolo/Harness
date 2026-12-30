import { useEffect, useRef, useState } from 'react';
import { GripVertical, Plus, Trash2 } from 'lucide-react';

import type { NamedScript, ScriptsSettings } from '@shared/settings';
import { Button, Input, Select, Textarea } from '@renderer/components/ui';
import { ScriptGroupsEditor } from './ScriptGroupsEditor';

interface RepoScriptsEditorProps {
  scripts: ScriptsSettings;
  onSet: (keyPath: string, value: unknown) => void;
}

export function RepoScriptsEditor({
  scripts,
  onSet,
}: RepoScriptsEditorProps): React.JSX.Element {
  return (
    <div className="space-y-8" data-testid="repo-scripts-editor">
      <RunScripts
        scripts={scripts.run}
        mode={scripts.run_mode}
        onCommit={(value) => onSet('scripts.run', value)}
        onModeChange={(value) => onSet('scripts.run_mode', value)}
      />
      <div className="border-t border-border-1" />
      <LifecycleScript
        title="Setup script"
        description="Runs when a new workspace is created"
        value={scripts.setup ?? ''}
        testId="repo-setup-script"
        onCommit={(value) => onSet('scripts.setup', value)}
      />
      <div className="border-t border-border-1" />
      <LifecycleScript
        title="Archive script"
        description="Runs before a workspace is archived"
        value={scripts.archive ?? ''}
        testId="repo-archive-script"
        onCommit={(value) => onSet('scripts.archive', value)}
      />
    </div>
  );
}

export function RepoRunModeSelect({
  mode,
  onModeChange,
}: {
  mode: ScriptsSettings['run_mode'];
  onModeChange: (mode: ScriptsSettings['run_mode']) => void;
}): React.JSX.Element {
  return (
    <Select
      aria-label="Run script mode"
      data-testid="repo-run-mode"
      value={mode}
      options={[
        { value: 'single', label: 'One at a time' },
        { value: 'concurrent', label: 'Concurrent' },
      ]}
      onChange={(event) =>
        onModeChange(event.target.value as ScriptsSettings['run_mode'])
      }
    />
  );
}

function LifecycleScript({
  title,
  description,
  value,
  testId,
  onCommit,
}: {
  title: string;
  description: string;
  value: string;
  testId: string;
  onCommit: (value: string) => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  return (
    <section>
      <h2 className="text-base font-semibold text-fg-1">{title}</h2>
      <p className="mb-3 mt-1 text-sm text-fg-2">{description}</p>
      <Textarea
        mono
        rows={3}
        className="w-full"
        data-testid={testId}
        value={draft}
        placeholder="# Enter a shell command"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== value) onCommit(draft);
        }}
      />
    </section>
  );
}

function RunScripts({
  scripts,
  mode,
  onCommit,
  onModeChange,
}: {
  scripts: NamedScript[];
  mode: ScriptsSettings['run_mode'];
  onCommit: (scripts: NamedScript[]) => void;
  onModeChange: (mode: ScriptsSettings['run_mode']) => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState(scripts);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const draggedIndexRef = useRef<number | null>(null);

  useEffect(() => {
    setDraft(scripts);
    draggedIndexRef.current = null;
    setDraggedIndex(null);
    setDropIndex(null);
  }, [JSON.stringify(scripts)]);

  const patch = (
    index: number,
    key: 'name' | 'label' | 'command',
    value: string,
  ): void => {
    setDraft((current) =>
      current.map((script, itemIndex) =>
        itemIndex === index ? { ...script, [key]: value } : script,
      ),
    );
  };

  const finishDrag = (): void => {
    draggedIndexRef.current = null;
    setDraggedIndex(null);
    setDropIndex(null);
  };

  const reorder = (fromIndex: number, toIndex: number): void => {
    if (fromIndex === toIndex) {
      finishDrag();
      return;
    }
    const next = [...draft];
    const [moved] = next.splice(fromIndex, 1);
    if (!moved) {
      finishDrag();
      return;
    }
    next.splice(toIndex, 0, moved);
    setDraft(next);
    onCommit(next);
    finishDrag();
  };

  const moveWithKeyboard = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    const toIndex =
      event.key === 'ArrowUp'
        ? index - 1
        : event.key === 'ArrowDown'
          ? index + 1
          : index;
    if (toIndex === index || toIndex < 0 || toIndex >= draft.length) return;
    event.preventDefault();
    reorder(index, toIndex);
    window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLButtonElement>(
          `[data-testid="repo-run-drag-${toIndex}"]`,
        )
        ?.focus();
    });
  };

  return (
    <section data-testid="repo-run-scripts">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-fg-1">Custom actions</h2>
          <p className="mt-1 text-sm text-fg-2">
            Open a named terminal and run a package command or any custom script
          </p>
        </div>
        <div className="flex items-center gap-2">
          <RepoRunModeSelect mode={mode} onModeChange={onModeChange} />
          <Button
            data-testid="repo-run-add"
            onClick={() => {
              const next = [
                ...draft,
                { name: `action-${draft.length + 1}`, command: '' },
              ];
              setDraft(next);
              onCommit(next);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden />
            Add
          </Button>
        </div>
      </div>

      {draft.length === 0 ? (
        <p className="rounded-3 border border-dashed border-border-2 px-4 py-6 text-sm text-fg-3">
          No custom actions yet. Add one to get started.
        </p>
      ) : (
        <div className="space-y-3">
          {draft.map((script, index) => (
            <div
              key={index}
              className={`rounded-3 border bg-transparent p-3 transition-[border-color,box-shadow,opacity] ${dropIndex === index && draggedIndex !== index ? 'border-accent shadow-[0_0_0_2px_var(--focus-ring)]' : 'border-border-1'} ${draggedIndex === index ? 'opacity-55' : ''}`}
              data-testid={`repo-run-row-${index}`}
              onDragEnter={() => {
                if (draggedIndexRef.current !== null) setDropIndex(index);
              }}
              onDragOver={(event) => {
                if (draggedIndexRef.current === null) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setDropIndex(index);
              }}
              onDrop={(event) => {
                event.preventDefault();
                const fromIndex = draggedIndexRef.current;
                if (fromIndex === null) return;
                reorder(fromIndex, index);
              }}
            >
              <div className="flex gap-2">
                <button
                  type="button"
                  draggable
                  aria-label={`Move ${script.label || script.name}; drag or use arrow keys to reorder`}
                  title="Drag to reorder"
                  className="-ml-1 flex w-7 shrink-0 cursor-grab touch-none items-center justify-center self-stretch rounded-2 text-fg-3 hover:bg-bg-3 hover:text-fg-1 active:cursor-grabbing"
                  data-testid={`repo-run-drag-${index}`}
                  onDragStart={(event) => {
                    draggedIndexRef.current = index;
                    setDraggedIndex(index);
                    setDropIndex(index);
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', String(index));
                  }}
                  onDragEnd={finishDrag}
                  onKeyDown={(event) => moveWithKeyboard(event, index)}
                >
                  <GripVertical className="h-5 w-5" aria-hidden="true" />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex gap-2">
                    <Input
                      className="w-40"
                      data-testid={`repo-run-name-${index}`}
                      value={script.name}
                      placeholder="Action name"
                      onChange={(event) =>
                        patch(index, 'name', event.target.value)
                      }
                      onBlur={() => onCommit(draft)}
                    />
                    <Input
                      className="min-w-0 flex-1"
                      data-testid={`repo-run-label-${index}`}
                      value={script.label ?? ''}
                      placeholder="Display name (optional)"
                      onChange={(event) =>
                        patch(index, 'label', event.target.value)
                      }
                      onBlur={() => onCommit(draft)}
                    />
                    <Button
                      variant="ghost"
                      aria-label={`Remove ${script.label || script.name}`}
                      data-testid={`repo-run-remove-${index}`}
                      onClick={() => {
                        const next = draft.filter(
                          (_, itemIndex) => itemIndex !== index,
                        );
                        setDraft(next);
                        onCommit(next);
                      }}
                    >
                      <Trash2 className="h-4 w-4 text-danger" aria-hidden />
                    </Button>
                  </div>
                  <Textarea
                    mono
                    rows={3}
                    className="mt-2 w-full"
                    data-testid={`repo-run-command-${index}`}
                    value={script.command}
                    placeholder="# Enter shell commands, one per line"
                    onChange={(event) =>
                      patch(index, 'command', event.target.value)
                    }
                    onBlur={() => onCommit(draft)}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <ScriptGroupsEditor
        scripts={draft}
        onCommit={(next) => {
          setDraft(next);
          onCommit(next);
        }}
      />
    </section>
  );
}
