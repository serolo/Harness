import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TurnActions } from './TurnActions';

const RESPONSE_ID = 'response-under-test';

function renderActions(
  overrides: Partial<React.ComponentProps<typeof TurnActions>> = {},
): void {
  render(
    <>
      <div id={RESPONSE_ID}>Rendered assistant response</div>
      <TurnActions
        responseMarkdown="**Rendered** assistant response"
        responseElementId={RESPONSE_ID}
        canFork={false}
        {...overrides}
      />
    </>,
  );
}

function setPlatform(value: string): void {
  Object.defineProperty(navigator, 'platform', {
    configurable: true,
    value,
  });
}

beforeEach(() => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async () => undefined) },
  });
  (window as unknown as { api: unknown }).api = {
    invoke: vi.fn(async () => undefined),
    on: vi.fn(() => () => undefined),
    stream: vi.fn(async () => undefined),
    cancelStream: vi.fn(),
    getPathForFile: vi.fn(),
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

describe('TurnActions direct read-aloud behavior', () => {
  it('starts macOS speech directly and turns the same control into Stop', async () => {
    setPlatform('MacIntel');
    renderActions();
    const play = screen.getByRole('button', { name: 'Read aloud' });

    fireEvent.click(play);

    await waitFor(() =>
      expect(window.api.invoke).toHaveBeenCalledWith('speech:control', {
        action: 'start',
      }),
    );
    expect(window.getSelection()?.toString()).toBe(
      'Rendered assistant response',
    );
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Stop read aloud' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Reading response');
  });

  it('stops macOS speech and returns the control to Play', async () => {
    setPlatform('MacIntel');
    renderActions();
    fireEvent.click(screen.getByRole('button', { name: 'Read aloud' }));
    await screen.findByRole('button', { name: 'Stop read aloud' });

    fireEvent.click(screen.getByRole('button', { name: 'Stop read aloud' }));

    await waitFor(() =>
      expect(window.api.invoke).toHaveBeenLastCalledWith('speech:control', {
        action: 'stop',
      }),
    );
    expect(
      screen.getByRole('button', { name: 'Read aloud' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Speech stopped');
  });

  it('selects the response with a separate accessible action', () => {
    renderActions();

    fireEvent.click(
      screen.getByRole('button', { name: 'Select response text' }),
    );

    expect(window.getSelection()?.toString()).toBe(
      'Rendered assistant response',
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'Response text selected',
    );
  });

  it('keeps Play truthful when native speech fails to start', async () => {
    setPlatform('MacIntel');
    vi.mocked(window.api.invoke).mockRejectedValueOnce(
      new Error('unavailable'),
    );
    renderActions();

    fireEvent.click(screen.getByRole('button', { name: 'Read aloud' }));

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Native speech unavailable',
      ),
    );
    expect(
      screen.getByRole('button', { name: 'Read aloud' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Stop read aloud' }),
    ).not.toBeInTheDocument();
  });

  it('coalesces rapid read-aloud activation while start is pending', async () => {
    setPlatform('MacIntel');
    let resolveStart!: () => void;
    vi.mocked(window.api.invoke).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        }),
    );
    renderActions();
    const play = screen.getByRole('button', { name: 'Read aloud' });

    fireEvent.click(play);
    fireEvent.click(play);

    expect(window.api.invoke).toHaveBeenCalledTimes(1);
    expect(play).toBeDisabled();
    expect(play).toHaveAttribute('aria-busy', 'true');

    resolveStart();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Stop read aloud' }),
      ).not.toBeDisabled(),
    );
  });

  it('keeps direct controls keyboard-focus visible', () => {
    renderActions();

    expect(screen.getByRole('button', { name: 'Read aloud' })).toHaveClass(
      'focus-visible:ring-2',
    );
    expect(
      screen.getByRole('button', { name: 'Select response text' }),
    ).toHaveClass('focus-visible:ring-2');
  });
});

describe('TurnActions copy and fork pending behavior', () => {
  it('coalesces rapid fork activation while the durable fork is pending', async () => {
    let resolveFork!: () => void;
    const onFork = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveFork = resolve;
        }),
    );
    renderActions({ canFork: true, onFork });
    const fork = screen.getByRole('button', { name: 'Fork from here' });

    fireEvent.click(fork);
    fireEvent.click(fork);

    expect(onFork).toHaveBeenCalledTimes(1);
    expect(fork).toBeDisabled();
    expect(fork).toHaveAttribute('aria-busy', 'true');

    resolveFork();
    await waitFor(() => expect(fork).not.toBeDisabled());
    expect(fork).toHaveAttribute('aria-busy', 'false');
  });

  it('clears copy feedback so a repeated copy is announced again', async () => {
    vi.useFakeTimers();
    renderActions();
    const copy = screen.getByRole('button', { name: 'Copy response' });
    const liveRegion = screen.getByRole('status');

    fireEvent.click(copy);
    await act(async () => Promise.resolve());
    expect(liveRegion).toHaveTextContent('Copied');

    act(() => vi.advanceTimersByTime(3_000));
    expect(liveRegion).toBeEmptyDOMElement();

    fireEvent.click(copy);
    await act(async () => Promise.resolve());
    expect(liveRegion).toHaveTextContent('Copied');
  });
});
