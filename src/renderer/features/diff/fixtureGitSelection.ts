import type { GitWorkingState } from '@shared/git';
import type { GitWorkbenchSelection } from './useGitWorkbench';

export function initialSelection(
  list: GitWorkingState,
  previous: GitWorkbenchSelection | null,
): GitWorkbenchSelection | null {
  if (
    previous &&
    list[previous.area].some((file) => file.path === previous.path)
  )
    return previous;
  for (const area of ['unstaged', 'staged'] as const) {
    const first = list[area][0];
    if (first) return { area, path: first.path };
  }
  return null;
}
