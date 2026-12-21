import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { registerShutdown } from './shutdown';

it('defers teardown until all windows close and holds repeated quits until cleanup completes', async () => {
  const app = Object.assign(new EventEmitter(), { quit: vi.fn() });
  let finish!: () => void;
  const cleanup = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const error = vi.fn();
  registerShutdown(app, cleanup, error);
  const event = { preventDefault: vi.fn() };
  app.emit('before-quit', event);
  expect(cleanup).not.toHaveBeenCalled();
  expect(event.preventDefault).not.toHaveBeenCalled();

  app.emit('will-quit', event);
  app.emit('will-quit', event);
  expect(event.preventDefault).toHaveBeenCalledTimes(2);
  expect(cleanup).toHaveBeenCalledOnce();
  expect(app.quit).not.toHaveBeenCalled();
  finish();
  await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce());
  app.emit('will-quit', event);
  expect(event.preventDefault).toHaveBeenCalledTimes(2);
  expect(cleanup).toHaveBeenCalledOnce();
  expect(error).not.toHaveBeenCalled();
});

it('reports teardown failures and still allows the final quit', async () => {
  const app = Object.assign(new EventEmitter(), { quit: vi.fn() });
  const error = vi.fn();
  const failure = new Error('shutdown failed');
  registerShutdown(
    app,
    async () => {
      throw failure;
    },
    error,
  );
  app.emit('will-quit', { preventDefault: vi.fn() });
  await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce());
  expect(error).toHaveBeenCalledWith(failure);
});
