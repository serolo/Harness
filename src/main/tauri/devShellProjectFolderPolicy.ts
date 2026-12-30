// This policy is replayed directly by the offline parity tool. Filesystem
// authority and persistence stay in the sidecar, outside the replay.
import { allocate } from '../workspace/naming';

export interface ProjectFolderInput {
  action: 'create' | 'archive' | 'restore';
  name?: string;
  branch: string | null;
  liveNames: string[];
  occupied: boolean;
  deleteOnArchive: boolean;
}

export function attachedBranch(branch: string | null): branch is string {
  return (
    branch !== null &&
    branch !== 'HEAD' &&
    branch.length <= 128 &&
    /^(?!.*(?:\.\.|\/\/|@\{|\\))[A-Za-z0-9](?:[A-Za-z0-9._/-]*[A-Za-z0-9_-])?$/u.test(
      branch,
    ) &&
    branch
      .split('/')
      .every((part) => part && !part.startsWith('.') && !part.endsWith('.lock'))
  );
}

export function projectFolderDecision(input: ProjectFolderInput):
  | { ok: false; code: 'invalid_input' | 'conflict' }
  | {
      ok: true;
      name: string;
      branch: string;
      location: 'project';
      willDeleteWorktree: false;
    } {
  const { action, branch, liveNames, occupied } = input;
  if (occupied) return { ok: false, code: 'conflict' };
  const name =
    input.name?.trim() ??
    (action === 'create'
      ? liveNames.includes('current')
        ? allocate(liveNames)
        : 'current'
      : '');
  if (
    !name ||
    /[\p{Cc}\p{Cf}\p{Cs}]/u.test(name) ||
    Buffer.byteLength(name) > 128 ||
    !/[a-z0-9]/u.test(name.normalize('NFKD').toLowerCase())
  )
    return { ok: false, code: 'invalid_input' };
  if (liveNames.includes(name) || !attachedBranch(branch))
    return { ok: false, code: 'conflict' };
  // The owner's checkout is never managed by the archive preference.
  return {
    ok: true,
    name,
    branch,
    location: 'project',
    willDeleteWorktree: false,
  };
}
