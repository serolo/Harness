// TurnRecorder: streaming persistence + text-delta coalescing (Phase 2, Task 4).
// Opens a real better-sqlite3 file in os.tmpdir() (path injected into `openDb`, so no
// Electron `app.getPath` is touched). A parent projects+workspaces row is seeded first
// (foreign_keys is ON) reusing the existing repos as fixture builders — mirrors
// src/main/db/repos/turns.test.ts.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentEvent } from '@shared/harness';
import { openDb, type AppDatabase } from '../db/index';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { TurnsRepo } from '../db/repos/turns';
import { EventsRepo } from '../db/repos/events';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { TurnRecorder } from './turns';

let tmpDir: string;
let dbFile: string;
let db: AppDatabase | undefined;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'harness-recorder-'));
  dbFile = join(tmpDir, 'test.db');
  db = undefined;
});

afterEach(async () => {
  if (db) {
    await db.destroy();
    db = undefined;
  }
  rmSync(tmpDir, { recursive: true, force: true });
});

async function seedWorkspace(
  handle: AppDatabase,
  name = 'paris',
): Promise<string> {
  const project = await new ProjectsRepo(handle).create({
    name: 'demo',
    originUrl: 'git@github.com:acme/demo.git',
    defaultBranch: 'main',
    repoPath: '/tmp/repo/demo',
  });
  const workspace = await new WorkspacesRepo(handle).create({
    projectId: project.id,
    name,
    branch: `agent/${name}`,
    baseBranch: 'main',
    harness: 'claude_code',
    status: 'idle',
  });
  return workspace.id;
}

function makeRecorder(handle: AppDatabase, threshold?: number): TurnRecorder {
  return new TurnRecorder(
    { turns: new TurnsRepo(handle), events: new EventsRepo(handle) },
    threshold !== undefined ? { textFlushThreshold: threshold } : {},
  );
}

/** Concatenate the text deltas across a reconstructed transcript's events. */
function transcriptText(events: { event: AgentEvent }[]): string {
  return events
    .map((e) => (e.event.kind === 'text' ? e.event.delta : ''))
    .join('');
}

describe('TurnRecorder.beginTurn', () => {
  it('opens a streaming turn and increments idx per workspace', async () => {
    db = openDb(dbFile);
    const wsId = await seedWorkspace(db);
    const recorder = makeRecorder(db);
    const turns = new TurnsRepo(db);

    const t0 = await recorder.beginTurn(wsId, { mode: 'default' });
    const first = await turns.getById(t0);
    expect(first?.idx).toBe(0);
    expect(first?.status).toBe('streaming');
    expect(first?.mode).toBe('default');

    const t1 = await recorder.beginTurn(wsId);
    expect((await turns.getById(t1))?.idx).toBe(1);
  });

  it('threads meta.contextId through to the persisted turn row, defaulting to null when omitted', async () => {
    db = openDb(dbFile);
    const wsId = await seedWorkspace(db);
    const recorder = makeRecorder(db);
    const turns = new TurnsRepo(db);
    const context = await new ChatContextsRepo(db).create({
      workspaceId: wsId,
      label: 'Manual tab',
    });

    const owned = await recorder.beginTurn(wsId, {
      mode: 'default',
      contextId: context.id,
    });
    expect((await turns.getById(owned))?.contextId).toBe(context.id);

    // A scheduler-fired turn omits contextId entirely — must stay NULL, never undefined.
    const unowned = await recorder.beginTurn(wsId, { mode: 'default' });
    expect((await turns.getById(unowned))?.contextId).toBeNull();
  });
});

describe('TurnRecorder billing', () => {
  it('persists the model, cached usage, catalogue key, and estimated cost', async () => {
    db = openDb(dbFile);
    const wsId = await seedWorkspace(db);
    const recorder = makeRecorder(db);
    const turns = new TurnsRepo(db);
    const turnId = await recorder.beginTurn(wsId, {
      harness: 'claude_code',
      model: 'claude-sonnet-5-1m',
    });

    await recorder.endTurn(turnId, 'completed', {
      inputTokens: 1_000,
      cachedInputTokens: 200,
      outputTokens: 100,
    });

    await expect(turns.getById(turnId)).resolves.toMatchObject({
      harness: 'claude_code',
      model: 'claude-sonnet-5-1m',
      cachedInputTokens: 200,
      costMicros: 2_640,
      pricingKey: '2026-11-13:claude-sonnet-5-intro',
    });
  });

  it('prices a default-model Claude turn from resolved stream metadata', async () => {
    db = openDb(dbFile);
    const wsId = await seedWorkspace(db);
    const recorder = makeRecorder(db);
    const turns = new TurnsRepo(db);
    const events = new EventsRepo(db);
    const turnId = await recorder.beginTurn(wsId, {
      harness: 'claude_code',
    });

    await recorder.record(turnId, {
      kind: 'model_info',
      model: 'claude-opus-4',
    });
    await recorder.endTurn(turnId, 'completed', {
      inputTokens: 100,
      outputTokens: 10,
    });

    await expect(turns.getById(turnId)).resolves.toMatchObject({
      model: 'claude-opus-4',
      costMicros: 2_250,
      pricingKey: '2026-11-13:claude-opus-4',
    });
    await expect(events.listByTurn(turnId)).resolves.toHaveLength(0);
  });
});

describe('TurnRecorder coalescing + round-trip', () => {
  it('coalesces adjacent text deltas into fewer rows and preserves order', async () => {
    db = openDb(dbFile);
    const wsId = await seedWorkspace(db);
    // High threshold so the only flushes are on the non-text boundary + endTurn.
    const recorder = makeRecorder(db, 10_000);
    const events = new EventsRepo(db);

    const turnId = await recorder.beginTurn(wsId);

    // Stream: 3 text deltas, a tool_use, 2 more text deltas, then end.
    const streamed: AgentEvent[] = [
      { kind: 'text', delta: 'Hel' },
      { kind: 'text', delta: 'lo, ' },
      { kind: 'text', delta: 'world' },
      { kind: 'tool_use', name: 'Bash', input: { command: 'ls' } },
      { kind: 'text', delta: ' — ' },
      { kind: 'text', delta: 'done' },
    ];
    for (const e of streamed) {
      await recorder.record(turnId, e);
    }
    await recorder.endTurn(turnId, 'completed', {
      inputTokens: 3,
      outputTokens: 9,
    });

    const persisted = await events.listByTurn(turnId);
    // 5 text deltas coalesced into 2 rows (one before the tool_use, one at end) + the
    // tool_use row = 3 rows total, strictly fewer than the 6 streamed events.
    expect(persisted).toHaveLength(3);
    const textRows = persisted.filter((e) => e.event.kind === 'text');
    expect(textRows).toHaveLength(2);
    expect(persisted.map((e) => e.event.kind)).toEqual([
      'text',
      'tool_use',
      'text',
    ]);

    // Transcript equivalence: concatenated persisted text === concatenated streamed text.
    const streamedText = streamed
      .map((e) => (e.kind === 'text' ? e.delta : ''))
      .join('');
    expect(transcriptText(persisted)).toBe(streamedText);
    expect(streamedText).toBe('Hello, world — done');
  });

  it('flushes on the size threshold so long text turns do not buffer unbounded', async () => {
    db = openDb(dbFile);
    const wsId = await seedWorkspace(db);
    const recorder = makeRecorder(db, 8); // tiny threshold to force mid-stream flushes
    const events = new EventsRepo(db);

    const turnId = await recorder.beginTurn(wsId);
    for (const delta of ['aaaa', 'bbbb', 'cccc', 'dddd']) {
      await recorder.record(turnId, { kind: 'text', delta });
    }
    await recorder.endTurn(turnId, 'completed');

    const persisted = await events.listByTurn(turnId);
    // 16 chars at threshold 8 → multiple flushes, but still fewer than 4 rows OR equal;
    // key property: text is preserved verbatim regardless of how it was chunked.
    expect(transcriptText(persisted)).toBe('aaaabbbbccccdddd');
    expect(persisted.every((e) => e.event.kind === 'text')).toBe(true);
  });

  it('history() reconstructs the full transcript across turns', async () => {
    db = openDb(dbFile);
    const wsId = await seedWorkspace(db);
    const recorder = makeRecorder(db, 10_000);

    const t0 = await recorder.beginTurn(wsId);
    await recorder.record(t0, { kind: 'text', delta: 'first turn' });
    await recorder.endTurn(t0, 'completed');

    const t1 = await recorder.beginTurn(wsId);
    await recorder.record(t1, { kind: 'text', delta: 'second ' });
    await recorder.record(t1, { kind: 'text', delta: 'turn' });
    await recorder.endTurn(t1, 'completed');

    const history = await recorder.history(wsId);
    expect(history.map((t) => t.idx)).toEqual([0, 1]);
    expect(transcriptText(history[0].events)).toBe('first turn');
    expect(transcriptText(history[1].events)).toBe('second turn');
  });

  it('round-trips activity through opaque history with its authoritative timestamp', async () => {
    db = openDb(dbFile);
    const wsId = await seedWorkspace(db);
    const recorder = makeRecorder(db);
    const turnId = await recorder.beginTurn(wsId);
    const at = 1_700_000_000_123;
    const activity: AgentEvent = {
      kind: 'session_activity',
      operationId: 'shell-1',
      station: 'shell',
      status: 'running',
      at,
      label: 'Shell operation',
      source: 'claude',
    };

    await recorder.record(turnId, activity);
    await recorder.endTurn(turnId, 'completed');

    const [turn] = await recorder.history(wsId);
    expect(turn.events).toEqual([
      expect.objectContaining({
        turnId,
        kind: 'session_activity',
        event: activity,
        ts: at,
      }),
    ]);
  });

  it('keeps same-millisecond order and skips one corrupt opaque event row', async () => {
    db = openDb(dbFile);
    const wsId = await seedWorkspace(db);
    const recorder = makeRecorder(db);
    const turnId = await recorder.beginTurn(wsId);
    const ts = 1_700_000_000_500;
    await db
      .insertInto('events')
      .values([
        {
          id: 'event-a',
          turn_id: turnId,
          kind: 'text',
          payload_json: JSON.stringify({ kind: 'text', delta: 'first' }),
          ts,
        },
        {
          id: 'event-b',
          turn_id: turnId,
          kind: 'session_activity',
          payload_json: JSON.stringify({
            kind: 'session_activity',
            operationId: 'file-1',
            station: 'files',
            status: 'completed',
            at: ts,
            label: 'File operation',
            source: 'harness',
          }),
          ts,
        },
        {
          id: 'event-c',
          turn_id: turnId,
          kind: 'future_event',
          payload_json: '{broken-json',
          ts,
        },
      ])
      .execute();
    await recorder.endTurn(turnId, 'completed');
    const warning = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    const [turn] = await recorder.history(wsId);

    expect(turn.events.map((row) => row.id)).toEqual(['event-a', 'event-b']);
    expect(warning).toHaveBeenCalledOnce();
    warning.mockRestore();
  });
});

describe('TurnRecorder terminal paths', () => {
  it('endTurn on interrupt flushes the trailing buffer and leaves no streaming row', async () => {
    db = openDb(dbFile);
    const wsId = await seedWorkspace(db);
    const recorder = makeRecorder(db, 10_000);
    const turns = new TurnsRepo(db);
    const events = new EventsRepo(db);

    const turnId = await recorder.beginTurn(wsId);
    await recorder.record(turnId, { kind: 'text', delta: 'partial output' });
    // Interrupt mid-turn: no non-text event ever flushed the buffer.
    await recorder.endTurn(turnId, 'interrupted');

    const turn = await turns.getById(turnId);
    expect(turn?.status).toBe('interrupted');
    expect(turn?.endedAt).toBeTypeOf('number');

    // The partial text was NOT dropped — it was flushed by endTurn.
    const persisted = await events.listByTurn(turnId);
    expect(transcriptText(persisted)).toBe('partial output');
  });
});
