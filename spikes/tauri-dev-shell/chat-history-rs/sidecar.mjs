// Executed only in the parity driver's private scratch directory. Exercise
// actual migrated SQLite, startup recovery, tab bootstrap and DTO production.
// The workspace path guard is stubbed here. Native smoke proves real ownership.
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { seedChatProfile } from '../../../src/main/tauri/devShellChatSeed';
import { DevShellChat } from '../../../src/main/tauri/devShellChat';
import { openDbAtPath } from '../../../src/main/db/openAtPath';
import {
  historyToTurns,
  manualContextTurns,
} from '../../../src/renderer/features/chat/chatHistoryProjection';

// Bypass the recording adapter entirely when producing the expected value.
// Compare the JSON-visible result, including any new fields in the renderer.
export function verifySessionProjection({ history, contextId }, encodedResult) {
  const all = historyToTurns(history);
  const expected = JSON.parse(
    JSON.stringify({ all, selected: manualContextTurns(all, contextId) }),
  );
  const actual = JSON.parse(encodedResult, (key, value) =>
    key === 'text' || key === 'delta' ? String.fromCharCode(...value) : value,
  );
  if (!isDeepStrictEqual(expected, actual))
    throw new Error('Raw history projection mismatch');
}

export async function sessionSamples() {
  const [profile, repo, active, empty] = [
    'profile',
    'repo',
    'active',
    'empty',
  ].map((name) => {
    mkdirSync(name, { mode: 0o700 });
    return realpathSync(name);
  });
  await seedChatProfile(profile, repo, active, empty);
  const database = openDbAtPath(join(profile, 'app.db'));
  try {
    const chat = await DevShellChat.open(
      database,
      {
        withFixtureWorkspace: (id, read) =>
          read(id === 'dev-workspace' ? active : empty, async () => {}),
      },
      () => {},
    );
    const samples = [];
    for (const workspaceId of ['dev-workspace', 'dev-empty']) {
      const tabs = await chat.invoke(
        'chat:contexts:list',
        { workspaceId },
        'main',
      );
      const history = await chat.invoke(
        'chat:history',
        { workspaceId },
        'main',
      );
      if (
        workspaceId === 'dev-workspace'
          ? tabs.length !== 2 ||
            history.turns.length !== 3 ||
            history.turns[2].status !== 'interrupted'
          : tabs.length !== 1 || history.turns.length !== 0
      )
        throw new Error('Invalid fixture');
      for (const tab of tabs) samples.push({ history, contextId: tab.id });
    }
    return samples;
  } finally {
    await database.destroy();
  }
}
