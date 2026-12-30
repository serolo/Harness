import { getRendererTransport } from '@renderer/ipc/transport';
import {
  PROVIDER_MODEL_GROUPS,
  visibleProviderModelGroups,
} from '../chat/modelCatalog';

export interface ModelPreferences {
  defaultModel: string;
  defaultEffort: string;
  reviewModel: string;
  reviewEffort: string;
  planMode: boolean;
  fastMode: boolean;
}

const STORAGE_KEY = 'harness:model-preferences';
const DISPOSABLE_STORAGE_KEY = 'harness:tauri-dev:model-preferences';

export const MODEL_PREFERENCE_EFFORTS = [
  'low',
  'medium',
  'high',
  'max',
] as const;
const disposableModelGroups = PROVIDER_MODEL_GROUPS.filter(
  (group) => group.id !== 'opencode',
);

export function modelPreferenceGroups() {
  return getRendererTransport().disposableSettings
    ? disposableModelGroups
    : visibleProviderModelGroups();
}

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
    if (getRendererTransport().disposableSettings) {
      const stored = window.sessionStorage.getItem(DISPOSABLE_STORAGE_KEY);
      return decodeDisposablePreferences(
        stored === null ? null : JSON.parse(stored),
      );
    }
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

function decodeDisposablePreferences(value: unknown): ModelPreferences {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return DEFAULT_MODEL_PREFERENCES;
  }
  const record = value as Partial<Record<keyof ModelPreferences, unknown>>;
  const options = disposableModelGroups.flatMap((group) => group.options);
  const model = (value: unknown, fallback: string): string =>
    typeof value === 'string' &&
    options.some((option) => option.id === value || option.model === value)
      ? value
      : fallback;
  const effort = (value: unknown, fallback: string): string =>
    MODEL_PREFERENCE_EFFORTS.some((choice) => choice === value)
      ? (value as string)
      : fallback;
  const defaults = DEFAULT_MODEL_PREFERENCES;
  return {
    defaultModel: model(record.defaultModel, defaults.defaultModel),
    defaultEffort: effort(record.defaultEffort, defaults.defaultEffort),
    reviewModel: model(record.reviewModel, defaults.reviewModel),
    reviewEffort: effort(record.reviewEffort, defaults.reviewEffort),
    planMode: record.planMode === true,
    fastMode: record.fastMode === true,
  };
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
  if (getRendererTransport().disposableSettings) {
    window.sessionStorage.setItem(
      DISPOSABLE_STORAGE_KEY,
      JSON.stringify(decodeDisposablePreferences(preferences)),
    );
    return;
  }
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
}
