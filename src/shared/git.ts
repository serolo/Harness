// Git-related DTOs that cross the IPC boundary.

/** A local SSH identity discovered from ~/.ssh or configured Git/OpenSSH files. */
export interface GitSshKey {
  /** Path to the private identity file. The private file contents are never read. */
  path: string;
  /** Public key path when a matching .pub file exists. */
  publicKeyPath?: string;
  /** Public key type, e.g. ssh-ed25519 or ssh-rsa. */
  type?: string;
  /** SHA256 fingerprint derived from the public key blob. */
  fingerprint?: string;
  /** Public key comment, commonly an email or hostname. */
  comment?: string;
  /** Where this identity was discovered. */
  source: 'ssh-dir' | 'gitconfig' | 'ssh-config';
}

/** Which side of the Git index a working-tree change belongs to. APPEND-ONLY. */
export type GitWorkingArea = 'unstaged' | 'staged';

/** One changed file in the Fork-style Git workbench. APPEND-ONLY. */
export interface GitWorkingFile {
  path: string;
  oldPath: string | null;
  change: 'added' | 'modified' | 'deleted' | 'renamed';
  additions: number;
  deletions: number;
}

/** Current branch and index/worktree state for the Git workbench. APPEND-ONLY. */
export interface GitWorkingState {
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  unstaged: GitWorkingFile[];
  staged: GitWorkingFile[];
  /** Same-named origin branch used by the primary Pull and Push controls. APPEND-ONLY. */
  publishRef?: string | null;
  /** Commits the checked-out branch would push to `publishRef` (or its base before first push). APPEND-ONLY. */
  publishAhead?: number;
  /** Commits the checked-out branch can fast-forward from `publishRef`. APPEND-ONLY. */
  publishBehind?: number;
  /** Origin-tracking base ref offered by the Pull options menu. APPEND-ONLY. */
  baseRef?: string | null;
  /** Commits the checked-out branch is behind `baseRef`. APPEND-ONLY. */
  baseBehind?: number;
  /** Sanitized Git diagnostic when comparison metadata is unavailable. APPEND-ONLY. */
  comparisonWarning?: string;
}

/** One entry in the workspace's local Git stash stack. APPEND-ONLY. */
export interface GitStashEntry {
  ref: string;
  message: string;
  createdAt: number;
}
