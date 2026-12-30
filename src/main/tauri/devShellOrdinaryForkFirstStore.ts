import type { Transaction } from 'kysely';
import type { Database } from '../db/schema';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { requireStream, type StreamWorkspace } from './devShellChatStreamStore';
import { type ChildStart, spentChild } from './devShellOrdinaryForkExecution';
import {
  claimedFirstInput,
  pendingFirst,
  type FirstPeer,
} from './devShellOrdinaryForkFirst';

// The caller checks both prompt reservations inside this transaction. Use
// the repository's exact CAS winner, never a tuple supplied by the caller.
export async function claimFirst(
  tx: Transaction<Database>,
  ws: StreamWorkspace,
  start: ChildStart,
  prompt: string,
  peer: FirstPeer | undefined,
  owner: string,
) {
  const child = pendingFirst(ws, start, peer, owner);
  requireStream(child);
  const winner = await new ChatContextsRepo(tx).claimForkSeed(
    child.id,
    child.workspaceId,
  );
  const input = claimedFirstInput(ws, start, winner, prompt, peer, owner);
  requireStream(input);
  Object.assign(child, spentChild(child));
  return input;
}
