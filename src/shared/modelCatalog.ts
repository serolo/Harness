import type { HarnessId } from './harness';

/** Process-neutral curated model metadata used by selection and local coaching. */
export interface CuratedModelOption {
  id: string;
  label: string;
  model?: string;
  harness?: HarnessId;
  favorite?: boolean;
  isNew?: boolean;
  /** Explicit provider context capacity; omitted when the provider does not publish one. */
  contextWindowTokens?: number;
}

export interface CuratedModelGroup {
  id: string;
  label: string;
  harness?: HarnessId;
  options: CuratedModelOption[];
}

/**
 * Closed catalogue shared across processes. Runtime/provider detection remains a
 * main- or renderer-owned concern; presence here never proves that a model is runnable.
 */
export const CURATED_MODEL_GROUPS: CuratedModelGroup[] = [
  {
    id: 'claude_code',
    label: 'Claude Code',
    harness: 'claude_code',
    options: [
      {
        id: 'claude-opus-5-5',
        label: 'Opus 5.5',
        model: 'opus',
        harness: 'claude_code',
        contextWindowTokens: 1_000_000,
      },
      {
        id: 'claude-fable-5-2',
        label: 'Fable 5.2',
        model: 'fable',
        harness: 'claude_code',
        favorite: true,
        contextWindowTokens: 1_000_000,
      },
      {
        id: 'claude-sonnet-5-5',
        label: 'Sonnet 5.5',
        model: 'sonnet',
        harness: 'claude_code',
        contextWindowTokens: 1_000_000,
      },
      {
        id: 'claude-haiku-5-5',
        label: 'Haiku 5.5',
        model: 'haiku',
        harness: 'claude_code',
        contextWindowTokens: 1_000_000,
      },
    ],
  },
  {
    id: 'codex',
    label: 'Codex',
    harness: 'codex',
    options: [
      {
        id: 'codex-gpt-6-1-sol',
        label: 'GPT-6.1 Sol',
        model: 'gpt-6.1-sol',
        harness: 'codex',
        contextWindowTokens: 500_000,
      },
      {
        id: 'codex-gpt-6-astra',
        label: 'GPT-6 Astra',
        model: 'gpt-6-astra',
        harness: 'codex',
        contextWindowTokens: 272_000,
      },
      {
        id: 'codex-gpt-6-sol',
        label: 'GPT-6 Sol',
        model: 'gpt-6-sol',
        harness: 'codex',
        contextWindowTokens: 272_000,
      },
      {
        id: 'codex-gpt-6-luna',
        label: 'GPT-6 Luna',
        model: 'gpt-6-luna',
        harness: 'codex',
        contextWindowTokens: 272_000,
      },
      {
        id: 'codex-gpt-5-6-sol',
        label: 'GPT-5.6 Sol',
        model: 'gpt-5.6-sol',
        harness: 'codex',
        contextWindowTokens: 272_000,
      },
      {
        id: 'codex-gpt-5-6-terra',
        label: 'GPT-5.6 Terra',
        model: 'gpt-5.6-terra',
        harness: 'codex',
        contextWindowTokens: 272_000,
      },
      {
        id: 'codex-gpt-5-6-luna',
        label: 'GPT-5.6 Luna',
        model: 'gpt-5.6-luna',
        harness: 'codex',
        contextWindowTokens: 272_000,
      },
    ],
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    options: [
      { id: 'opencode-big-pickle', label: 'opencode/big-pickle' },
      {
        id: 'opencode-deepseek-v4-flash',
        label: 'opencode/deepseek-v4-flash-fr...',
      },
      { id: 'opencode-mimo-v2-5-free', label: 'opencode/mimo-v2.5-free' },
      {
        id: 'opencode-nemotron-3-ultra-free',
        label: 'opencode/nemotron-3-ultra-free',
      },
      {
        id: 'opencode-north-mini-code-free',
        label: 'opencode/north-mini-code-free',
      },
    ],
  },
];

export function findCuratedModel(
  value: string,
  harness?: HarnessId,
): CuratedModelOption | undefined {
  return CURATED_MODEL_GROUPS.flatMap((group) => group.options).find(
    (option) =>
      (harness === undefined || option.harness === harness) &&
      (option.id === value || option.model === value),
  );
}

export function contextWindowTokensForCuratedModel(
  value: string | undefined,
): number | undefined {
  return value === undefined
    ? undefined
    : findCuratedModel(value)?.contextWindowTokens;
}

export function runtimeCuratedModel(option: CuratedModelOption): string {
  if (option.harness === 'claude_code' && option.id.startsWith('claude-')) {
    return option.id.endsWith('-1m')
      ? `${option.id.slice(0, -3)}[1m]`
      : option.id;
  }
  return option.model ?? option.id;
}
