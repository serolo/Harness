// Verification only. The native driver separately checks real Git ownership.
// Here SQLite and the sidecar use migrated fixtures in the private scratch root.
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { seedChatProfile } from '../../../src/main/tauri/devShellChatSeed';
import { DevShellChat } from '../../../src/main/tauri/devShellChat';
import { openDbAtPath } from '../../../src/main/db/openAtPath';
import {
  chatTabLabel,
  closedChatTab,
  createdChatTab,
  restoreChatTab,
} from '../../../src/renderer/features/chat/chatTabSelection';

function equivalent(left, right) {
  if (!isDeepStrictEqual(left, right)) throw new Error('Session mismatch');
}

// Expected values bypass both the encoder and the recording adapter.
export function verifySessionProjection(sample, encodedResult) {
  const { ids, activeId, remembered, createdId, closedId, draft } = sample;
  const actual = JSON.parse(encodedResult);
  actual.label = String.fromCharCode(...actual.label);
  equivalent(actual, {
    restored: restoreChatTab(ids, remembered),
    created: createdChatTab(ids, createdId),
    closed: closedChatTab(ids, activeId, closedId),
    label: chatTabLabel(draft),
  });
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
      { edit: true },
    );
    const invoke = (name, payload) =>
      chat.invoke('chat:contexts:' + name, payload, 'main');
    const samples = [];
    for (const workspaceId of ['dev-workspace', 'dev-empty']) {
      const list = () => invoke('list', { workspaceId });
      const before = await list();
      const ids = before.map((t) => t.id);
      const created = await invoke('create', {
        workspaceId,
        label: before[0].label,
        initialSessionId: null,
      });
      const afterCreate = (await list()).map((t) => t.id);
      equivalent(afterCreate, createdChatTab(ids, created.id).ids);
      const draft = '  Repeated 🌿  ';
      await invoke('rename', { contextId: created.id, label: draft });
      const rows = await list();
      equivalent(rows.at(-1).label, chatTabLabel(draft));
      const closedId = rows.at(-2).id;
      const sample = {
        ids,
        activeId: closedId,
        remembered: ids[0],
        closedId,
        createdId: created.id,
        draft,
      };
      samples.push(sample);
      await invoke('close', { contextId: closedId });
      const remaining = (await list()).map((t) => t.id);
      equivalent(remaining, closedChatTab(afterCreate, closedId, closedId).ids);
      samples.push({
        ...sample,
        ids: afterCreate,
        remembered: created.id,
        createdId: 'next',
      });
    }
    return samples;
  } finally {
    await database.destroy();
  }
}
