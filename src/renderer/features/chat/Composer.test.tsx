import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as rendererTransport from '@renderer/ipc/transport';
import { useComposerStore } from '@renderer/stores/composer';
import { useHarnessStore } from '@renderer/stores/harness';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import {
  DEFAULT_MODEL_PREFERENCES,
  writeModelPreferences,
} from '../settings/modelPreferences';
import { Composer } from './Composer';

const ipcMocks = vi.hoisted(() => ({
  getPathForFile: vi.fn(),
  invoke: vi.fn(),
}));

vi.mock('@renderer/ipc', () => ipcMocks);

function renderComposer(): void {
  render(<Composer isBusy={false} onSend={vi.fn()} onInterrupt={vi.fn()} />);
}

function dropFile(file: File): void {
  fireEvent.drop(screen.getByTestId('composer'), {
    dataTransfer: {
      files: [file],
      types: ['Files'],
    },
  });
}

beforeEach(() => {
  ipcMocks.getPathForFile.mockReset();
  ipcMocks.invoke.mockReset();
  ipcMocks.invoke.mockResolvedValue([]);
  window.localStorage.clear();
  useHarnessStore.setState({ infoById: {}, loaded: true, loading: false });
  useComposerStore.setState({
    pendingPromptByWorkspace: {},
    pendingPromptByContext: {},
    pendingModelTrialByWorkspace: {},
    activeContextByWorkspace: {},
  });
  useWorkspacesStore.setState({
    projects: [],
    workspaces: [],
    selectedWorkspaceId: null,
    selectedProjectId: null,
    recentWorkspaceIds: [],
  });
});

describe('Composer file drops', () => {
  it('resolves dropped files through the runtime-neutral renderer transport', () => {
    const file = new File(['notes'], 'notes.md', { type: 'text/markdown' });
    ipcMocks.getPathForFile.mockReturnValue('/private/tmp/notes.md');
    renderComposer();

    dropFile(file);

    expect(ipcMocks.getPathForFile).toHaveBeenCalledOnce();
    expect(ipcMocks.getPathForFile).toHaveBeenCalledWith(file);
    expect(screen.getByTestId('attachment-bar')).toHaveTextContent('notes.md');
  });

  it('does not attach a file when the active transport cannot resolve it', () => {
    const file = new File(['secret'], 'unresolved.txt', {
      type: 'text/plain',
    });
    ipcMocks.getPathForFile.mockImplementation(() => {
      throw new Error('file path transport is unavailable');
    });
    renderComposer();

    expect(() => dropFile(file)).not.toThrow();

    expect(ipcMocks.getPathForFile).toHaveBeenCalledWith(file);
    expect(screen.queryByTestId('attachment-bar')).not.toBeInTheDocument();
  });
});

it('seeds a fresh disposable composer from the saved model and effort without sending a turn', () => {
  const electron = rendererTransport.getRendererTransport();
  const runtime = vi
    .spyOn(rendererTransport, 'getRendererTransport')
    .mockReturnValue({
      ...electron,
      disposableSettings: true,
    });
  const onSend = vi.fn();
  window.localStorage.setItem(
    'harness:model-preferences',
    JSON.stringify({
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: 'claude-fable-5-2',
      defaultEffort: 'high',
    }),
  );
  try {
    writeModelPreferences({
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: 'codex-gpt-5-6-sol',
      defaultEffort: 'low',
    });
    render(<Composer isBusy={false} onSend={onSend} onInterrupt={vi.fn()} />);
    expect(screen.getByTestId('composer-model')).toHaveTextContent(
      'GPT-5.6 Sol',
    );
    expect(screen.getByTestId('composer-effort')).toHaveTextContent(/low/i);
    expect(onSend).not.toHaveBeenCalled();
  } finally {
    window.sessionStorage.clear();
    runtime.mockRestore();
  }
});
