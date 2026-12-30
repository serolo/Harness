import type { Transaction } from 'kysely';
import type { Database } from '../db/schema';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { requireStream, type StreamWorkspace } from './devShellChatStreamStore';
import { type ChildStart, spentChild } from './devShellOrdinaryForkExecution';
import {
  type FirstRead,
  type FirstOwner,
  claimedBesideFirst,
  pendingBesideFirst,
} from './devShellOrdinaryForkFirstPair';

export async function claimBesideFirst(
  tx: Transaction<Database>,
  ws: StreamWorkspace,
  start: ChildStart,
  prompt: string,
  peer: FirstOwner,
  read: FirstRead,
  owner: string,
) {
  const child = pendingBesideFirst(ws, start, peer, read, owner);
  requireStream(child);
  const winner = await new ChatContextsRepo(tx).claimForkSeed(
    child.id,
    child.workspaceId,
  );
  const input = claimedBesideFirst(
    ws,
    start,
    winner,
    prompt,
    peer,
    read,
    owner,
  );
  requireStream(input);
  Object.assign(child, spentChild(child));
  return input;
}
