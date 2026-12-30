import { describe, expect, it } from 'vitest';

import { jiraStatusPresentation } from './statusPresentation';

describe('jiraStatusPresentation', () => {
  it.each([
    ['To Do', 'gray'],
    ['Ready For QA', 'orange'],
    ['On QA', 'teal'],
  ] as const)(
    'keeps the default workflow colors distinct for %s',
    (status, color) => {
      expect(jiraStatusPresentation(status).color).toBe(color);
    },
  );

  it('uses a repository mapping before the lifecycle fallback', () => {
    expect(
      jiraStatusPresentation('ux REVIEW', [
        { status: 'UX Review', color: 'pink' },
      ]),
    ).toMatchObject({
      color: 'pink',
      iconClass: 'text-jira-pink',
      badgeClass: 'bg-jira-pink-muted text-jira-pink',
    });
  });

  it('falls back safely for a workflow status that is not configured', () => {
    expect(jiraStatusPresentation('Awaiting customer', []).color).toBe('gray');
    expect(jiraStatusPresentation('Security review', []).color).toBe('purple');
  });
});
