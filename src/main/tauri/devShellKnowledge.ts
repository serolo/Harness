import { createHash } from 'node:crypto';
import {
  openSync,
  closeSync,
  constants,
  fstatSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type {
  KnowledgeConfig,
  WikiHistoryEntry,
  WikiPage,
  WikiPageSummary,
  WikiProposal,
  WikiSearchResult,
} from '@shared/knowledge';
import type { KnowledgeSettings } from '@shared/settings';
import { AppError } from '../error';
import { prepareBasicSearch, type BasicInput } from '../knowledge/basicSearch';
import activityManifest from './devShellKnowledgeActivity.json';
import manifest from './devShellKnowledgePages.json';
import {
  ACCEPTED_COMMIT,
  normalizeRejectionReason,
  type KnowledgeRejections,
} from './devShellKnowledgeRejections';

export const ACCEPT_PROPOSAL = 'knowledge:acceptProposal';
export const REJECT_PROPOSAL = 'knowledge:rejectProposal';

export const KNOWLEDGE_READS = new Set([
  'knowledge:config',
  'knowledge:listPages',
  'knowledge:search',
  'knowledge:getPage',
  'knowledge:history',
  'knowledge:listProposals',
]);
const invalid = () =>
  new AppError('invalid_input', 'Invalid disposable Knowledge request.');
const unavailable = () =>
  new AppError('conflict', 'Offline Knowledge search is unavailable.');
const denied = () =>
  new AppError('conflict', 'Disposable Knowledge is unavailable.');
const digest = (bytes: Buffer | string) =>
  createHash('sha256').update(bytes).digest('hex');

// Vite replaces this with the digest of this stage's native artifact, or an
// empty string in every ordinary stage. No path or digest comes from IPC.
declare const __KNOWLEDGE_ADDON_SHA256__: string;
let nativeReplay: ((input: string) => string) | undefined;
function searchNative(encoded: string): string {
  if (
    typeof __KNOWLEDGE_ADDON_SHA256__ === 'undefined' ||
    !__KNOWLEDGE_ADDON_SHA256__ ||
    process.version !== 'v22.12.0' ||
    process.platform !== 'darwin' ||
    process.arch !== 'arm64'
  )
    throw unavailable();
  const file = fileURLToPath(
    new URL('./basicsearchreplay_rs.node', import.meta.url),
  );
  const fd = openSync(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      realpathSync(file) !== file ||
      stat.size > 16 * 1024 * 1024 ||
      digest(readFileSync(fd)) !== __KNOWLEDGE_ADDON_SHA256__
    )
      throw unavailable();
    // macOS supports dlopen on /dev/fd. A concurrent stage replacement cannot
    // change the inode between verification and the first load.
    if (!nativeReplay) {
      const binding: { exports: { replay?: (input: string) => string } } = {
        exports: {},
      };
      process.dlopen(binding, '/dev/fd/' + fd);
      if (typeof binding.exports.replay !== 'function') throw unavailable();
      nativeReplay = binding.exports.replay;
    }
    return nativeReplay(encoded);
  } finally {
    closeSync(fd);
  }
}

// The activity fixture describes display data only. Pin each operation to its
// sample so a proposal can never introduce a caller-selected file or URL.
const label = z
  .string()
  .max(128)
  .regex(/^[A-Za-z][A-Za-z0-9 ,.-]*$/u);
const timestamp = z
  .number()
  .int()
  .min(1_000_000_000_000)
  .max(9_999_999_999_999);
const commit = z.string().regex(/^[a-f0-9]{40}$/u);
const historyEntry = z
  .object({ commit, subject: label, author: label, timestamp })
  .strict();
const proposal = z
  .object({
    projectId: z.literal('dev-project'),
    baseWikiCommit: commit,
    title: label,
    summary: label,
    status: z.literal('pending_review'),
    createdAt: timestamp,
  })
  .strict();
const activitySchema = z
  .object({
    history: z.tuple([historyEntry, historyEntry]),
    proposals: z.tuple([
      proposal.extend({
        id: z.literal('sample-queue'),
        operations: z.tuple([
          z
            .object({
              op: z.literal('update'),
              path: z.literal('guides/queue.md'),
              content: label,
            })
            .strict(),
        ]),
      }),
      proposal.extend({
        id: z.literal('sample-retry'),
        operations: z.tuple([
          z
            .object({
              op: z.literal('move'),
              from: z.literal('guides/retry.md'),
              to: z.literal('guides/retries.md'),
            })
            .strict(),
        ]),
      }),
    ]),
  })
  .strict();

export function parseKnowledgeActivity(value: unknown): {
  history: WikiHistoryEntry[];
  proposals: WikiProposal[];
} {
  const result = activitySchema.safeParse(value);
  if (!result.success) throw denied();
  const { history, proposals } = result.data;
  const [latest, previous] = history;
  if (
    latest.timestamp <= previous.timestamp ||
    latest.commit.slice(0, 7) === previous.commit.slice(0, 7) ||
    proposals[0].createdAt <= proposals[1].createdAt ||
    proposals.some(
      (item) =>
        item.baseWikiCommit !== latest.commit ||
        item.createdAt <= latest.timestamp,
    ) ||
    [history, proposals].some(
      (rows) => Buffer.byteLength(JSON.stringify(rows)) > 8 * 1024,
    )
  )
    throw denied();
  return result.data;
}

function corpus(): WikiPage[] {
  const paths = new Set<string>();
  if (!manifest.length || manifest.length > 32) throw unavailable();
  return manifest.map(([id, path, title, body]) => {
    const page: WikiPage = {
      id,
      path,
      title,
      type: 'Note',
      status: 'canonical',
      tags: [],
      content: body,
      body,
      frontmatter: {},
    };
    if (
      !/^[a-z][a-z0-9-]{0,31}$/.test(id) ||
      path !== 'guides/' + id + '.md' ||
      paths.has(path) ||
      !title ||
      title.length > 128 ||
      !body ||
      /[<>:]|\/\//u.test(title + body) ||
      Buffer.byteLength(JSON.stringify(page)) > 8192
    )
      throw unavailable();
    paths.add(path);
    Object.freeze(page.tags);
    Object.freeze(page.frontmatter);
    return Object.freeze(page);
  });
}

export function projectSnippet(units: number[]): string {
  // A UTF-8 roundtrip replaces only unmatched UTF-16 surrogates for serde_json.
  return Buffer.from(String.fromCharCode(...units), 'utf8').toString('utf8');
}

function projectResults(
  response: string,
  batch: BasicInput,
  pages: WikiPage[],
): WikiSearchResult[] {
  if (typeof response !== 'string' || response.length > 64 * 1024)
    throw unavailable();
  const hits: unknown = JSON.parse(response);
  if (!Array.isArray(hits) || hits.length > Math.min(batch.limit, pages.length))
    throw unavailable();
  const seen = new Set<number>();
  let lastScore = Infinity,
    lastTie = -1;
  return hits.map((hit) => {
    if (!hit || typeof hit !== 'object' || Object.keys(hit).length !== 3)
      throw unavailable();
    const { index, score, snippet } = hit;
    const page = pages[index];
    if (
      !Number.isInteger(index) ||
      !page ||
      seen.has(index) ||
      !Number.isInteger(score) ||
      score < 1 ||
      score > batch.tokens.length ||
      score > lastScore ||
      !Array.isArray(snippet) ||
      snippet.length > 240 ||
      snippet.some((n) => !Number.isInteger(n) || n < 0 || n > 65535)
    )
      throw unavailable();
    const { tie } = batch.candidates[index];
    if (score === lastScore && tie <= lastTie) throw unavailable();
    lastTie = tie;
    lastScore = score;
    seen.add(index);
    const text = projectSnippet(snippet);
    if (
      !page.body.replace(/\s+/g, ' ').includes(String.fromCharCode(...snippet))
    )
      throw unavailable();
    return {
      pageId: page.id,
      path: page.path,
      title: page.title,
      score,
      snippet: text,
      status: page.status,
    };
  });
}

function validLimit(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 100
  );
}

export type OfflineKnowledgeSettings = {
  enabled: boolean;
  search: Pick<
    KnowledgeSettings['search'],
    'enabled' | 'provider' | 'max_results'
  >;
};

interface SettingsReader {
  withKnowledgeSettings<T>(
    read: (value: OfflineKnowledgeSettings) => T,
  ): Promise<T>;
}

export class DevShellKnowledge {
  private readonly pages = Object.freeze(corpus());
  private readonly activity = parseKnowledgeActivity(activityManifest);
  private rustSearchCount = 0;
  constructor(
    private readonly settings: SettingsReader,
    private readonly replay: (input: string) => string = searchNative,
    private readonly decisions?: {
      rejections: KnowledgeRejections;
      emitChanged: () => void;
    },
  ) {}
  async invoke(route: string, request: unknown, owner: string) {
    if (
      owner !== 'main' ||
      (!KNOWLEDGE_READS.has(route) &&
        (route !== REJECT_PROPOSAL || !this.decisions) &&
        (route !== ACCEPT_PROPOSAL || !this.decisions?.rejections.accept)) ||
      !request ||
      typeof request !== 'object' ||
      Array.isArray(request)
    )
      throw invalid();
    const req = request as Record<string, unknown>;
    const fields = ['projectId'];
    if (route === ACCEPT_PROPOSAL) {
      fields.push('proposalId');
      if (req.proposalId !== 'sample-queue') throw invalid();
    }
    if (route === REJECT_PROPOSAL) {
      fields.push('proposalId');
      if (!this.activity.proposals.some((item) => item.id === req.proposalId))
        throw invalid();
      if (Object.hasOwn(req, 'reason')) fields.push('reason');
    }
    if (route === 'knowledge:getPage') fields.push('path');
    if (route === 'knowledge:search') {
      fields.push('query');
      if (typeof req.query !== 'string' || req.query.length > 512)
        throw invalid();
      if (Object.hasOwn(req, 'limit')) {
        if (!validLimit(req.limit)) throw invalid();
        fields.push('limit');
      }
    }
    if (
      req.projectId !== 'dev-project' ||
      Object.keys(req).length !== fields.length ||
      !fields.every((key) => Object.hasOwn(req, key))
    )
      throw invalid();
    // Snapshot the validated selector before waiting for the Settings queue.
    const selected =
      route === REJECT_PROPOSAL
        ? {
            proposalId: req.proposalId,
            reason: Object.hasOwn(req, 'reason')
              ? normalizeRejectionReason(req.reason)
              : undefined,
          }
        : { ...req };
    return this.settings.withKnowledgeSettings((settings) =>
      this.execute(route, selected, settings),
    );
  }

  // Only two page sets can exist. Compare the exact immutable seed and the
  // operation again inside the queue before publishing or projecting a review.
  private queueUpdate() {
    const { proposals, history } = this.activity;
    const proposal = proposals[0];
    const operation = proposal.operations[0];
    const page = this.pages[1];
    if (
      proposal.id !== 'sample-queue' ||
      proposal.projectId !== 'dev-project' ||
      proposal.baseWikiCommit !== history[0].commit ||
      history[0].commit !== 'a17cbea31ce1023a456789abcdef0123456789ab' ||
      proposal.operations.length !== 1 ||
      operation.op !== 'update' ||
      operation.path !== 'guides/queue.md' ||
      operation.content !==
        'Queue jobs refresh expired entries on the next request.' ||
      page?.id !== 'queue' ||
      page.path !== operation.path ||
      page.title !== 'Queue basics' ||
      page.body !== 'Queue jobs use a local cache.' ||
      page.content !== page.body
    )
      throw denied();
    return operation;
  }

  private execute(
    route: string,
    req: Record<string, unknown>,
    settings: OfflineKnowledgeSettings,
  ) {
    if (
      typeof settings?.enabled !== 'boolean' ||
      typeof settings.search?.enabled !== 'boolean' ||
      (settings.search.provider !== 'basic' &&
        settings.search.provider !== 'none') ||
      !validLimit(settings.search.max_results)
    )
      throw denied();
    const { enabled, search } = settings;
    const { provider, max_results: maxResults } = search;
    if (route === 'knowledge:config')
      return {
        enabled,
        storage: 'local',
        proposalMode: 'review_required',
        injectContext: false,
        extractAfterTurn: false,
        search: {
          enabled: search.enabled,
          provider,
          maxResults,
          rerank: false,
        },
        format: { name: 'okf', version: '0.1' },
      } satisfies KnowledgeConfig;

    // Config and disabled search carry no data from either wiki revision.
    if (
      route === 'knowledge:search' &&
      (!enabled || !search.enabled || provider === 'none')
    )
      return { disabled: true, results: [] };
    if (!enabled) throw denied();
    const store = this.decisions?.rejections;
    const update = store?.accept ? this.queueUpdate() : undefined;
    const seed = this.activity.proposals;
    let decision: WikiProposal | undefined;
    if (route === ACCEPT_PROPOSAL || route === REJECT_PROPOSAL) {
      if (!this.decisions || !store || typeof req.proposalId !== 'string')
        throw denied();
      decision =
        route === ACCEPT_PROPOSAL
          ? store.accept?.(seed, req.proposalId)
          : store.reject(
              seed,
              req.proposalId,
              typeof req.reason === 'string' ? req.reason : undefined,
            );
      if (!decision) throw denied();
      this.decisions.emitChanged();
      if (!update) return decision;
    }

    // Only approval mode needs a receipt. All derived data for a request
    // comes from a single snapshot, including the native batch and its hash.
    const rows = update ? store?.list(seed) : undefined;
    const queue = rows?.[0];
    const accepted = queue?.status === 'accepted';
    const project = <T>(value: T) =>
      queue
        ? {
            revision: {
              status: queue.status,
              ...(queue.reviewedAt !== undefined
                ? { reviewedAt: queue.reviewedAt }
                : {}),
            },
            value,
          }
        : value;
    if (decision) return project(decision);
    const pages = this.pages.map((page) =>
      accepted && update && page.path === update.path
        ? { ...page, body: update.content, content: update.content }
        : page,
    );
    switch (route) {
      case 'knowledge:history': {
        const history = structuredClone(this.activity.history);
        if (accepted && queue.reviewedAt !== undefined)
          history.unshift({
            commit: ACCEPTED_COMMIT,
            author: 'Sample Reviewer',
            subject: 'Clarify cache lifetime',
            timestamp: queue.reviewedAt,
          });
        return project(history);
      }
      case 'knowledge:listProposals':
        return project(rows ?? store?.list(seed) ?? structuredClone(seed));
      case 'knowledge:listPages':
        return project(
          pages.map(
            ({ id, path, title, type, status, tags }): WikiPageSummary => ({
              id,
              path,
              title,
              type,
              status,
              tags,
            }),
          ),
        );
      case 'knowledge:getPage': {
        const page = pages.find((p) => p.path === req.path);
        if (!page) throw invalid();
        return project(page);
      }
      case 'knowledge:search': {
        const batch = prepareBasicSearch(
          req.query as string,
          pages,
          validLimit(req.limit) ? req.limit : maxResults,
        );
        try {
          const results = projectResults(
            this.replay(JSON.stringify(batch)),
            batch,
            pages,
          );
          return project({
            results,
            rustSearchCount: ++this.rustSearchCount,
            corpusDigest: digest(
              JSON.stringify(
                pages.map(({ id, path, title, body }) => [
                  id,
                  path,
                  title,
                  body,
                ]),
              ),
            ),
          });
        } catch {
          throw unavailable();
        }
      }
      default:
        throw invalid();
    }
  }
}
