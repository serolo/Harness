import {
  DEFAULT_JIRA_STATUS_COLORS,
  type JiraStatusColor,
  type JiraStatusColorRule,
} from '@shared/settings';

export interface JiraStatusPresentation {
  color: JiraStatusColor;
  iconClass: string;
  badgeClass: string;
  surfaceClass: string;
}

const presentations: Record<JiraStatusColor, JiraStatusPresentation> = {
  gray: {
    color: 'gray',
    iconClass: 'text-jira-gray',
    badgeClass: 'bg-jira-gray-muted text-jira-gray',
    surfaceClass: 'border-jira-gray/40 bg-jira-gray-muted',
  },
  blue: {
    color: 'blue',
    iconClass: 'text-jira-blue',
    badgeClass: 'bg-jira-blue-muted text-jira-blue',
    surfaceClass: 'border-jira-blue/40 bg-jira-blue-muted',
  },
  purple: {
    color: 'purple',
    iconClass: 'text-jira-purple',
    badgeClass: 'bg-jira-purple-muted text-jira-purple',
    surfaceClass: 'border-jira-purple/40 bg-jira-purple-muted',
  },
  orange: {
    color: 'orange',
    iconClass: 'text-jira-orange',
    badgeClass: 'bg-jira-orange-muted text-jira-orange',
    surfaceClass: 'border-jira-orange/40 bg-jira-orange-muted',
  },
  teal: {
    color: 'teal',
    iconClass: 'text-jira-teal',
    badgeClass: 'bg-jira-teal-muted text-jira-teal',
    surfaceClass: 'border-jira-teal/40 bg-jira-teal-muted',
  },
  red: {
    color: 'red',
    iconClass: 'text-jira-red',
    badgeClass: 'bg-jira-red-muted text-jira-red',
    surfaceClass: 'border-jira-red/40 bg-jira-red-muted',
  },
  green: {
    color: 'green',
    iconClass: 'text-jira-green',
    badgeClass: 'bg-jira-green-muted text-jira-green',
    surfaceClass: 'border-jira-green/40 bg-jira-green-muted',
  },
  pink: {
    color: 'pink',
    iconClass: 'text-jira-pink',
    badgeClass: 'bg-jira-pink-muted text-jira-pink',
    surfaceClass: 'border-jira-pink/40 bg-jira-pink-muted',
  },
};

function normalizeStatus(status: string): string {
  return status
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function fallbackColor(status: string): JiraStatusColor {
  if (status === 'ready for qa') return 'orange';
  if (status === 'on qa' || /\bqa\b/.test(status)) return 'teal';
  if (/\b(done|closed|resolved|complete|completed|released)\b/.test(status)) {
    return 'green';
  }
  if (
    /\b(blocked|attention|failed|rejected|cancelled|canceled)\b/.test(status)
  ) {
    return 'red';
  }
  if (/\b(review|approval)\b/.test(status)) return 'purple';
  if (/\b(progress|testing|development|implementing|active)\b/.test(status)) {
    return 'blue';
  }
  return 'gray';
}

export function jiraColorPresentation(
  color: JiraStatusColor,
): JiraStatusPresentation {
  return presentations[color];
}

/** Resolve a repository's exact mapping first, then use safe lifecycle fallbacks. */
export function jiraStatusPresentation(
  status: string,
  rules: readonly JiraStatusColorRule[] = DEFAULT_JIRA_STATUS_COLORS,
): JiraStatusPresentation {
  const normalized = normalizeStatus(status);
  const configured = rules.find(
    (rule) => normalizeStatus(rule.status) === normalized,
  );
  return presentations[configured?.color ?? fallbackColor(normalized)];
}
