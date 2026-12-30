import type { HarnessId } from '@shared/harness';

export interface ChatModelSelection {
  harness: HarnessId;
  model?: string;
}

export function readChatModelSelection(
  key: string,
): ChatModelSelection | undefined {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? 'null');
    if (
      value &&
      (value.harness === 'claude_code' ||
        value.harness === 'codex' ||
        value.harness === 'cursor') &&
      (value.model === undefined || typeof value.model === 'string')
    ) {
      return { harness: value.harness, model: value.model };
    }
  } catch {
    // An unavailable or invalid preference can fall back to the configured model.
  }
  return undefined;
}

export function writeChatModelSelection(
  key: string,
  selection: ChatModelSelection,
): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(selection));
  } catch {
    // The composer can still retain the choice while it is mounted.
  }
}
