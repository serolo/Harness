import { describe, it, expect, vi } from 'vitest';
import { DevShellOfflineGithub } from './devShellOfflineGithub';
import type { DevShellWorkspaceReview } from './devShellWorkspaceReview';

const prs = 'github:listPrs';
const issues = 'github:listIssues';
const status = 'github:getWorkspacePr';
const project = { projectId: 'dev-project' };
const workspace = { workspaceId: 'dev-workspace' };
const wrap = (arg: unknown = project, ticket = 1, feed = 1) => ({
  arg,
  ticket,
  feed,
});
function launch(
  withVerifiedWorkspace: DevShellWorkspaceReview['withVerifiedWorkspace'] = (
    use,
  ) => use(),
) {
  return new DevShellOfflineGithub({ withVerifiedWorkspace });
}

describe('ordinary offline GitHub preview', () => {
  it('projects ordered, independent lists with no embedded PRs in issues', async () => {
    const service = launch();
    const updatedAt = '2026-01-01T00:00:00Z';
    const expected = [
      {
        number: 12,
        title: 'Improve offline search',
        author: 'maple',
        url: 'https://example.invalid/pull/12',
        updatedAt,
      },
      {
        number: 123,
        title: 'Update keyboard shortcuts',
        url: 'https://example.invalid/pull/123',
        updatedAt,
      },
    ];
    const first = await service.request(prs, wrap());
    expect(first).toStrictEqual(expected);
    const next = await service.request(prs, wrap(project, 2));
    expect(next).toStrictEqual(expected);
    expect(next).not.toBe(first);
    expect(await service.request(issues, wrap())).toStrictEqual([
      {
        number: 21,
        title: 'Restore filter focus',
        state: 'open',
        url: 'https://example.invalid/issues/21',
        updatedAt,
      },
      {
        number: 214,
        title: 'Document search tips',
        state: 'open',
        url: 'https://example.invalid/issues/214',
        updatedAt,
      },
    ]);
    expect(await service.request(status, wrap(workspace))).toStrictEqual({
      disconnected: true,
    });
    await service.close();
  });

  it('rejects untrusted routes, identifiers and envelopes before verifying a checkout', async () => {
    const touch = vi.fn();
    const service = launch((use) => {
      touch();
      return use();
    });
    const deliver = vi.fn();
    for (const route of [
      'github:getPrWorkspace',
      'github:getPrActivityPage',
      'github:findOpenPr',
      'github:listWorkspacePrs',
      'github:connectGhCli',
      'github:accounts',
      '__proto__',
    ]) {
      await expect(
        service.request(route, wrap(), deliver),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    }
    for (const payload of [
      null,
      project,
      wrap(null),
      wrap(workspace),
      wrap({ ...project, repo: 'other' }),
      wrap({ projectId: 'other' }),
      { ...wrap(), generation: 1 },
      ...[-1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1].flatMap((n) => [
        wrap(project, n),
        wrap(project, 1, n),
      ]),
    ]) {
      await expect(
        service.request(prs, payload, deliver),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    }
    await expect(
      service.request(status, wrap(), deliver),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    expect(touch).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
    await service.close();
  });

  it.each(['newer read', 'new feed', 'close'])(
    'withholds stale delivery after %s while unrelated reads remain independent',
    async (action) => {
      let resume!: () => void;
      const wait = new Promise<void>((r) => {
        resume = r;
      });
      let first = true;
      const service = launch(async (use) => {
        const block = first;
        first = false;
        const value = await use();
        if (block) await wait;
        return value;
      });
      const deliver = vi.fn();
      const pending = service.request(prs, wrap(), deliver);
      await expect(service.request(issues, wrap())).resolves.toHaveLength(2);
      expect(deliver).not.toHaveBeenCalled();
      if (action === 'newer read') await service.request(prs, wrap(project, 2));
      if (action === 'new feed')
        await service.request(status, wrap(workspace, 3, 2));
      const closing = action === 'close' ? service.close() : undefined;
      resume();
      await expect(pending).rejects.toMatchObject({ code: 'conflict' });
      await closing;
      await expect(service.request(prs, wrap(), deliver)).rejects.toMatchObject(
        { code: 'conflict' },
      );
      await service.close();
      expect(deliver).not.toHaveBeenCalled();
    },
  );

  it('denies delivery when the final checkout check fails without exposing private details', async () => {
    const service = launch(async (use) => {
      await use();
      throw new Error('private-checkout-canary');
    });
    const deliver = vi.fn();
    const pending = service.request(status, wrap(workspace), deliver);
    await expect(pending).rejects.toMatchObject({ code: 'conflict' });
    await expect(pending).rejects.not.toThrow('private-checkout-canary');
    expect(deliver).not.toHaveBeenCalled();
    await service.close();
  });
});
