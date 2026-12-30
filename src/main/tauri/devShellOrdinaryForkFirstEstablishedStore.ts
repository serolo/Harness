import type { Transaction } from 'kysely';
import type { Database } from '../db/schema';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { requireStream, type StreamWorkspace } from './devShellChatStreamStore';
import { type ChildStart, spentChild } from './devShellOrdinaryForkExecution';
import {
  type ForkPeer,
  claimedBesideEstablished,
  pendingBesideEstablished,
} from './devShellOrdinaryForkFirstEstablished';

// The peer is an already reserved continuation. Compare the entire returned
// tuple to the verified child before permitting this transaction to commit.
export async function claimBesideEstablished(
  tx: Transaction<Database>,
  ws: StreamWorkspace,
  start: ChildStart,
  prompt: string,
  peer: ForkPeer,
  owner: string,
) {
  const child = pendingBesideEstablished(ws, start, peer, owner);
  requireStream(child);
  const winner = await new ChatContextsRepo(tx).claimForkSeed(
    child.id,
    child.workspaceId,
  );
  const input = claimedBesideEstablished(
    ws,
    start,
    winner,
    prompt,
    peer,
    owner,
  );
  requireStream(input);
  Object.assign(child, spentChild(child));
  return input;
}
