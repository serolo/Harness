import { expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import type { Events } from '@shared/ipc';
import { chatHub } from './chatHub';

it('sequences simultaneous external turns independently and publishes exactly one terminal frame per chat', () => {
  const frames: Events['control:chatFrame'][] = [];
  const hub = chatHub((frame) => frames.push(frame));
  const a = hub('workspace', 'first', 'one');
  const b = hub('workspace', 'second', 'two');
  const start = {
    kind: 'started',
    sessionId: 'session',
    mode: 'default',
  } as const;
  const delta = {
    kind: 'event',
    event: { kind: 'text', delta: 'answer' },
  } as const;
  a.push({ ...start, turnId: 'a' });
  b.push({ ...start, turnId: 'b' });
  a.push({ ...start, turnId: 'duplicate' });
  a.push(delta);
  b.error(new AppError('conflict', 'sensitive internal details'));
  b.push(delta);
  b.end();
  a.end();
  a.error(new AppError('conflict', 'late'));
  const first = { workspaceId: 'workspace', contextId: 'first', turnId: 'a' };
  const second = { workspaceId: 'workspace', contextId: 'second', turnId: 'b' };
  expect(frames).toEqual([
    { ...first, ...start, prompt: 'one', sequence: 1 },
    { ...second, ...start, prompt: 'two', sequence: 1 },
    { ...first, ...delta, sequence: 2 },
    { ...second, sequence: 2, kind: 'ended', failed: true },
    { ...first, sequence: 3, kind: 'ended', failed: false },
  ]);
});
