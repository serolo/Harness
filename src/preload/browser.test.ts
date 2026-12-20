// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type { BrowserAction } from '@shared/browser';

const { on, send } = vi.hoisted(() => ({ on: vi.fn(), send: vi.fn() }));
vi.mock('electron', () => ({ ipcRenderer: { on, send } }));
import './browser';

it('fills a password by inspection handle without reporting its value or recording a step', () => {
  document.body.innerHTML = `
    <input type="password" autocomplete="current-password" data-testid="login-key">
    <input autocomplete="one-time-code">
    <input autocomplete="cc-number">
    <input type="file">`;
  for (const field of Array.from(document.querySelectorAll('input'))) {
    Object.defineProperties(field, {
      getClientRects: { value: () => [{}] },
      checkVisibility: { value: () => true },
    });
  }
  const input = document.querySelector('input')!;
  const previous = crypto.randomUUID();
  const next = crypto.randomUUID();
  input.value = previous;
  const handler = on.mock.calls.find(([name]) => name === 'guest:action')![1];
  const act = (action: BrowserAction) => {
    handler(null, 'id', location.origin, action);
    return send.mock.calls.at(-1)?.[2];
  };
  const inspection = act({ action: 'inspect' });
  expect(inspection).toContain('@1 input password');
  expect(inspection).not.toContain('@2');
  expect(act({ action: 'fill', selector: '@1', value: next })).toContain(
    'Filled',
  );
  expect(input.value).toBe(next);
  act({ action: 'inspect' });
  expect(send.mock.calls.map(([name]) => name)).toEqual([
    'guest:result',
    'guest:result',
    'guest:result',
  ]);
  const output = JSON.stringify(send.mock.calls);
  expect(output).not.toContain(previous);
  expect(output).not.toContain(next);
  expect(output).not.toContain('login-key');
});
