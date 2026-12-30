// Keep remediation free of prompt text, repository paths and Git diagnostics.
export const configGuidance =
  'Isolated Codex batches cannot load .codex/config.toml or follow a .codex symlink. Choose a compatible source or review the project manually in Desktop.';

export const jiraGuidance = {
  jira_cli_missing:
    'Install Atlassian CLI (acli) on the Desktop host and restart Harness. Check Settings → Integrations.',
  jira_auth_required:
    'Run acli jira auth login --web on the Desktop host and verify the Jira site in Settings → Integrations.',
  jira_lookup_failed:
    'Check the Jira issue key, active site, network and issue permissions in Harness Desktop.',
};

export function isJiraError(code: string): code is keyof typeof jiraGuidance {
  return Object.hasOwn(jiraGuidance, code);
}

export function batchRemediation(error?: string) {
  if (error && isJiraError(error)) return { remediation: jiraGuidance[error] };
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
        'Could not inspect the Git source for Codex configuration. Check the base ref and fetch missing objects in Desktop before retrying. Use a full clone with older Git.',
    };
  return {};
}
