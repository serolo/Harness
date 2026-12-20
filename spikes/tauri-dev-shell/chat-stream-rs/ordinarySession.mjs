// Verification only. Replay callbacks from the real SQLite-backed engine,
// then reopen its disposable file and compare the retained transcript.
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDbAtPath } from '../../../src/main/db/openAtPath';
import { openOrdinaryChat } from '../../../src/main/tauri/devShellOrdinaryChat';
import { seedOrdinaryChatProfile } from '../../../src/main/tauri/devShellOrdinaryChatSeed';
import { ordinaryChatTitle } from '../../../src/main/tauri/devShellChatStreamStore';
import { encodeSample as encodeHistory } from '../chat-history-rs/encode';
import { replay as historyReplay } from '../chat-history-rs/replay';
import { encodeSample as encodeStream } from './encode';
import { replay as streamReplay } from './replay';
import { ordinaryTraces, titlePrompts } from './ordinaryTraces.mjs';

function match(adapter, addon, input) {
  const expected = adapter(input);
  assert.ok(expected);
  assert.equal(addon.replay(input), expected);
  return JSON.parse(expected);
}

export async function verifyOrdinary(stream, history, title) {
  for (const prompt of titlePrompts)
    assert.equal(title(prompt), ordinaryChatTitle(prompt));
  const traces = ordinaryTraces();
  for (const trace of traces) {
    const states = match(streamReplay, stream, encodeStream(trace));
    assert.equal(states.length, trace.length);
    assert.equal(states.at(-1)[1], 'completed');
    assert.equal(states.at(-1)[3], 'Development offline reply ready.');
  }
  const malformed = ['null', '[', '{}', '[]', '[["u","u","stop","extra"]]'];
  for (const input of malformed) {
    for (const [adapter, addon] of [
      [streamReplay, stream],
      [historyReplay, history],
    ]) {
      assert.equal(adapter(input), '');
      assert.equal(addon.replay(input), '');
    }
  }
  const [profile, repo, checkout] = ['profile', 'repo', 'checkout'].map(
    (name) => {
      mkdirSync(name, { mode: 0o700 });
      return realpathSync(name);
    },
  );
  await seedOrdinaryChatProfile(profile, repo, checkout);
  writeFileSync(join(profile, '.tauri-dev-shell-owner'), 'fixture', {
    mode: 0o600,
    flag: 'wx',
  });
  const file = join(profile, 'app.db');
  let db = openDbAtPath(file);
  const workspaceId = 'dev-workspace';
  const guard = {
    withFixtureWorkspace: (id, read) => {
      assert.equal(id, workspaceId);
      return read(checkout, async () => {});
    },
  };
  try {
    let chat = await openOrdinaryChat(db, guard, () => {}, 1, profile);
    const load = async () => {
      const [tab] = await chat.read(workspaceId, true);
      const rows = await chat.read(workspaceId, false);
      const project = (contextId) =>
        match(
          historyReplay,
          history,
          encodeHistory({ contextId, history: rows }),
        ).selected;
      assert.deepEqual(project('other'), []);
      return { tab, rows, selected: project(tab.id) };
    };
    let saved = await load();
    assert.deepEqual(saved.selected, []);
    const contextId = saved.tab.id;
    for (const [index, control] of ['stop', 'force', null].entries()) {
      const prompt = titlePrompts[index];
      const trace = [];
      const streamId = '00000000-0000-4000-8000-00000000000' + index;
      const tick = (op, data = '') =>
        trace.push([streamId, streamId, op, data]);
      tick('reserve');
      let id;
      await chat.start(
        'main',
        streamId,
        { workspaceId, contextId, prompt, attachments: [], sessionId: null },
        new AbortController().signal,
        (chunk) => {
          if (chunk.kind === 'started') {
            id = chunk.turnId;
            tick('begin');
            tick('started', id);
          } else {
            tick(chunk.event.kind, chunk.event.delta);
            if (control && chunk.event.kind === 'text') {
              tick(control);
              chat.interrupt(
                'main',
                { workspaceId, contextId, streamId },
                control === 'force',
              );
            }
          }
        },
      );
      tick('finish');
      const states = match(streamReplay, stream, encodeStream(trace));
      const next = await load();
      assert.equal(next.tab.id, contextId);
      assert.equal(next.tab.label, 'First topic');
      assert.deepEqual(next.rows.turns.slice(0, index), saved.rows.turns);
      assert.equal(next.selected.length, index + 1);
      const row = next.rows.turns[index];
      assert.equal(row.id, id);
      assert.equal(row.status, control ? 'interrupted' : 'completed');
      assert.deepEqual(row.events[0].event, {
        kind: 'user_message',
        text: prompt,
      });
      const deltas = row.events.slice(1).map((e) => e.event.delta);
      assert.deepEqual(
        deltas,
        control
          ? ['Development ']
          : ['Development ', 'offline ', 'reply ', 'ready.'],
      );
      assert.deepEqual(states.at(-1), [
        streamId,
        row.status,
        id,
        deltas.join(''),
        deltas.length,
        'turn_end',
        false,
        0,
        1,
      ]);
      assert.equal(next.selected[index].events.length, 2);
      saved = next;
    }
    await db.destroy();
    db = openDbAtPath(file);
    chat = await openOrdinaryChat(db, guard, () => {}, 2, profile);
    assert.deepEqual(await load(), saved);
    return {
      independent: traces.length,
      session: saved.selected.length,
      titles: titlePrompts.length,
      rejected: malformed.length * 2,
    };
  } finally {
    await db.destroy();
  }
}
