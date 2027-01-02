import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decideApproval, isGrantActive } from './grantPolicy';

const now = Date.UTC(2026, 0, 1);
const grant = {
  expiresAt: now + 60000,
  projectIds: ['p'],
  scopes: [
    'metadata',
    'register',
    'workspace',
    'setup',
    'archive',
    'chat',
    'submit',
    'orchestrate',
  ],
} as const;
const target = { projectId: 'p' };
const custom = {
  version: 1,
  mode: 'custom',
  actions: [
    'chat.create',
    'workspace.create',
    'workspace.archive',
    'project.clone',
  ],
} as const;
const unattended = { ...custom, mode: 'unattended' } as const;

describe('Desktop approval decisions', () => {
  it('never auto-approves existing checkout Setup', () => {
    const trusted = { ...custom, actions: ['workspace.setup'] as const };
    expect(
      decideApproval(
        { ...grant, policy: trusted },
        'workspace.setup',
        target,
        now,
      ),
    ).toBe('ask');
    expect(
      decideApproval(
        { ...grant, policy: { ...trusted, mode: 'unattended' } },
        'workspace.setup',
        target,
        now,
      ),
    ).toBe('deny');
    expect(
      decideApproval(grant, 'workspace.setup', { projectId: 'other' }, now),
    ).toBe('deny');
  });
  it('keeps legacy and explicit ask keys interactive for writes only', () => {
    for (const key of [
      grant,
      { ...grant, policy: { version: 1, mode: 'ask', actions: [] } as const },
    ]) {
      expect(decideApproval(key, 'project.list', {}, now)).toBe('read');
      expect(decideApproval(key, 'chat.create', target, now)).toBe('ask');
    }
  });
  it.each([
    [custom, 'ask'],
    [unattended, 'deny'],
  ] as const)(
    'uses the reviewed action snapshot for %j',
    (policy, unreviewed) => {
      const key = { ...grant, policy };
      expect(decideApproval(key, 'chat.create', target, now)).toBe('allow');
      expect(decideApproval(key, 'chat.rename', target, now)).toBe(unreviewed);
      expect(decideApproval(key, 'chat.send', target, now)).toBe(unreviewed);
      expect(decideApproval(key, 'chat.get', target, now)).toBe('read');
      expect(decideApproval(key, 'chat.future', target, now)).toBe('deny');
      expect(decideApproval(key, 'chat.create', {}, now)).toBe('deny');
      expect(
        decideApproval(key, 'chat.create', { projectId: 'other' }, now),
      ).toBe('deny');
      expect(
        decideApproval({ ...key, scopes: [] }, 'chat.create', target, now),
      ).toBe('deny');
      expect(decideApproval(key, 'chat.create', target, key.expiresAt)).toBe(
        'deny',
      );
      expect(
        decideApproval(key, 'workspace.create', { ...target, setup: [] }, now),
      ).toBe('allow');
      expect(decideApproval(key, 'workspace.create', target, now)).toBe(
        unreviewed,
      );
      expect(
        decideApproval(
          key,
          'workspace.create',
          { ...target, setup: ['script'] },
          now,
        ),
      ).toBe(unreviewed);
      expect(
        decideApproval(
          key,
          'workspace.archive',
          { ...target, archiveScript: false },
          now,
        ),
      ).toBe('allow');
      expect(
        decideApproval(
          key,
          'workspace.archive',
          { ...target, archiveScript: true },
          now,
        ),
      ).toBe(unreviewed);
      expect(decideApproval(key, 'project.clone', {}, now)).toBe(unreviewed);
    },
  );
  it('recognizes explicitly approved scripts and project expansion only for reviewed methods', () => {
    const key = {
      ...grant,
      policy: {
        ...unattended,
        actions: [
          ...unattended.actions,
          'workspace.setup',
          'project.expand',
        ] as const,
      },
    };
    expect(
      decideApproval(
        key,
        'workspace.create',
        { ...target, setup: ['script'] },
        now,
      ),
    ).toBe('allow');
    expect(
      decideApproval(
        key,
        'workspace.archive',
        { ...target, archiveScript: true },
        now,
      ),
    ).toBe('allow');
    expect(decideApproval(key, 'project.clone', {}, now)).toBe('allow');
    expect(decideApproval(key, 'project.add', {}, now)).toBe('deny');
  });
  it.each(['run.start', 'run.resume', 'run.retry'] as const)(
    'checks every project and nested effect for %s',
    (method) => {
      const actions = [
        method,
        'workspace.create',
        'chat.create',
        'chat.send',
      ] as const;
      const key = { ...grant, policy: { ...unattended, actions } };
      expect(decideApproval(key, method, { projectIds: ['p'] }, now)).toBe(
        'allow',
      );
      expect(
        decideApproval(key, method, { projectIds: ['p', 'other'] }, now),
      ).toBe('deny');
      expect(decideApproval(key, method, { projectIds: [] }, now)).toBe('deny');
      for (const missing of actions) {
        const policy = {
          ...unattended,
          actions: actions.filter((a) => a !== missing),
        };
        expect(
          decideApproval(
            { ...grant, policy },
            method,
            { projectIds: ['p'] },
            now,
          ),
        ).toBe('deny');
      }
    },
  );
});
describe('grant lifetime', () => {
  it('uses an exclusive deadline unless the grant is explicitly indefinite', () => {
    expect(isGrantActive(grant, grant.expiresAt - 1)).toBe(true);
    expect(isGrantActive(grant, grant.expiresAt)).toBe(false);
    expect(
      isGrantActive({ ...grant, lifetime: 'finite' }, grant.expiresAt + 1),
    ).toBe(false);
    expect(
      isGrantActive(
        { ...grant, lifetime: 'until-revoked' },
        grant.expiresAt + 1,
      ),
    ).toBe(true);
  });
});

// These are host decisions after resolving effects, never client-supplied grants.
const vectors: {
  name: string;
  grant: Parameters<typeof decideApproval>[0];
  method: string;
  effects: Parameters<typeof decideApproval>[2];
  now: number;
  expected: ReturnType<typeof decideApproval>;
}[] = JSON.parse(
  readFileSync('contracts/control/v1/approval-decisions.json', 'utf8'),
);

it.each(vectors)(
  'shared approval contract — $name',
  ({ grant, method, effects, now, expected }) => {
    expect(decideApproval(grant, method, effects, now)).toBe(expected);
  },
);
