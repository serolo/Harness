import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_MODEL_PREFERENCES,
  readModelPreferences,
} from './modelPreferences';

afterEach(() => window.localStorage.clear());

describe('model preferences migration', () => {
  it('maps retired extended-context choices to the current family models', () => {
    window.localStorage.setItem(
      'harness:model-preferences',
      JSON.stringify({
        ...DEFAULT_MODEL_PREFERENCES,
        defaultModel: 'claude-opus-4-8-1m',
        reviewModel: 'claude-sonnet-5-1m',
      }),
    );

    expect(readModelPreferences()).toMatchObject({
      defaultModel: 'claude-opus-5-5',
      reviewModel: 'claude-sonnet-5-5',
    });
  });

  it('removes provider qualification and upgrades retired choices', () => {
    window.localStorage.setItem(
      'harness:model-preferences',
      JSON.stringify({
        ...DEFAULT_MODEL_PREFERENCES,
        defaultModel: 'anthropic/claude-opus-4-8-1m',
        reviewModel: 'anthropic/claude-haiku-4-5',
      }),
    );

    expect(readModelPreferences()).toMatchObject({
      defaultModel: 'claude-opus-5-5',
      reviewModel: 'claude-haiku-5-5',
    });
  });

  it('maps the runtime extended-context spelling to the current model', () => {
    window.localStorage.setItem(
      'harness:model-preferences',
      JSON.stringify({
        ...DEFAULT_MODEL_PREFERENCES,
        defaultModel: 'claude-opus-4-8[1m]',
      }),
    );

    expect(readModelPreferences()).toMatchObject({
      defaultModel: 'claude-opus-5-5',
    });
  });
});
