import type { Tracer } from '@opentelemetry/api';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BasicTracerProvider,
  BatchSpanProcessor,
} from '@opentelemetry/sdk-trace-base';
import type { AppDatabase } from '../db';
import { ObservabilityRepo } from '../db/repos/observability';
import {
  OBSERVABILITY_SCOPE_NAME,
  OBSERVABILITY_SCOPE_VERSION,
  RESOURCE_KEYS,
  STORAGE_LIMITS,
} from './catalog';
import { ObservabilityHealth } from './health';
import {
  SqliteSpanExporter,
  type SanitizedSpanSink,
} from './sqliteSpanExporter';

export interface CreateObservabilityServiceOptions {
  db: AppDatabase;
  serviceVersion: string;
  environment: 'development' | 'production' | 'test';
  log?: (message: string) => void;
  /** Empty in this release; future enterprise export must attach only at this sanitized seam. */
  sanitizedSinks?: readonly SanitizedSpanSink[];
}

/** Main-process-only local trace provider. It owns no network transport or user identity. */
export class ObservabilityService {
  readonly tracer: Tracer;
  readonly repo: ObservabilityRepo;
  readonly health: ObservabilityHealth;

  private shutdownPromise: Promise<void> | undefined;

  private constructor(
    private readonly provider: BasicTracerProvider,
    repo: ObservabilityRepo,
    tracer: Tracer,
    health: ObservabilityHealth,
    private readonly log: (message: string) => void,
  ) {
    this.repo = repo;
    this.tracer = tracer;
    this.health = health;
  }

  static async create(
    options: CreateObservabilityServiceOptions,
  ): Promise<ObservabilityService> {
    const log = options.log ?? (() => undefined);
    const health = new ObservabilityHealth();
    const repo = new ObservabilityRepo(options.db, {
      onPrune: (result) => health.recordPrune(result),
    });
    await repo
      .prune()
      .then((result) => health.recordPrune(result))
      .catch(() => {
        log('[observability] local retention sweep failed');
      });
    const exporter = new SqliteSpanExporter(repo, {
      log,
      sanitizedSinks: options.sanitizedSinks,
      health,
    });
    const processor = new BatchSpanProcessor(exporter, {
      maxExportBatchSize: STORAGE_LIMITS.maxBatchSize,
      maxQueueSize: 2_048,
      scheduledDelayMillis: 1_000,
      exportTimeoutMillis: 5_000,
    });
    const resource = resourceFromAttributes({
      [RESOURCE_KEYS.serviceName]: 'harness',
      [RESOURCE_KEYS.serviceVersion]: options.serviceVersion,
      [RESOURCE_KEYS.osType]: process.platform,
      [RESOURCE_KEYS.hostArch]: process.arch,
      [RESOURCE_KEYS.deploymentEnvironment]: options.environment,
    });
    const provider = new BasicTracerProvider({
      resource,
      spanProcessors: [processor],
      spanLimits: {
        // Exact closed category rollups live on the turn span so they cannot be
        // displaced by the bounded event stream. This remains a fixed ceiling.
        attributeCountLimit: 96,
        attributeValueLengthLimit: 256,
        eventCountLimit: 32,
        attributePerEventCountLimit: 12,
      },
    });
    return new ObservabilityService(
      provider,
      repo,
      provider.getTracer(OBSERVABILITY_SCOPE_NAME, OBSERVABILITY_SCOPE_VERSION),
      health,
      log,
    );
  }

  async forceFlush(): Promise<void> {
    if (this.shutdownPromise) return;
    await this.provider.forceFlush().catch(() => {
      this.health.recordExportFailure('unknown');
      this.log('[observability] local span flush failed');
    });
  }

  shutdown(): Promise<void> {
    if (!this.shutdownPromise) {
      this.shutdownPromise = this.provider.shutdown().catch(() => {
        this.health.recordExportFailure('unknown');
        this.log('[observability] local span shutdown failed');
      });
    }
    return this.shutdownPromise;
  }
}

export type { ObservabilitySpanName } from './catalog';
