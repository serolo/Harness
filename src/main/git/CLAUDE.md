# src/main/git — git worktree lifecycle + diff/refs

**Purpose:** `GitService` wraps the system `git` binary for worktree lifecycle (clone, worktree
add/remove), status, refs, and diffs/checkpoints. The backbone of projects + workspaces.

## How it works
All operations shell out to `git -C <cwd> …` via **execa v9** (ESM-only) — chosen for fine-grained
control over `--progress` stderr streaming (e.g. clone progress frames pushed to a `StreamSink`).
Phase-0 interfaces (`GitStatus`, `DiffFile`, …) carry real, thought-through signatures that later
phases build against.

## Gotchas
- **The Phase-0 interfaces are frozen — `DO NOT modify`.** A wrong signature here is a contract
  break for every downstream phase. Extend by adding, not by rewriting.
- **execa is v9 / ESM-only** — `import { execa }`; do not `require()` it or pin a CommonJS version.
- **git + filesystem on user workspaces is a heightened-scrutiny path** (`.claude/rules/security.md`):
  confine paths to the intended repo/worktree root, reject `..` traversal, and treat destructive ops
  (worktree remove, `git clean`, reset --hard) with care — they act on the user's real repositories.
  Note the `security-guard` hook hard-blocks `git clean -d/-f/-x` and `rm -rf`.
- Parse porcelain output defensively; normalize into the typed `GitStatusEntry`/`DiffFile` shapes
  rather than leaking raw git strings upward.
- Publication callers pass an `AbortSignal` through status/commit/upstream/push. Keep the signal on
  every `gitExeca` call (including PTY fallback) so meta-run timeout/cancel cannot leave a push live.
- The Git toolbar pull action uses `pullFastForward()` (`git pull --ff-only`) against the configured
  upstream. Never replace it with an implicit merge or reset: divergence must fail without moving
  the user's branch.
- The working-copy UI is index-aware: `unstaged` means index-to-working-tree and `staged` means
  HEAD-to-index. A partially staged file can legitimately appear in both lists, and committing from
  the workbench must use the index exactly as-is rather than staging the working tree first.
- Stage/unstage pathspecs originate in the renderer. IPC must confine each path to the workspace,
  pass it as an argv entry after `--`, and keep push scoped to the current branch. The workbench's
  stash action includes untracked files but uses a fixed application-owned message.
- Stash restore accepts only a `stash@{n}` entry returned by the current workspace's stash list.
  Apply with `--index` so staged state is restored. Keeping a stash uses `stash apply`; optional
  deletion uses `stash pop`, whose conflict behavior retains the stash. Surface failures rather
  than forcing or discarding either side.
- Read-only status polling sets `GIT_OPTIONAL_LOCKS=0` so it cannot contend with Pull/commit for
  `index.lock`. Pull may retry brief lock contention, but must never delete a lock automatically—a
  persistent lock can belong to a real Git operation.
- UI that describes the branch's current relationship to remote Git must use `upstreamBranch()`;
  `Workspace.baseBranch` is creation-time metadata and can become stale when tracking changes.
- The Git target chooser intentionally updates both the checked-out branch's upstream and the
  persisted workspace base. `setUpstreamBranch()` changes Git config only: it must never checkout,
  merge, reset, or accept a ref that did not first come from `listBranches()`.
- This app's own checkout may be a **detached worktree** — don't assume `git` commands succeed from
  the app's cwd; operate against explicit workspace paths.
- PR checkout may retry after pruning a dangling origin-tracking ref named by Git. Confirm that
  the ref is direct, its object is missing locally, and its value matches at deletion time.
  Use Git's ref commands and leave local branches, tags, and symbolic refs alone.
- Before adding a new workspace worktree, scan the checkout tree for missing objects.
  Recover only the missing object IDs from origin in bounded rounds, without updating refs.
  If a thin pack fails with unresolved deltas, retry the transfer without negotiation.
