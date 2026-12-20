// Ordered observation IDs are part of the evidence schema. The catalog describes
// actions and dependencies only. Expected observations live in the reviewed baseline.
const actions = [
  [
    'workspace',
    'Select the pinned workspace and verify its title and branch',
    'default',
    'project:list workspace:list workspace:get',
    'Preserve the selected workspace and matching branch.',
  ],
  [
    'files',
    'List the tracked README and verify the Tauri preview opens with the exact text and closes',
    'default',
    'workspace:listDirectory workspace:readFile',
    'Keep previews read-only and bound to the original disposable checkout.',
  ],
  [
    'changes',
    'Check both Git lists and verify the unstaged Tauri diff before and after Refresh',
    'default',
    'git:workingChanges git:fileChange',
    'Require resolved branch and file data. Keep staging in its separate fixture.',
  ],
  [
    'toolbar',
    'Inspect Browser and Terminal launch controls',
    'partial',
    'browser:control StreamChannels/pty:open',
    'Keep Browser separate. Verify terminal execution with the default smoke.',
  ],
  [
    'github',
    'Check the disconnected Development status',
    'default',
    'github:getWorkspacePr',
    'Keep the offline status distinct from a failed or authenticated lookup.',
  ],
  [
    'project',
    'Inspect both menu options in Electron. In Tauri, check offline clone navigation, cancel selection, register, reload, remove and register again.',
    'default',
    'project:pickDirectory project:add project:list project:remove settings:getProject Events/settings:changed StreamChannels/project:clone',
    'Allow only the disposable onboarding checkout. Keep URL entry and clone execution disabled in Tauri.',
  ],
  [
    'branch',
    'Choose the main branch, check Create and cancel',
    'default',
    'project:listBranches workspace:suggestNames',
    'Keep the synthetic branch flow working.',
  ],
  [
    'location',
    'Check both Electron locations and create, reload, archive and restore a project-folder workspace in Tauri',
    'default',
    'project:getCurrentBranch workspace:suggestNames StreamChannels/workspace:create workspace:list workspace:get workspace:archivePreview StreamChannels/workspace:archiveStream workspace:restore Events/workspace:created Events/workspace:archived Events/workspace:status',
    'Keep the original disposable checkout intact and restrict tools to Development.',
  ],
  [
    'prs',
    'Check the PR choice and filter the Tauri sample list by author and number',
    'default',
    'github:listPrs',
    'Resolve exact matches locally. Keep recommendations in the authenticated fixture.',
  ],
  [
    'issues',
    'Check the issue choice, filter Tauri sample issues and cancel',
    'default',
    'github:listIssues',
    'Exclude pull requests. Keep creation restricted to branches.',
  ],
  [
    'usage',
    'Check monthly Usage totals, coverage and previous-period values',
    'default',
    'observability:dashboard',
    'Keep the synthetic overview read-only and close it before Metrics.',
  ],
  [
    'metrics',
    'Check Development metrics for the last 366 days without comparisons',
    'default',
    'observability:dashboard',
    'Keep sibling data out of the scoped overview and close it before Settings.',
  ],
  [
    'agents',
    'Inspect Claude method cards in Electron and exercise both simulated providers in Tauri',
    'default',
    'harness:list agent:claudeApiKeyStatus agent:codexApiKeyStatus agent:setClaudeApiKey agent:deleteClaudeApiKey agent:setCodexApiKey agent:deleteCodexApiKey StreamChannels/onboarding:login',
    'Keep live account setup separate. Verify cancellation, key precedence, removal and CLI disconnection in the offline simulator.',
  ],
  [
    'environment',
    'Inspect both Add controls in Electron and exercise both offline editors in Tauri',
    'default',
    'settings:getEffective settings:set',
    'Require masking, duplicate correction, cancellation, persistence and removal. Keep simulated settings isolated from execution.',
  ],
  [
    'integrations',
    'Inspect Jira Refresh in Electron and exercise the simulated Jira connection in Tauri',
    'default',
    'github:accounts jira:cliStatus',
    'Verify cancellation, connection, renewal, logout and persisted status. Keep GitHub management and real accounts unavailable.',
  ],
  [
    'theme',
    'Apply a theme once and verify it after reload',
    'default',
    'settings:getEffective settings:set Events/settings:changed',
    'Preserve a single applied change across reload.',
  ],
  [
    'chat',
    'Send a test message, observe the scripted reply and reload its saved transcript',
    'default',
    'chat:contexts:list chat:history StreamChannels/turn:start turn:interruptContext turn:forceInterruptContext Events/workspace:status',
    'Keep the offline composer separate from live agent execution.',
  ],
];

export const scenarios = Object.freeze(
  ['clean', 'changed'].flatMap((fixture) =>
    actions
      .filter(
        ([step]) =>
          fixture === 'clean' ||
          ['workspace', 'files', 'changes'].includes(step),
      )
      .map(([step, action, scope, channels, next]) =>
        Object.freeze({
          id: fixture + '.' + step,
          fixture,
          action,
          routes: Object.freeze(
            channels
              .split(' ')
              .map((route) =>
                route.includes('/') ? route : 'Commands/' + route,
              ),
          ),
          scope,
          next,
        }),
      ),
  ),
);
