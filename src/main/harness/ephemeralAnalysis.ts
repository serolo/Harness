// Ephemeral model analysis for local usage-coach explanations.
//
// This is deliberately separate from HarnessSupervisor: a coach explanation is not a
// user turn and must never create chat, billing, observability, knowledge, delegation,
// or post-turn records. Providers are fail-closed. None are registered by default;
// an adapter may opt in only after a focused argv/config contract proves that the
// provider cannot use tools, read a user workspace, resume a session, or load MCP.

import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { HarnessId } from '@shared/harness';
import { MODEL_PATTERN } from '@shared/tasks';

const ANALYSIS_CONTRACT_VERSION = 1 as const;
const DEFAULT_TIMEOUT_MS = 45_000;
const MAX_TIMEOUT_MS = 120_000;
const DEFAULT_OUTPUT_BYTES = 16 * 1024;
const MAX_OUTPUT_BYTES = 64 * 1024;
const MAX_EVIDENCE_ITEMS = 24;
const MAX_SUMMARY_CHARS = 600;
const MAX_CAVEAT_CHARS = 240;
const MAX_PROMPT_CHARS = 32 * 1024;
const PROVIDER_TERMINATION_GRACE_MS = 500;

const IDENTIFIER_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const FINGERPRINT_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const PUBLIC_COPY_PATTERN = /^[\p{L}\p{N}\s.,;:!?%$()'"+&–—-]+$/u;
const UNSAFE_PUBLIC_COPY =
  /(?:https?:\/\/|file:\/\/|[A-Za-z]:\\|\/(?:Users|home|tmp|private|var|Volumes|opt)\/|<\/?[A-Za-z]|\b(?:authorization|api[_-]?key|password|secret|bearer)\b)/i;
const CATEGORIES: readonly EphemeralAnalysisCategory[] = [
  'model',
  'knowledge',
  'delegation',
  'context',
  'skills',
  'data_trust',
];
const CONFIDENCES: readonly EphemeralAnalysisConfidence[] = [
  'low',
  'medium',
  'high',
];
const EVIDENCE_CLASSES: readonly EphemeralAnalysisEvidenceClass[] = [
  'measured',
  'estimated',
  'partial',
  'unavailable',
];
const UNITS: readonly EphemeralAnalysisUnit[] = [
  'count',
  'percent',
  'tokens',
  'milliseconds',
  'usd',
];

export type EphemeralAnalysisConfidence = 'low' | 'medium' | 'high';
export type EphemeralAnalysisCategory =
  'model' | 'knowledge' | 'delegation' | 'context' | 'skills' | 'data_trust';
export type EphemeralAnalysisEvidenceClass =
  'measured' | 'estimated' | 'partial' | 'unavailable';
export type EphemeralAnalysisUnit =
  'count' | 'percent' | 'tokens' | 'milliseconds' | 'usd';

export interface EphemeralAnalysisEvidenceItem {
  metricId: string;
  value: number | null;
  unit: EphemeralAnalysisUnit;
  evidenceClass: EphemeralAnalysisEvidenceClass;
  observedSamples: number;
  eligibleSamples: number;
  coverage: number | null;
}

export interface EphemeralAnalysisRequest {
  provider: HarnessId;
  model?: string;
  recommendation: {
    fingerprint: string;
    ruleId: string;
    category: EphemeralAnalysisCategory;
    confidence: EphemeralAnalysisConfidence;
    headline: string;
    action: string;
    limitation: string;
    evidence: readonly EphemeralAnalysisEvidenceItem[];
  };
}

export interface EphemeralAnalysisUsage {
  inputTokens?: number;
  outputTokens?: number;
  model?: string;
}

export type EphemeralAnalysisProviderEvent =
  | { kind: 'text'; delta: string }
  | { kind: 'usage'; usage: EphemeralAnalysisUsage }
  | {
      kind: 'tool' | 'file' | 'question' | 'permission' | 'session';
    };

/**
 * Proof attached only by an adapter whose current provider contract has a focused
 * no-tools test. An empty cwd or read-only mode alone does not satisfy this proof.
 */
export interface EphemeralAnalysisIsolationProof {
  contract: 'provider-native-no-tools-v1';
  noTools: true;
  noWorkspaceAccess: true;
  noPersistentSession: true;
  noMcp: true;
}

export interface EphemeralAnalysisProvider {
  readonly id: HarnessId;
  readonly isolation: EphemeralAnalysisIsolationProof;
  run(input: {
    cwd: string;
    prompt: string;
    model?: string;
    signal: AbortSignal;
    onEvent: (event: EphemeralAnalysisProviderEvent) => void;
  }): Promise<void>;
}

export type EphemeralAnalysisResult =
  | {
      status: 'succeeded';
      summary: string;
      caveat: string;
      usage?: EphemeralAnalysisUsage;
    }
  | {
      status:
        | 'unavailable'
        | 'invalid_request'
        | 'failed'
        | 'timed_out'
        | 'cancelled'
        | 'unsafe_response';
      reason:
        | 'provider_not_proven'
        | 'invalid_envelope'
        | 'provider_failure'
        | 'timeout'
        | 'cancelled'
        | 'forbidden_provider_event'
        | 'output_too_large'
        | 'invalid_output';
    };

export interface EphemeralAnalysisOptions {
  timeoutMs?: number;
  maxOutputBytes?: number;
}

interface ActiveAnalysis {
  controller: AbortController;
  settled: Promise<void>;
  resolveSettled: () => void;
}

type StopReason = 'timed_out' | 'cancelled' | 'unsafe_response';

/**
 * Runs a fixed, content-free explanation through a provider with proven native
 * no-tools isolation. This service has no recorder, observability, or billing hooks.
 */
export class EphemeralAnalysisService {
  private readonly providers = new Map<HarnessId, EphemeralAnalysisProvider>();
  private readonly active = new Map<string, ActiveAnalysis>();
  private readonly timeoutMs: number;
  private readonly maxOutputBytes: number;
  private shuttingDown = false;

  constructor(
    providers: readonly EphemeralAnalysisProvider[] = [],
    options: EphemeralAnalysisOptions = {},
  ) {
    this.timeoutMs = boundedInteger(
      options.timeoutMs,
      DEFAULT_TIMEOUT_MS,
      10,
      MAX_TIMEOUT_MS,
    );
    this.maxOutputBytes = boundedInteger(
      options.maxOutputBytes,
      DEFAULT_OUTPUT_BYTES,
      64,
      MAX_OUTPUT_BYTES,
    );
    for (const provider of providers) {
      if (hasIsolationProof(provider.isolation)) {
        this.providers.set(provider.id, provider);
      }
    }
  }

  isAvailable(provider: HarnessId): boolean {
    return !this.shuttingDown && this.providers.has(provider);
  }

  async analyze(
    request: EphemeralAnalysisRequest,
    options: { signal?: AbortSignal } = {},
  ): Promise<EphemeralAnalysisResult> {
    if (this.shuttingDown || !this.providers.has(request.provider)) {
      return { status: 'unavailable', reason: 'provider_not_proven' };
    }
    if (options.signal?.aborted) {
      return { status: 'cancelled', reason: 'cancelled' };
    }

    const envelope = validateEnvelope(request);
    if (envelope === null) {
      return { status: 'invalid_request', reason: 'invalid_envelope' };
    }
    const prompt = buildPrompt(envelope);
    if (prompt.length > MAX_PROMPT_CHARS) {
      return { status: 'invalid_request', reason: 'invalid_envelope' };
    }

    const provider = this.providers.get(request.provider);
    if (!provider) {
      return { status: 'unavailable', reason: 'provider_not_proven' };
    }

    const runId = randomUUID();
    const controller = new AbortController();
    let resolveSettled = (): void => {};
    const settled = new Promise<void>((resolve) => {
      resolveSettled = resolve;
    });
    this.active.set(runId, { controller, settled, resolveSettled });

    let directory: string | undefined;
    let timeout: NodeJS.Timeout | undefined;
    let stopReason: StopReason | undefined;
    let output = '';
    let outputBytes = 0;
    let outputExceeded = false;
    let usage: EphemeralAnalysisUsage | undefined;
    let providerRun: Promise<'completed' | 'failed'> | undefined;
    let providerSettled = false;

    controller.signal.addEventListener(
      'abort',
      () => {
        stopReason ??= 'cancelled';
      },
      { once: true },
    );

    const stop = (reason: StopReason): void => {
      if (stopReason) return;
      stopReason = reason;
      controller.abort();
    };
    const onExternalAbort = (): void => stop('cancelled');
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      directory = await mkdtemp(join(tmpdir(), 'harness-coach-analysis-'));
      await chmod(directory, 0o700);
      if (controller.signal.aborted) {
        return { status: 'cancelled', reason: 'cancelled' };
      }
      timeout = setTimeout(() => stop('timed_out'), this.timeoutMs);
      timeout.unref();

      providerRun = provider
        .run({
          cwd: directory,
          prompt,
          ...(request.model ? { model: request.model } : {}),
          signal: controller.signal,
          onEvent: (event) => {
            if (event.kind === 'text') {
              const chunkBytes = Buffer.byteLength(event.delta, 'utf8');
              if (outputBytes + chunkBytes > this.maxOutputBytes) {
                outputExceeded = true;
                stop('unsafe_response');
                return;
              }
              outputBytes += chunkBytes;
              output += event.delta;
              return;
            }
            if (event.kind === 'usage') {
              usage = safeUsage(event.usage);
              return;
            }
            stop('unsafe_response');
          },
        })
        .then(
          () => 'completed' as const,
          () => 'failed' as const,
        )
        .then((outcome) => {
          providerSettled = true;
          return outcome;
        });
      const stopped = new Promise<'stopped'>((resolve) => {
        if (controller.signal.aborted) {
          resolve('stopped');
          return;
        }
        controller.signal.addEventListener('abort', () => resolve('stopped'), {
          once: true,
        });
      });

      const outcome = await Promise.race([providerRun, stopped]);
      if (outcome === 'failed' && !stopReason) {
        return { status: 'failed', reason: 'provider_failure' };
      }
      if (stopReason === 'timed_out') {
        return { status: 'timed_out', reason: 'timeout' };
      }
      if (stopReason === 'cancelled') {
        return { status: 'cancelled', reason: 'cancelled' };
      }
      if (stopReason === 'unsafe_response') {
        return {
          status: 'unsafe_response',
          reason: outputExceeded
            ? 'output_too_large'
            : 'forbidden_provider_event',
        };
      }

      const parsed = parseResponse(output);
      if (!parsed) {
        return { status: 'unsafe_response', reason: 'invalid_output' };
      }
      return {
        status: 'succeeded',
        ...parsed,
        ...(usage ? { usage } : {}),
      };
    } catch {
      if (stopReason === 'cancelled') {
        return { status: 'cancelled', reason: 'cancelled' };
      }
      if (stopReason === 'timed_out') {
        return { status: 'timed_out', reason: 'timeout' };
      }
      return { status: 'failed', reason: 'provider_failure' };
    } finally {
      if (timeout) clearTimeout(timeout);
      options.signal?.removeEventListener('abort', onExternalAbort);
      controller.abort();
      const finalize = async (): Promise<void> => {
        if (directory) {
          await rm(directory, { recursive: true, force: true }).catch(() => {});
        }
        const active = this.active.get(runId);
        this.active.delete(runId);
        active?.resolveSettled();
      };
      if (providerRun !== undefined && !providerSettled) {
        const terminated = await settlesWithin(
          providerRun,
          PROVIDER_TERMINATION_GRACE_MS,
        );
        if (terminated) {
          await finalize();
        } else {
          // The provider ignored abort. Return the fail-closed result after the
          // grace period, but retain its active record and private cwd until its
          // process promise actually ends so shutdown/cleanup never races it.
          void providerRun.then(finalize, finalize);
        }
      } else {
        await finalize();
      }
    }
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    const runs = [...this.active.values()];
    for (const run of runs) run.controller.abort();
    await settlesWithin(
      Promise.allSettled(runs.map((run) => run.settled)),
      PROVIDER_TERMINATION_GRACE_MS,
    );
  }
}

function settlesWithin(
  promise: Promise<unknown>,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(false);
    }, timeoutMs);
    timeout.unref();
    void promise.finally(() => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(true);
    });
  });
}

function hasIsolationProof(proof: EphemeralAnalysisIsolationProof): boolean {
  return (
    proof.contract === 'provider-native-no-tools-v1' &&
    proof.noTools === true &&
    proof.noWorkspaceAccess === true &&
    proof.noPersistentSession === true &&
    proof.noMcp === true
  );
}

function boundedInteger(
  value: number | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  return typeof value === 'number' && Number.isInteger(value)
    ? Math.min(maximum, Math.max(minimum, value))
    : fallback;
}

function safePublicCopy(value: unknown, maxChars: number): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().replace(/\s+/g, ' ');
  if (
    normalized.length === 0 ||
    normalized.length > maxChars ||
    !PUBLIC_COPY_PATTERN.test(normalized) ||
    UNSAFE_PUBLIC_COPY.test(normalized)
  ) {
    return null;
  }
  return normalized;
}

function safeNonNegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

function safeUsage(
  value: EphemeralAnalysisUsage,
): EphemeralAnalysisUsage | undefined {
  const inputTokens = safeNonNegativeInteger(value.inputTokens);
  const outputTokens = safeNonNegativeInteger(value.outputTokens);
  const model =
    typeof value.model === 'string' && MODEL_PATTERN.test(value.model)
      ? value.model
      : undefined;
  if (inputTokens === undefined && outputTokens === undefined && !model) {
    return undefined;
  }
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(model ? { model } : {}),
  };
}

function validateEnvelope(
  request: EphemeralAnalysisRequest,
): EphemeralAnalysisRequest['recommendation'] | null {
  const value = request.recommendation;
  const headline = safePublicCopy(value.headline, 120);
  const action = safePublicCopy(value.action, 160);
  const limitation = safePublicCopy(value.limitation, 240);
  if (
    (request.model !== undefined && !MODEL_PATTERN.test(request.model)) ||
    !FINGERPRINT_PATTERN.test(value.fingerprint) ||
    !IDENTIFIER_PATTERN.test(value.ruleId) ||
    !CATEGORIES.includes(value.category) ||
    !CONFIDENCES.includes(value.confidence) ||
    headline === null ||
    action === null ||
    limitation === null ||
    value.evidence.length > MAX_EVIDENCE_ITEMS
  ) {
    return null;
  }
  for (const item of value.evidence) {
    if (
      !IDENTIFIER_PATTERN.test(item.metricId) ||
      !UNITS.includes(item.unit) ||
      !EVIDENCE_CLASSES.includes(item.evidenceClass) ||
      (item.value !== null && !Number.isFinite(item.value)) ||
      !Number.isSafeInteger(item.observedSamples) ||
      item.observedSamples < 0 ||
      !Number.isSafeInteger(item.eligibleSamples) ||
      item.eligibleSamples < 0 ||
      item.observedSamples > item.eligibleSamples ||
      (item.coverage !== null &&
        (!Number.isFinite(item.coverage) ||
          item.coverage < 0 ||
          item.coverage > 1))
    ) {
      return null;
    }
  }
  return { ...value, headline, action, limitation };
}

function buildPrompt(
  recommendation: EphemeralAnalysisRequest['recommendation'],
): string {
  return [
    'Return strict JSON with exactly two string keys: summary and caveat.',
    `summary must be at most ${MAX_SUMMARY_CHARS} characters; caveat at most ${MAX_CAVEAT_CHARS}.`,
    'Explain only the supplied deterministic recommendation and evidence.',
    'Do not add advice, actions, facts, links, paths, markdown, or quality claims.',
    JSON.stringify({
      schemaVersion: ANALYSIS_CONTRACT_VERSION,
      recommendation,
    }),
  ].join('\n');
}

function parseResponse(
  output: string,
): { summary: string; caveat: string } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output.trim());
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  if (
    Object.keys(record).length !== 2 ||
    !Object.hasOwn(record, 'summary') ||
    !Object.hasOwn(record, 'caveat')
  ) {
    return null;
  }
  const summary = safePublicCopy(record.summary, MAX_SUMMARY_CHARS);
  const caveat = safePublicCopy(record.caveat, MAX_CAVEAT_CHARS);
  return summary && caveat ? { summary, caveat } : null;
}
