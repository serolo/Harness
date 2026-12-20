import type { HarnessId } from '@shared/harness';
import type { SlashCommand } from '@shared/slash';
import { Tooltip } from '@renderer/components/ui';
import { Markdown } from './markdown';
import { commandInvocation, SlashCommandDetails } from './SlashCommandDetails';

interface InvokedSkill {
  command: SlashCommand;
  invocation: string;
}

function invokedSkill(
  text: string,
  commands: readonly SlashCommand[],
  harness?: HarnessId,
): InvokedSkill | null {
  const token = /^(\s*)([/$])([A-Za-z0-9][A-Za-z0-9_:-]*)(?=\s|$)/.exec(text);
  if (token === null) return null;

  const invocation = `${token[2]}${token[3]}`;
  const compatible = commands.filter(
    (command) =>
      commandInvocation(command) === invocation &&
      (harness === undefined ||
        command.provider === undefined ||
        command.provider === harness),
  );

  // Historical messages persist display text, not the selected catalogue identity.
  // Refuse to guess when a prompt/command or multiple skills share the same invocation.
  if (compatible.length !== 1 || compatible[0]?.source !== 'native_skill') {
    return null;
  }

  return {
    command: compatible[0],
    invocation,
  };
}

export function UserMessage({
  text,
  literal = false,
  slashCommands = [],
  harness,
}: {
  text: string;
  literal?: boolean;
  slashCommands?: readonly SlashCommand[];
  harness?: HarnessId;
}): React.JSX.Element {
  const skill = literal ? null : invokedSkill(text, slashCommands, harness);

  return (
    <div className="flex min-w-0 justify-end" data-testid="chat-user-message">
      <div
        className="min-w-0 w-fit max-w-[82%] rounded-3 bg-bg-3 px-4 py-3 text-fg-1 [overflow-wrap:anywhere] [&>p:first-child]:mt-0 [&>p:last-child]:mb-0"
        data-testid="chat-user-message-bubble"
      >
        {literal ? (
          <p className="whitespace-pre-wrap">{text}</p>
        ) : (
          <Markdown
            text={text}
            leadingInlineSubstitution={
              skill === null
                ? undefined
                : {
                    text: skill.invocation,
                    replacement: (
                      <Tooltip
                        content={
                          <SlashCommandDetails command={skill.command} />
                        }
                        side="bottom"
                        asChild
                      >
                        <button
                          type="button"
                          className="rounded-1 bg-accent/10 px-0.5 font-mono text-link underline decoration-link/40 underline-offset-2 transition-colors hover:bg-accent/15 hover:text-link-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                          data-testid="chat-skill-invocation"
                          aria-label={`View skill details for ${skill.invocation}`}
                        >
                          {skill.invocation}
                        </button>
                      </Tooltip>
                    ),
                  }
            }
          />
        )}
      </div>
    </div>
  );
}
