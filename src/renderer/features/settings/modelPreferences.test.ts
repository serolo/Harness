import { afterEach, describe, expect, it, vi } from 'vitest';

import * as rendererTransport from '@renderer/ipc/transport';
import {
  DEFAULT_MODEL_PREFERENCES,
  readModelPreferences,
  writeModelPreferences,
} from './modelPreferences';

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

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

describe('model preferences in the disposable renderer', () => {
  function disposableTransport() {
    const electron = rendererTransport.getRendererTransport();
    return vi.spyOn(rendererTransport, 'getRendererTransport').mockReturnValue({
      ...electron,
      disposableSettings: true,
    });
  }

  it('round-trips new composer defaults without reading or modifying the Electron key', () => {
    const existingValue = JSON.stringify({
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: 'claude-haiku-5-5',
      fastMode: true,
    });
    window.localStorage.setItem('harness:model-preferences', existingValue);
    const transport = disposableTransport();
    expect(readModelPreferences()).toEqual(DEFAULT_MODEL_PREFERENCES);
    const next = {
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: 'codex-gpt-5-6-sol',
      defaultEffort: 'low',
      reviewModel: 'claude-sonnet-5-5',
      fastMode: true,
    };
    writeModelPreferences(next);
    expect(readModelPreferences()).toEqual(next);
    expect(window.localStorage.getItem('harness:model-preferences')).toBe(
      existingValue,
    );
    expect(
      window.sessionStorage.getItem('harness:tauri-dev:model-preferences'),
    ).toContain('codex-gpt-5-6-sol');
    transport.mockRestore();
    expect(readModelPreferences()).toMatchObject({
      defaultModel: 'claude-haiku-5-5',
      fastMode: true,
    });
  });

  it('does not expose corrupted storage as runnable model defaults', () => {
    disposableTransport();
    window.sessionStorage.setItem(
      'harness:tauri-dev:model-preferences',
      JSON.stringify({
        defaultModel: 'arbitrary-provider-model',
        defaultEffort: 'unbounded',
        fastMode: 'false',
      }),
    );
    expect(readModelPreferences()).toEqual(DEFAULT_MODEL_PREFERENCES);
  });
});
