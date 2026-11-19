import { beforeEach, describe, expect, it } from 'vitest';
import { useComposerStore } from './composer';

beforeEach(() => {
  useComposerStore.setState({
    pendingPromptByWorkspace: {},
    pendingPromptByContext: {},
    pendingModelTrialByWorkspace: {},
    activeContextByWorkspace: {},
  });
});

describe('composer coach model trial handoff', () => {
  it('captures an exact workspace and context and consumes the trial only once', () => {
    const state = useComposerStore.getState();
    state.setPendingModelTrial('workspace-a', {
      harness: 'codex',
      model: 'gpt-6.1-sol',
      contextId: 'context-a',
    });

    expect(
      useComposerStore.getState().pendingModelTrialByWorkspace['workspace-b'],
    ).toBeUndefined();
    expect(
      useComposerStore.getState().pendingModelTrialByWorkspace['workspace-a'],
    ).toEqual({
      harness: 'codex',
      model: 'gpt-6.1-sol',
      contextId: 'context-a',
    });
    expect(
      useComposerStore.getState().takePendingModelTrial('workspace-a'),
    ).toEqual({
      harness: 'codex',
      model: 'gpt-6.1-sol',
      contextId: 'context-a',
    });
    expect(
      useComposerStore.getState().takePendingModelTrial('workspace-a'),
    ).toBeUndefined();
  });

  it('tracks and clears the active context used when a metrics action is captured', () => {
    useComposerStore.getState().setActiveContext('workspace-a', 'context-a');
    expect(useComposerStore.getState().activeContextByWorkspace).toEqual({
      'workspace-a': 'context-a',
    });

    useComposerStore.getState().setActiveContext('workspace-a', undefined);
    expect(useComposerStore.getState().activeContextByWorkspace).toEqual({});
  });
});
