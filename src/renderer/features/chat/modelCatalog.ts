import {
  contextWindowTokensForCuratedModel,
  CURATED_MODEL_GROUPS,
  runtimeCuratedModel,
} from '@shared/modelCatalog';
import type {
  CuratedModelGroup,
  CuratedModelOption,
} from '@shared/modelCatalog';

export type ProviderModelOption = CuratedModelOption;
export type ProviderModelGroup = CuratedModelGroup;
export const PROVIDER_MODEL_GROUPS = CURATED_MODEL_GROUPS;

const OPENCODE_SETUP_KEY = 'harness:opencode-configured';

export function isOpenCodeConfigured(): boolean {
  return window.localStorage.getItem(OPENCODE_SETUP_KEY) === 'true';
}

export function visibleProviderModelGroups(): ProviderModelGroup[] {
  return PROVIDER_MODEL_GROUPS.filter(
    (group) => group.id !== 'opencode' || isOpenCodeConfigured(),
  );
}

export function resolveProviderModelId(value: string): string {
  return (
    PROVIDER_MODEL_GROUPS.flatMap((group) => group.options).find(
      (option) => option.id === value || option.model === value,
    )?.id ?? value
  );
}

/** Resolve a curated model id/provider alias to its published context capacity. */
export function contextWindowTokensForModel(
  value: string | undefined,
): number | undefined {
  return contextWindowTokensForCuratedModel(value);
}

/**
 * Convert a catalogue selection to the identifier accepted by the harness CLI.
 * Claude's family aliases (for example `opus`) float to the newest release, so a
 * versioned catalogue choice must keep its exact identifier. Legacy extended-context
 * choices still use a `-1m` suffix, which Claude Code expects as `[1m]`.
 */
export function runtimeProviderModel(option: ProviderModelOption): string {
  return runtimeCuratedModel(option);
}
