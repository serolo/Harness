import { describe, expect, it, vi, beforeEach } from 'vitest';
import { preflightBatchCheckout } from './batchCheckout';

const git = vi.hoisted(() => vi.fn());
vi.mock('../git', () => ({
  gitExeca: git,
  withLocalGit: (fn: () => unknown) => fn(),
}));

describe('offline Git capability negotiation', () => {
  const sha = 'a'.repeat(40);
  beforeEach(() => {
    git.mockReset();
  });

  it.each([true, false])(
    'uses the supported inspection flags (modern Git %s)',
    async (modern) => {
      if (modern) git.mockResolvedValueOnce({ stdout: 'git version 2.50' });
      else
        git.mockRejectedValueOnce(
          Object.assign(new Error('unknown option'), { exitCode: 129 }),
        );
      git
        .mockResolvedValueOnce({ stdout: sha })
        .mockResolvedValueOnce({ stdout: '' });
      await expect(preflightBatchCheckout('/repo', 'main')).resolves.toBe(sha);
      expect(git.mock.calls.map(([args]) => args)).toEqual([
        ['--no-lazy-fetch', '--version'],
        [
          ...(modern ? ['--no-lazy-fetch'] : []),
          '-C',
          '/repo',
          'rev-parse',
          '--verify',
          '--end-of-options',
          'main^{commit}',
        ],
        [
          ...(modern ? ['--no-lazy-fetch'] : []),
          '-C',
          '/repo',
          'ls-tree',
          sha,
          '--',
          '.codex',
        ],
      ]);
    },
  );

  it('never retries repository failures without the modern flag', async () => {
    git
      .mockResolvedValueOnce({ stdout: 'git version 2.50' })
      .mockRejectedValueOnce(
        Object.assign(new Error('private'), { exitCode: 129 }),
      );
    await expect(preflightBatchCheckout('/repo', 'main')).rejects.toThrow(
      'checkout_unverified',
    );
    expect(git).toHaveBeenCalledTimes(2);
  });

  it('fails closed when the capability probe times out', async () => {
    git.mockRejectedValueOnce(new Error('timeout'));
    await expect(preflightBatchCheckout('/repo', 'main')).rejects.toThrow(
      'checkout_unverified',
    );
    expect(git).toHaveBeenCalledOnce();
  });
});
