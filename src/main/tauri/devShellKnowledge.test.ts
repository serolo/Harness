import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type {
  WikiHistoryEntry,
  WikiPageSummary,
  WikiProposal,
} from '@shared/knowledge';
import { openDbAtPath } from '../db/openAtPath';
import { ProjectSettingsRepo } from '../db/repos/projectSettings';
import * as basic from '../knowledge/basicSearch';
import { replay } from '../knowledge/basicSearchReplay';
import manifest from './devShellKnowledgePages.json';
import { AppError } from '../error';
import { DEV_SHELL_SETTINGS_FILES, DevShellSettings } from './devShellSettings';
import activity from './devShellKnowledgeActivity.json';
import {
  DevShellKnowledge,
  parseKnowledgeActivity,
  projectSnippet,
  type OfflineKnowledgeSettings,
} from './devShellKnowledge';

const project = { projectId: 'dev-project' };
const query = { ...project, query: 'queue cache' };
const page = { ...project, path: 'guides/cache.md' };
const activityReads = [
  ['knowledge:history', project],
  ['knowledge:listProposals', project],
] as const;
const reads = [
  ...activityReads,
  ['knowledge:config', project],
  ['knowledge:listPages', project],
  ['knowledge:getPage', page],
  ['knowledge:search', query],
] as const;

// Controlled response for adapter tests only. Native parity is exercised by the
// separate Rust Anything replay and packaged smoke.
const hits = [
  {
    index: 1,
    score: 2,
    snippet: [...Buffer.from('Queue jobs use a local cache.')],
  },
  {
    index: 0,
    score: 1,
    snippet: [...Buffer.from('Cache entries expire after one minute.')],
  },
  {
    index: 2,
    score: 1,
    snippet: [...Buffer.from('Retry failed queue jobs once.')],
  },
];

function policy(max_results = 12): OfflineKnowledgeSettings {
  return {
    enabled: true,
    search: { enabled: true, provider: 'basic', max_results },
  };
}

function reader(settings = policy()) {
  return {
    async withKnowledgeSettings<T>(
      read: (value: OfflineKnowledgeSettings) => T,
    ) {
      return read(settings);
    },
  };
}

const accept = 'knowledge:acceptProposal';
const reject = 'knowledge:rejectProposal';
const decision = { ...project, proposalId: activity.proposals[0].id };
const otherDecision = { ...project, proposalId: activity.proposals[1].id };

function decisions() {
  const rejected = new Map<string, WikiProposal>();
  return {
    emitChanged: vi.fn(),
    rejections: {
      close: vi.fn(),
      list: vi.fn((items: WikiProposal[]) =>
        items.map((item) => rejected.get(item.id) ?? item),
      ),
      reject: vi.fn(
        (items: WikiProposal[], id: string, reason?: string): WikiProposal => {
          if (rejected.has(id))
            throw new AppError('conflict', 'Already reviewed');
          const sample = items.find((item) => item.id === id);
          if (!sample) throw new AppError('invalid_input', 'Unknown proposal');
          const result: WikiProposal = {
            ...sample,
            status: 'rejected',
            reviewedAt: Date.now(),
            ...(reason ? { rejectionReason: reason } : {}),
          };
          rejected.set(id, result);
          return result;
        },
      ),
    },
  };
}

function approvalDecisions() {
  const scope = decisions();
  let committed: WikiProposal | undefined;
  const approve = vi.fn((items: WikiProposal[], id: string): WikiProposal => {
    if (committed) throw new AppError('conflict', 'Already decided');
    if (id !== items[0].id)
      throw new AppError('invalid_input', 'Invalid sample');
    committed = {
      ...structuredClone(items[0]),
      status: 'accepted',
      acceptedCommit: 'c23a000000000000000000000000000000000001',
      reviewedAt: items[0].createdAt + 1,
    };
    return structuredClone(committed);
  });
  scope.rejections.list.mockImplementation((items) =>
    structuredClone([committed ?? items[0], items[1]]),
  );
  return { ...scope, rejections: { ...scope.rejections, accept: approve } };
}

describe('disposable Knowledge approval authorization', () => {
  it('denies untrusted approval payloads and snapshots mutable selectors before authorization', async () => {
    const scope = approvalDecisions();
    const service = new DevShellKnowledge(
      {
        async withKnowledgeSettings(read) {
          await Promise.resolve();
          return read(policy());
        },
      },
      undefined,
      scope,
    );
    await expect(
      service.invoke(accept, decision, 'aux'),
    ).rejects.toBeInstanceOf(AppError);
    for (const invalid of [
      null,
      [],
      project,
      otherDecision,
      { ...decision, projectId: 'other' },
      ...['', '../sample-queue', 1, null, {}].map((proposalId) => ({
        ...project,
        proposalId,
      })),
      ...[
        'reason',
        'path',
        'content',
        'operations',
        'baseWikiCommit',
        'reviewedAt',
        'expectedHead',
        'fixtureKnowledgeApproval',
      ].map((key) => ({ ...decision, [key]: 'forged' })),
    ])
      await expect(
        service.invoke(accept, invalid, 'main'),
      ).rejects.toBeInstanceOf(AppError);
    expect(scope.rejections.accept).not.toHaveBeenCalled();
    expect(scope.emitChanged).not.toHaveBeenCalled();
    const request = { ...decision };
    const result = service.invoke(accept, request, 'main');
    request.proposalId = otherDecision.proposalId;
    await expect(result).resolves.toMatchObject({
      value: { id: decision.proposalId, status: 'accepted' },
    });
    expect(scope.emitChanged).toHaveBeenCalledOnce();
    // A failed addon does not prevent the approved page from being read.
    await expect(
      service.invoke('knowledge:search', query, 'main'),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      service.invoke(
        'knowledge:getPage',
        { ...project, path: 'guides/queue.md' },
        'main',
      ),
    ).resolves.toMatchObject({
      value: {
        body: 'Queue jobs refresh expired entries on the next request.',
      },
    });
  });

  it.each(['preimage', 'replacement', 'head'])(
    'rejects a substituted fixture %s before publication',
    async (fault) => {
      // Replace the module inputs in this isolated test only, never the source manifests.
      const pages = structuredClone(manifest);
      const fixture = structuredClone(activity);
      if (fault === 'preimage') pages[1][3] = 'Unexpected preimage.';
      if (fault === 'replacement')
        Object.assign(fixture.proposals[0].operations[0], {
          content: 'Unexpected replacement.',
        });
      if (fault === 'head') {
        const commit = 'd'.repeat(40);
        fixture.history[0].commit = commit;
        for (const proposal of fixture.proposals)
          proposal.baseWikiCommit = commit;
      }
      vi.resetModules();
      vi.doMock('./devShellKnowledgePages.json', () => ({ default: pages }));
      vi.doMock('./devShellKnowledgeActivity.json', () => ({
        default: fixture,
      }));
      try {
        const { DevShellKnowledge: Service } =
          await import('./devShellKnowledge');
        const scope = approvalDecisions();
        const service = new Service(reader(), undefined, scope);
        await expect(
          service.invoke(accept, decision, 'main'),
        ).rejects.toMatchObject({ code: 'conflict' });
        expect(scope.rejections.accept).not.toHaveBeenCalled();
        expect(scope.emitChanged).not.toHaveBeenCalled();
      } finally {
        vi.doUnmock('./devShellKnowledgePages.json');
        vi.doUnmock('./devShellKnowledgeActivity.json');
        vi.resetModules();
      }
    },
  );

  it('derives native batches, receipts, rank and snippets from the same canonical page set', async () => {
    const scope = approvalDecisions();
    const settings = policy();
    const native = vi.fn(replay);
    const service = new DevShellKnowledge(reader(settings), native, scope);
    const search = (phrase: string, limit?: number) =>
      service.invoke(
        'knowledge:search',
        { ...project, query: phrase, ...(limit ? { limit } : {}) },
        'main',
      );
    const pages = () => service.invoke('knowledge:listPages', project, 'main');
    const digest = (data: unknown) =>
      createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const baseline = structuredClone(manifest);
    const fresh = structuredClone(manifest);
    const newBody = 'Queue jobs refresh expired entries on the next request.';
    fresh[1][3] = newBody;
    const summaries = (await pages()) as { value: WikiPageSummary[] };
    await expect(search('local')).resolves.toMatchObject({
      revision: { status: 'pending_review' },
      value: { corpusDigest: digest(baseline), results: [{ pageId: 'queue' }] },
    });
    await expect(search('refresh')).resolves.toMatchObject({
      value: { results: [] },
    });
    await expect(search('queue cache', 1)).resolves.toMatchObject({
      value: { results: [{ pageId: 'queue', score: 2 }] },
    });
    settings.search.provider = 'none';
    const approved = (await service.invoke(accept, decision, 'main')) as {
      revision: { status: string; reviewedAt: number };
    };
    await expect(search('refresh')).resolves.toStrictEqual({
      disabled: true,
      results: [],
    });
    expect(native).toHaveBeenCalledTimes(3);
    const { revision } = approved;
    await expect(pages()).resolves.toStrictEqual({
      revision,
      value: summaries.value,
    });
    settings.search.provider = 'basic';
    await expect(search('local')).resolves.toStrictEqual({
      revision,
      value: { corpusDigest: digest(fresh), rustSearchCount: 4, results: [] },
    });
    await expect(search('refresh')).resolves.toMatchObject({
      revision,
      value: {
        corpusDigest: digest(fresh),
        results: [{ pageId: 'queue', snippet: newBody }],
      },
    });
    await expect(search('queue cache')).resolves.toMatchObject({
      revision,
      value: {
        results: [
          { pageId: 'cache', score: 1 },
          { pageId: 'queue', score: 1, snippet: newBody },
          { pageId: 'retry', score: 1 },
        ],
      },
    });
    await expect(search('queue cache', 1)).resolves.toMatchObject({
      revision,
      value: { results: [{ pageId: 'cache' }] },
    });
    for (const [, path, , body] of fresh) {
      await expect(
        service.invoke('knowledge:getPage', { ...project, path }, 'main'),
      ).resolves.toMatchObject({
        revision,
        value: { path, body, content: body },
      });
    }
    expect(manifest).toStrictEqual(baseline);
  });
});

describe('disposable Knowledge rejection authorization', () => {
  it('accepts only exact known IDs and a bounded, single-line UTF-8 reason', async () => {
    const scope = decisions();
    const service = new DevShellKnowledge(reader(), undefined, scope);
    await expect(
      new DevShellKnowledge(reader()).invoke(reject, decision, 'main'),
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      service.invoke(reject, decision, 'aux'),
    ).rejects.toBeInstanceOf(AppError);
    for (const invalid of [
      null,
      [],
      project,
      { ...decision, projectId: 'other' },
      { ...decision, path: 'external' },
      ...['', 'unknown', '../sample-queue', 1, null].map((proposalId) => ({
        ...project,
        proposalId,
      })),
      ...[
        null,
        3,
        [],
        {},
        '\0',
        'x\n',
        '\r',
        '\t',
        '\x7f',
        '\u0085',
        '\u2028',
        '\u2029',
        '\ud800',
        '\udfff',
        'é'.repeat(128) + 'x',
        ' ' + 'a'.repeat(256),
      ].map((reason) => ({ ...decision, reason })),
    ])
      await expect(
        service.invoke(reject, invalid, 'main'),
      ).rejects.toBeInstanceOf(AppError);
    for (const route of [
      'knowledge:acceptProposal',
      'knowledge:createProposal',
    ])
      await expect(
        service.invoke(route, decision, 'main'),
      ).rejects.toBeInstanceOf(AppError);
    expect(scope.rejections.reject).not.toHaveBeenCalled();
    expect(scope.emitChanged).not.toHaveBeenCalled();
    const reason = '😀'.repeat(64);
    await expect(
      service.invoke(reject, { ...decision, reason }, 'main'),
    ).resolves.toMatchObject({ status: 'rejected', rejectionReason: reason });
    await expect(
      service.invoke(reject, { ...otherDecision, reason: '     ' }, 'main'),
    ).resolves.not.toHaveProperty('rejectionReason');
    expect(scope.emitChanged).toHaveBeenCalledTimes(2);
  });
});

describe('disposable Knowledge authority and projection', () => {
  it('serves only ordered sample activity and isolates nested objects across reads', async () => {
    const service = new DevShellKnowledge(reader());
    // The same service must serve metadata even when Basic cannot load.
    await expect(
      service.invoke('knowledge:search', query, 'main'),
    ).rejects.toMatchObject({ code: 'conflict' });
    const history = (await service.invoke(
      'knowledge:history',
      project,
      'main',
    )) as WikiHistoryEntry[];
    const proposals = (await service.invoke(
      'knowledge:listProposals',
      project,
      'main',
    )) as WikiProposal[];
    const expected = structuredClone(activity);
    expect({ history, proposals }).toStrictEqual(expected);
    expect(history[0].timestamp).toBeGreaterThan(history[1].timestamp);
    expect(history[0].commit.slice(0, 7)).not.toBe(
      history[1].commit.slice(0, 7),
    );
    expect(proposals[0].createdAt).toBeGreaterThan(proposals[1].createdAt);
    for (const proposal of proposals)
      expect(proposal).toMatchObject({
        ...project,
        status: 'pending_review',
        baseWikiCommit: history[0].commit,
      });
    expect(proposals.flatMap((item) => item.operations)).toEqual([
      { op: 'update', path: 'guides/queue.md', content: expect.any(String) },
      { op: 'move', from: 'guides/retry.md', to: 'guides/retries.md' },
    ]);
    Reflect.set(history[0], 'subject', 'overwritten');
    Reflect.set(proposals[0].operations[0], 'content', 'overwritten');
    Reflect.set(proposals, 'length', 0);
    await expect(
      service.invoke('knowledge:history', project, 'main'),
    ).resolves.toStrictEqual(expected.history);
    await expect(
      service.invoke('knowledge:listProposals', project, 'main'),
    ).resolves.toStrictEqual(expected.proposals);
    await expect(
      service.invoke(
        'knowledge:getPage',
        { ...project, path: 'guides/retries.md' },
        'main',
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('rejects malformed history and proposal fixtures before projection', () => {
    const { history, proposals } = activity;
    const alterHistory = (fields: object) => ({
      proposals,
      history: [{ ...history[0], ...fields }, history[1]],
    });
    const alterProposal = (fields: object) => ({
      history,
      proposals: [{ ...proposals[0], ...fields }, proposals[1]],
    });
    expect(parseKnowledgeActivity(activity)).toStrictEqual(activity);
    for (const invalid of [
      null,
      { ...activity, extra: true },
      { history: [], proposals },
      { history, proposals: [proposals[0]] },
      { history: [...history].reverse(), proposals },
      { history, proposals: [...proposals].reverse() },
      alterHistory({ commit: history[1].commit }),
      alterHistory({ commit: 'g'.repeat(40) }),
      alterHistory({ timestamp: history[1].timestamp }),
      alterHistory({ timestamp: Number.MAX_SAFE_INTEGER }),
      alterHistory({ subject: 'https://example.invalid/' }),
      alterHistory({ author: 'x'.repeat(8193) }),
      alterProposal({ id: proposals[1].id }),
      alterProposal({ createdAt: proposals[1].createdAt }),
      alterProposal({ projectId: 'foreign' }),
      alterProposal({ baseWikiCommit: history[1].commit }),
      alterProposal({ status: 'accepted' }),
      alterProposal({ reviewedAt: 1 }),
      alterProposal({ operations: [] }),
      {
        history,
        proposals: [
          proposals[0],
          {
            ...proposals[1],
            operations: [
              { ...proposals[1].operations[0], to: '../outside.md' },
            ],
          },
        ],
      },
      ...[
        { path: '../queue.md' },
        { path: 'guides/unknown.md' },
        { content: null },
        { content: 'x'.repeat(8193) },
        { extra: 'private' },
      ].map((fields) =>
        alterProposal({
          operations: [{ ...proposals[0].operations[0], ...fields }],
        }),
      ),
    ]) {
      expect(() => parseKnowledgeActivity(invalid)).toThrow(
        expect.objectContaining({ code: 'conflict' }),
      );
    }
  });

  it('lists only canonical summaries and resolves a page by exact membership', async () => {
    const native = vi.fn(() => '[]');
    const service = new DevShellKnowledge(reader(), native);
    expect(
      await service.invoke('knowledge:config', project, 'main'),
    ).toMatchObject({
      enabled: true,
      storage: 'local',
      injectContext: false,
      extractAfterTurn: false,
      search: {
        enabled: true,
        provider: 'basic',
        rerank: false,
        maxResults: 12,
      },
    });
    const pages = (await service.invoke(
      'knowledge:listPages',
      project,
      'main',
    )) as WikiPageSummary[];
    expect(pages.map(({ path }) => path)).toEqual([
      'guides/cache.md',
      'guides/queue.md',
      'guides/retry.md',
    ]);
    for (const summary of pages) {
      expect(summary.status).toBe('canonical');
      for (const field of ['body', 'content', 'frontmatter', 'links'])
        expect(summary).not.toHaveProperty(field);
      const value = await service.invoke(
        'knowledge:getPage',
        { ...project, path: summary.path },
        'main',
      );
      expect(value).toMatchObject({
        ...summary,
        body: expect.any(String),
        content: expect.any(String),
      });
      expect(JSON.stringify(value)).not.toMatch(/(?:https?|file):/u);
      expect(Buffer.byteLength(JSON.stringify(value))).toBeLessThanOrEqual(
        8192,
      );
    }
    expect(native).not.toHaveBeenCalled();
  });

  it('rechecks the effective limit, keeps the candidate identity and counts only validated batches', async () => {
    const current = policy(1);
    const native = vi.fn((encoded: string) =>
      JSON.stringify(hits.slice(0, JSON.parse(encoded).limit)),
    );
    const service = new DevShellKnowledge(reader(current), native);
    const first = await service.invoke('knowledge:search', query, 'main');
    expect(first).toMatchObject({
      results: [
        {
          path: 'guides/queue.md',
          score: 2,
          snippet: 'Queue jobs use a local cache.',
        },
      ],
      rustSearchCount: 1,
      corpusDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    current.search.max_results = 2;
    native.mockReturnValueOnce('invalid');
    await expect(
      service.invoke('knowledge:search', query, 'main'),
    ).rejects.toBeInstanceOf(AppError);
    const second = await service.invoke('knowledge:search', query, 'main');
    expect(second).toMatchObject({
      results: [
        { path: 'guides/queue.md', score: 2 },
        { path: 'guides/cache.md', score: 1 },
      ],
      rustSearchCount: 2,
    });
    const third = await service.invoke(
      'knowledge:search',
      { ...query, limit: 100 },
      'main',
    );
    expect(third).toMatchObject({
      results: [
        { path: 'guides/queue.md' },
        { path: 'guides/cache.md' },
        { path: 'guides/retry.md' },
      ],
      rustSearchCount: 3,
    });
    expect(native.mock.calls.map(([batch]) => JSON.parse(batch).limit)).toEqual(
      [1, 2, 2, 100],
    );
  });

  it('accepts a 512-unit query and projects only lone surrogates as replacement characters', async () => {
    const service = new DevShellKnowledge(reader(), () => '[]');
    expect(
      await service.invoke(
        'knowledge:search',
        { ...project, query: '😀'.repeat(255) + 'xy', limit: 1 },
        'main',
      ),
    ).toMatchObject({ results: [] });
    expect(projectSnippet([0xde00, 0xd83d, 0xde00, 0x20, 0xd83d])).toBe(
      '�😀 �',
    );
  });

  it('rejects foreign owners, extra fields, unsafe selectors, unsupported routes and invalid UTF-16 limits before native search', async () => {
    const native = vi.fn(() => '[]');
    const service = new DevShellKnowledge(reader(), native);
    for (const [route, request] of reads) {
      await expect(
        service.invoke(route, request, 'aux'),
      ).rejects.toBeInstanceOf(AppError);
      for (const invalid of [
        null,
        [],
        {},
        { ...request, projectId: 'other' },
        { ...request, root: '/private/wiki' },
      ]) {
        await expect(
          service.invoke(route, invalid, 'main'),
        ).rejects.toBeInstanceOf(AppError);
      }
    }
    for (const path of [
      'guides/missing.md',
      'index.md',
      'guides/../guides/cache.md',
      '/guides/cache.md',
      'guides\\cache.md',
      'guides/cache.md\0',
      'guides/Cache.md',
      'https://example.invalid/cache.md',
    ]) {
      await expect(
        service.invoke('knowledge:getPage', { ...project, path }, 'main'),
      ).rejects.toBeInstanceOf(AppError);
    }
    for (const request of [
      { ...query, query: 1 },
      { ...query, query: '😀'.repeat(256) + 'x' },
      ...[null, 0, -1, 101, 0.5, '1'].map((limit) => ({ ...query, limit })),
    ])
      await expect(
        service.invoke('knowledge:search', request, 'main'),
      ).rejects.toBeInstanceOf(AppError);
    for (const name of [
      'initialize',
      'lint',
      'createProposal',
      'acceptProposal',
      'rejectProposal',
      'updateCatalog',
      'importZip',
      'changed',
    ]) {
      await expect(
        service.invoke('knowledge:' + name, project, 'main'),
      ).rejects.toBeInstanceOf(AppError);
    }
    expect(native).not.toHaveBeenCalled();
  });

  it('surfaces unavailable or malformed addon responses without reflecting diagnostics or substituting TypeScript', async () => {
    // No stage digest is defined in an ordinary, unbundled process.
    await expect(
      new DevShellKnowledge(reader()).invoke('knowledge:search', query, 'main'),
    ).rejects.toMatchObject({ code: 'conflict' });
    const service = new DevShellKnowledge(reader(policy(1)), () => {
      throw new Error('private-addon-diagnostic');
    });
    const failure = service.invoke('knowledge:search', query, 'main');
    await expect(failure).rejects.toBeInstanceOf(AppError);
    await expect(failure).rejects.not.toThrow('private-addon-diagnostic');
    const hit = hits[0];
    for (const result of [
      '',
      'null',
      '{"results":[]}',
      JSON.stringify(hits),
      ...[
        { index: 3 },
        { index: 0.5 },
        { score: 0 },
        { score: 3 },
        { score: 0.5 },
        { snippet: [65536] },
        { snippet: [-1] },
        { snippet: [...Buffer.from('foreign snippet')] },
        { snippet: Array(241).fill(65) },
        { extra: true },
      ].map((override) => JSON.stringify([{ ...hit, ...override }])),
    ]) {
      const malformed = new DevShellKnowledge(reader(policy(1)), () => result);
      await expect(
        malformed.invoke('knowledge:search', query, 'main'),
      ).rejects.toBeInstanceOf(AppError);
    }
    for (const result of [
      [hit, hit],
      [...hits].reverse(),
      [hit, hits[2], hits[1]],
    ]) {
      const malformed = new DevShellKnowledge(reader(), () =>
        JSON.stringify(result),
      );
      await expect(
        malformed.invoke('knowledge:search', query, 'main'),
      ).rejects.toBeInstanceOf(AppError);
    }
  });

  it.each([
    [true, true, 'basic'],
    [true, true, 'none'],
    [true, false, 'basic'],
    [true, false, 'none'],
    [false, true, 'basic'],
    [false, true, 'none'],
    [false, false, 'basic'],
    [false, false, 'none'],
  ] as const)(
    'enforces wiki %s, search %s, provider %s before batch preparation',
    async (enabled, search, provider) => {
      const active = enabled && search && provider === 'basic';
      const native = vi.fn(() => {
        if (!active) throw new Error('unexpected native search');
        return '[]';
      });
      const prepare = vi.spyOn(basic, 'prepareBasicSearch');
      try {
        const service = new DevShellKnowledge(
          reader({
            enabled,
            search: { enabled: search, provider, max_results: 7 },
          }),
          native,
        );
        await expect(
          service.invoke('knowledge:config', project, 'main'),
        ).resolves.toEqual({
          enabled,
          storage: 'local',
          proposalMode: 'review_required',
          injectContext: false,
          extractAfterTurn: false,
          search: { enabled: search, provider, maxResults: 7, rerank: false },
          format: { name: 'okf', version: '0.1' },
        });
        const list = service.invoke('knowledge:listPages', project, 'main');
        const get = service.invoke('knowledge:getPage', page, 'main');
        if (enabled) {
          await expect(list).resolves.toHaveLength(3);
          await expect(get).resolves.toMatchObject({ path: page.path });
        } else {
          await expect(list).rejects.toMatchObject({ code: 'conflict' });
          await expect(get).rejects.toMatchObject({ code: 'conflict' });
        }
        for (const [route, request] of activityReads) {
          const result = service.invoke(route, request, 'main');
          if (enabled) await expect(result).resolves.toHaveLength(2);
          else await expect(result).rejects.toMatchObject({ code: 'conflict' });
        }
        for (const request of [
          { ...query, limit: 101 },
          { ...query, query: '😀'.repeat(256) + 'x' },
        ]) {
          await expect(
            service.invoke('knowledge:search', request, 'main'),
          ).rejects.toMatchObject({ code: 'invalid_input' });
        }
        const scope = decisions();
        const writable = new DevShellKnowledge(
          reader({
            enabled,
            search: { enabled: search, provider, max_results: 7 },
          }),
          native,
          scope,
        );
        const write = writable.invoke(reject, decision, 'main');
        if (enabled)
          await expect(write).resolves.toMatchObject({ status: 'rejected' });
        else await expect(write).rejects.toMatchObject({ code: 'conflict' });
        expect(scope.rejections.reject).toHaveBeenCalledTimes(enabled ? 1 : 0);
        expect(scope.emitChanged).toHaveBeenCalledTimes(enabled ? 1 : 0);
        expect(prepare).not.toHaveBeenCalled();
        expect(native).not.toHaveBeenCalled();
        for (const [i, request] of [query, { ...query, limit: 1 }].entries()) {
          await expect(
            service.invoke('knowledge:search', request, 'main'),
          ).resolves.toEqual(
            active
              ? {
                  results: [],
                  rustSearchCount: i + 1,
                  corpusDigest: expect.stringMatching(/^[0-9a-f]{64}$/u),
                }
              : { disabled: true, results: [] },
          );
        }
        expect(prepare).toHaveBeenCalledTimes(active ? 2 : 0);
        expect(native).toHaveBeenCalledTimes(active ? 2 : 0);
      } finally {
        prepare.mockRestore();
      }
    },
  );

  it('rejects invalid effective policy even with wiki off or an explicit valid limit', async () => {
    const native = vi.fn(() => '[]');
    for (const invalid of [
      { ...policy(), enabled: 'false' },
      { ...policy(), search: null },
      ...[
        { enabled: 1 },
        { provider: 'qmd' },
        { max_results: 101 },
        { max_results: '12' },
      ].map((override) => ({
        enabled: false,
        search: { ...policy().search, ...override },
      })),
    ]) {
      const service = new DevShellKnowledge(
        reader(invalid as OfflineKnowledgeSettings),
        native,
      );
      for (const [route, request] of [
        ...reads,
        ['knowledge:search', { ...query, limit: 1 }] as const,
      ])
        await expect(
          service.invoke(route, request, 'main'),
        ).rejects.toMatchObject({ code: 'conflict' });
    }
    expect(native).not.toHaveBeenCalled();
  });

  it('orders reads with commits and denies every read after Settings issues or archival', async () => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), 'harness-knowledge-settings-')),
    );
    const database = openDbAtPath(join(root, 'app.db'));
    let settings: DevShellSettings | undefined;
    try {
      for (const name of DEV_SHELL_SETTINGS_FILES) {
        await writeFile(join(root, name), '', {
          mode: 0o600,
          flag: 'wx',
        });
      }
      await database
        .insertInto('projects')
        .values({
          id: project.projectId,
          name: 'Fixture',
          origin_url: '',
          default_branch: 'main',
          repo_path: join(root, 'unused'),
          created_at: 1,
          directory_name: 'dev-project',
          archived_at: null,
        })
        .execute();
      const options = {
        runtimeProfileRoot: root,
        database,
        emitChanged: vi.fn(),
      };
      const native = vi.fn((encoded: string) =>
        JSON.stringify(hits.slice(0, JSON.parse(encoded).limit)),
      );
      settings = await DevShellSettings.open(options);
      const ungranted = new DevShellKnowledge(settings, native);
      for (const [route, request] of reads) {
        await expect(
          ungranted.invoke(route, request, 'main'),
        ).rejects.toMatchObject({ code: 'conflict' });
      }
      await settings.close();
      settings = await DevShellSettings.open({
        ...options,
        fixtureKnowledge: true,
        generation: 1,
      });
      const service = new DevShellKnowledge(settings, native);
      const session = settings;
      const local = (keyPath: string, value: unknown) =>
        session.invoke(
          'settings:setProjectLayer',
          {
            ...project,
            layer: 'project-local',
            keyPath,
            value,
          },
          'main',
        );
      const search = () => service.invoke('knowledge:search', query, 'main');
      for (const [route, request] of activityReads) {
        const read = () => service.invoke(route, request, 'main');
        const events = options.emitChanged.mock.calls.length;
        await Promise.all([
          expect(read()).resolves.toHaveLength(2),
          local('knowledge.enabled', false),
          expect(read()).rejects.toMatchObject({ code: 'conflict' }),
          local('knowledge.enabled', true),
          expect(read()).resolves.toHaveLength(2),
        ]);
        expect(options.emitChanged).toHaveBeenCalledTimes(events + 2);
      }
      expect(native).not.toHaveBeenCalled();
      await expect(
        service.invoke('knowledge:config', project, 'main'),
      ).resolves.toMatchObject({
        enabled: true,
        injectContext: false,
        extractAfterTurn: false,
        search: { maxResults: 12, rerank: false },
      });
      await settings.invoke(
        'settings:setProject',
        { ...project, keyPath: 'knowledge.search.max_results', value: 1 },
        'main',
      );
      const [first, , disabled, , , restored] = await Promise.all([
        search(),
        local('knowledge.search.enabled', false),
        service.invoke('knowledge:search', { ...query, limit: 100 }, 'main'),
        local('knowledge.search.max_results', 2),
        local('knowledge.search.enabled', true),
        search(),
      ]);
      expect(first).toMatchObject({
        rustSearchCount: 1,
        results: [
          { path: 'guides/queue.md', snippet: 'Queue jobs use a local cache.' },
        ],
      });
      expect(disabled).toEqual({ disabled: true, results: [] });
      expect(restored).toMatchObject({
        rustSearchCount: 2,
        results: [
          { path: 'guides/queue.md', snippet: 'Queue jobs use a local cache.' },
          {
            path: 'guides/cache.md',
            snippet: 'Cache entries expire after one minute.',
          },
        ],
      });
      expect(
        native.mock.calls.map(([batch]) => JSON.parse(batch).limit),
      ).toEqual([1, 2]);
      native.mockClear();
      const scope = decisions();
      const writable = new DevShellKnowledge(settings, native, scope);
      const eventCount = options.emitChanged.mock.calls.length;
      await Promise.all([
        local('knowledge.enabled', false),
        expect(writable.invoke(reject, decision, 'main')).rejects.toMatchObject(
          { code: 'conflict' },
        ),
        local('knowledge.enabled', true),
        expect(
          writable.invoke(reject, decision, 'main'),
        ).resolves.toMatchObject({ status: 'rejected' }),
        expect(writable.invoke(reject, decision, 'main')).rejects.toMatchObject(
          { code: 'conflict' },
        ),
      ]);
      expect(options.emitChanged).toHaveBeenCalledTimes(eventCount + 2);
      expect(scope.emitChanged).toHaveBeenCalledOnce();
      const approvals = approvalDecisions();
      const review = new DevShellKnowledge(settings, native, approvals);
      const approve = () => review.invoke(accept, decision, 'main');
      await Promise.all([
        local('knowledge.enabled', false),
        expect(approve()).rejects.toMatchObject({ code: 'conflict' }),
        local('knowledge.enabled', true),
        expect(
          review.invoke('knowledge:history', project, 'main'),
        ).resolves.toMatchObject({ value: activity.history }),
        expect(approve()).resolves.toMatchObject({
          value: { status: 'accepted' },
        }),
        expect(
          review.invoke('knowledge:history', project, 'main'),
        ).resolves.toMatchObject({
          value: [{ subject: 'Clarify cache lifetime' }, ...activity.history],
        }),
        local('knowledge.enabled', false),
        expect(
          review.invoke('knowledge:history', project, 'main'),
        ).rejects.toMatchObject({ code: 'conflict' }),
        local('knowledge.enabled', true),
      ]);
      expect(approvals.emitChanged).toHaveBeenCalledOnce();
      const fresh = approvalDecisions();
      const attempt = () =>
        new DevShellKnowledge(session, native, fresh).invoke(
          accept,
          decision,
          'main',
        );
      const repo = new ProjectSettingsRepo(database);
      await repo.save(project.projectId, {
        knowledge: { enabled: true, search: { provider: 'qmd' } },
      });
      await expect(attempt()).rejects.toBeInstanceOf(AppError);
      for (const [route, request] of [
        ...reads,
        ['knowledge:search', { ...query, limit: 1 }] as const,
      ])
        await expect(
          service.invoke(route, request, 'main'),
        ).rejects.toMatchObject({ code: 'conflict' });
      await expect(
        writable.invoke(reject, otherDecision, 'main'),
      ).rejects.toMatchObject({ code: 'conflict' });
      await repo.save(project.projectId, { knowledge: { enabled: true } });
      await database
        .updateTable('projects')
        .set({ archived_at: 1 })
        .where('id', '=', project.projectId)
        .execute();
      for (const [route, request] of reads) {
        await expect(
          service.invoke(route, request, 'main'),
        ).rejects.toBeInstanceOf(AppError);
      }
      await expect(
        service.invoke('knowledge:search', { ...query, limit: 1 }, 'main'),
      ).rejects.toBeInstanceOf(AppError);
      await expect(
        writable.invoke(reject, otherDecision, 'main'),
      ).rejects.toBeInstanceOf(AppError);
      expect(
        scope.rejections.reject.mock.calls.every(
          ([, id]) => id === decision.proposalId,
        ),
      ).toBe(true);
      expect(scope.emitChanged).toHaveBeenCalledOnce();
      await expect(attempt()).rejects.toBeInstanceOf(AppError);
      expect(fresh.rejections.accept).not.toHaveBeenCalled();
      expect(fresh.emitChanged).not.toHaveBeenCalled();
      expect(native).not.toHaveBeenCalled();
    } finally {
      await settings?.close();
      await database.destroy();
      await rm(root, { recursive: true, force: true });
    }
  });
});
