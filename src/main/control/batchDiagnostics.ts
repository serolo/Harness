// Keep remediation free of prompt text, repository paths and Git diagnostics.
export const configGuidance =
  'Isolated Codex batches cannot load .codex/config.toml or follow a .codex symlink. Choose a compatible source or review the project manually in Desktop.';

export function batchRemediation(error?: string) {
  if (error === 'answer_failed')
    return {
      remediation:
        'The answer failed or the question was superseded. Review the chat and any changes before retrying. Retry runs the original instructions again in the same worktree.',
    };
  if (error === 'codex_project_config')
    return {
      remediation: configGuidance,
    };
  if (error === 'checkout_unverified')
    return {
      remediation:
        'Could not inspect the Git source for Codex configuration. Check the base ref, local Git objects and support for git --no-lazy-fetch before retrying.',
    };
  return {};
}
