import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '@renderer/app/providers';
import { OpenInAppMenu } from './OpenInAppMenu';

interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
}

function installApi(): ApiStub {
  const invoke = vi.fn((channel: string) => {
    if (channel === 'workspace:listOpenApps') {
      return Promise.resolve([
        { id: 'finder', label: 'Finder', kind: 'finder' },
        {
          id: 'vscode',
          label: 'Visual Studio Code',
          kind: 'editor',
          icon: 'data:image/png;base64,aWNvbg==',
        },
      ]);
    }
    return Promise.resolve(undefined);
  });
  const api = {
    invoke,
    on: vi.fn(() => () => {}),
    stream: vi.fn(() => Promise.resolve()),
  };
  (window as unknown as { api: ApiStub }).api = api;
  return api;
}

function renderMenu(workspaceId: string | null): void {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <OpenInAppMenu workspaceId={workspaceId} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

describe('OpenInAppMenu', () => {
  it('lists detected applications and opens the workspace in the selected app', async () => {
    const api = installApi();
    renderMenu('ws-1');

    fireEvent.click(screen.getByTestId('open-app-menu'));
    const vscode = await screen.findByTestId('open-app-vscode');
    expect(
      screen.getByTestId('open-app-icon-Visual Studio Code'),
    ).toHaveAttribute('src', 'data:image/png;base64,aWNvbg==');
    fireEvent.click(vscode);

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('workspace:openInApp', {
        workspaceId: 'ws-1',
        appId: 'vscode',
      }),
    );
    expect(screen.queryByTestId('open-app-list')).not.toBeInTheDocument();
  });

  it('identifies Open in with the same tooltip on hover and keyboard focus', async () => {
    installApi();
    renderMenu('ws-1');

    const trigger = screen.getByTestId('open-app-menu');
    act(() => trigger.focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Open in');
    expect(document.activeElement).toBe(trigger);

    act(() => trigger.blur());
    await waitFor(() =>
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument(),
    );
    fireEvent.pointerMove(trigger.parentElement as HTMLElement, {
      pointerType: 'mouse',
    });
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Open in');
  });

  it('stays disabled when no workspace is selected while retaining its tooltip', async () => {
    installApi();
    renderMenu(null);

    const trigger = screen.getByTestId('open-app-menu');
    expect(trigger).toBeDisabled();
    fireEvent.pointerMove(trigger.parentElement as HTMLElement, {
      pointerType: 'mouse',
    });
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Open in');
  });
});
