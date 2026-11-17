import type { SlashCommand } from '@shared/slash';

export function commandDescription(command: SlashCommand): string {
  if (command.description !== undefined && command.description.trim() !== '') {
    return command.description;
  }
  return command.template.split('\n').find((line) => line.trim() !== '') ?? '';
}

export function commandOrigin(command: SlashCommand): string {
  const provider =
    command.provider === 'codex'
      ? 'Codex'
      : command.provider === 'claude_code'
        ? 'Claude'
        : undefined;
  const source =
    command.source === 'native_skill'
      ? 'skill'
      : command.source === 'native_command'
        ? 'command'
        : command.source === 'configured_prompt'
          ? 'configured prompt'
          : command.source === 'builtin'
            ? 'Harness built-in'
            : undefined;
  const scope =
    command.source === 'native_skill' &&
    command.provider === 'claude_code' &&
    command.provenance === 'app'
      ? 'bundled'
      : command.provenance === 'workspace'
        ? 'workspace'
        : command.provenance === 'repository'
          ? 'repository'
          : command.provenance === 'user'
            ? 'user'
            : command.provenance === 'admin'
              ? 'admin'
              : undefined;
  return [provider, source, scope].filter(Boolean).join(' · ');
}

export function commandPrefix(command: SlashCommand): '/' | '$' {
  return command.invocation === 'dollar' ? '$' : '/';
}

export function commandInvocation(command: SlashCommand): string {
  return `${commandPrefix(command)}${command.name}`;
}

export function SlashCommandDetails({
  command,
}: {
  command: SlashCommand;
}): React.JSX.Element {
  const origin = commandOrigin(command);
  return (
    <div className="max-h-[min(70vh,560px)] w-[min(420px,calc(100vw-32px))] overflow-y-auto p-2 text-left">
      <div className="font-mono text-sm font-semibold text-fg-1">
        {commandInvocation(command)}
      </div>
      {origin !== '' ? (
        <div className="mt-1 text-2xs font-normal text-fg-3">{origin}</div>
      ) : null}
      <p className="mt-2 whitespace-pre-wrap text-xs font-normal leading-5 text-fg-2">
        {commandDescription(command)}
      </p>
      {command.argumentHint ? (
        <div className="mt-2 font-mono text-2xs font-normal text-fg-3">
          Usage: {commandInvocation(command)} {command.argumentHint}
        </div>
      ) : null}
    </div>
  );
}
