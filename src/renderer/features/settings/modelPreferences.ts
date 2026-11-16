export interface ModelPreferences {
  defaultModel: string;
  defaultEffort: string;
  reviewModel: string;
  reviewEffort: string;
  planMode: boolean;
  fastMode: boolean;
}

const STORAGE_KEY = 'harness:model-preferences';

export const DEFAULT_MODEL_PREFERENCES: ModelPreferences = {
  defaultModel: 'opus',
  defaultEffort: 'high',
  reviewModel: 'opus',
  reviewEffort: 'high',
  planMode: false,
  fastMode: false,
};

export function readModelPreferences(): ModelPreferences {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === null) return DEFAULT_MODEL_PREFERENCES;
    const preferences = {
      ...DEFAULT_MODEL_PREFERENCES,
      ...JSON.parse(stored),
    } as ModelPreferences;
    return {
      ...preferences,
      defaultModel: migrateClaudeModel(preferences.defaultModel),
      reviewModel: migrateClaudeModel(preferences.reviewModel),
    };
  } catch {
    return DEFAULT_MODEL_PREFERENCES;
  }
}

function migrateClaudeModel(model: string): string {
  // Older builds stored provider-qualified and retired version IDs. Normalize their
  // spelling, then move removed curated choices to the current model in that family.
  const normalized = model
    .replace(/^anthropic\/(?=claude-)/i, '')
    .replace(/^(claude-[A-Za-z0-9-]+)-1m$/i, '$1')
    .replace(/^(claude-[A-Za-z0-9-]+)\[1m\]$/i, '$1');
  const currentByRetired: Readonly<Record<string, string>> = {
    'claude-opus-4-6': 'claude-opus-5-5',
    'claude-opus-4-7': 'claude-opus-5-5',
    'claude-opus-4-8': 'claude-opus-5-5',
    'claude-opus-5': 'claude-opus-5-5',
    'claude-fable-5': 'claude-fable-5-2',
    'claude-sonnet-4-6': 'claude-sonnet-5-5',
    'claude-sonnet-5': 'claude-sonnet-5-5',
    'claude-haiku-4-5': 'claude-haiku-5-5',
  };
  return currentByRetired[normalized] ?? normalized;
}

export function writeModelPreferences(preferences: ModelPreferences): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
}
