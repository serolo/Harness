import type { TurnRecord } from '@shared/models';
import type { Transaction } from 'kysely';
import { TurnsRepo } from '../db/repos/turns';
import type { Database } from '../db/schema';
import { requireStream, type StreamWorkspace } from './devShellChatStreamStore';
import {
  isChildTurn,
  ordinaryChildMarker,
} from './devShellOrdinaryForkExecution';

// A peer can append between admission and capture. Use the originally
// committed ordinal and identity, then let the caller verify one write and
// compare the complete snapshot before publishing.
export async function captureEstablishedHandle(
  tx: Transaction<Database>,
  ws: StreamWorkspace,
  contextId: string,
  admitted: TurnRecord,
  handle: string,
) {
  const row = ws.turns[admitted.idx];
  requireStream(
    row?.id === admitted.id &&
      row.idx === admitted.idx &&
      row.workspaceId === admitted.workspaceId &&
      row.contextId === contextId &&
      row.status === 'streaming' &&
      isChildTurn(row) &&
      row.sessionId === null &&
      handle === ordinaryChildMarker(contextId),
  );
  await new TurnsRepo(tx).setSessionId(row.id, handle);
  row.sessionId = handle;
}
