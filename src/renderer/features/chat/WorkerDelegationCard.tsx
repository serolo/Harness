import {
  BookOpenText,
  CheckCircle2,
  CircleAlert,
  FileCode2,
} from 'lucide-react';

import type { WorkerDelegationEvidence } from '@shared/delegation';

const number = new Intl.NumberFormat();

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${number.format(bytes)} B`;
}

function formatLatency(milliseconds: number): string {
  return milliseconds >= 1000
    ? `${(milliseconds / 1000).toFixed(1)} s`
    : `${number.format(milliseconds)} ms`;
}

function statusLabel(status: WorkerDelegationEvidence['status']): string {
  if (status === 'completed') return 'Completed';
  if (status === 'fallback') return 'Direct fallback';
  if (status === 'cancelled') return 'Cancelled';
  return 'Failed';
}

export function WorkerDelegationCard({
  evidence,
}: {
  evidence: WorkerDelegationEvidence;
}): React.JSX.Element {
  const completed = evidence.status === 'completed';
  const inputTokens = evidence.usage?.inputTokens;
  const outputTokens = evidence.usage?.outputTokens;
  const totalTokens =
    evidence.usage?.totalTokens ??
    (inputTokens !== undefined || outputTokens !== undefined
      ? (inputTokens ?? 0) + (outputTokens ?? 0)
      : undefined);
  const paths =
    evidence.operation === 'bulk_read'
      ? (evidence.paths ?? [])
      : evidence.targetPath
        ? [evidence.targetPath]
        : [];

  return (
    <section
      className={`mx-2 overflow-hidden rounded-2 border bg-surface-card ${
        completed ? 'border-border-1' : 'border-warn/40'
      }`}
      data-testid="worker-delegation-event"
      data-status={evidence.status}
    >
      <div className="flex items-center gap-2 border-b border-border-1 px-3 py-2.5">
        {evidence.operation === 'bulk_read' ? (
          <BookOpenText className="h-4 w-4 shrink-0 text-accent" aria-hidden />
        ) : (
          <FileCode2 className="h-4 w-4 shrink-0 text-accent" aria-hidden />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-fg-1">
            {evidence.operation === 'bulk_read'
              ? 'Bulk read delegated'
              : 'Code write delegated'}
          </h3>
          <p className="truncate text-xs text-fg-3">
            {evidence.provider}
            {evidence.model ? ` · ${evidence.model}` : ''}
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1 text-xs font-medium ${
            completed ? 'text-ok' : 'text-warn'
          }`}
        >
          {completed ? (
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <CircleAlert className="h-3.5 w-3.5" aria-hidden />
          )}
          {statusLabel(evidence.status)}
        </span>
      </div>

      <div className="grid gap-x-5 gap-y-2 px-3 py-3 text-xs sm:grid-cols-2">
        <EvidenceValue
          label={evidence.operation === 'bulk_read' ? 'Shunted' : 'Reference'}
          value={formatBytes(evidence.inputBytes)}
        />
        <EvidenceValue
          label="Latency"
          value={formatLatency(evidence.latencyMs)}
        />
        {evidence.outputBytes > 0 ? (
          <EvidenceValue
            label={evidence.operation === 'code_write' ? 'Written' : 'Summary'}
            value={formatBytes(evidence.outputBytes)}
          />
        ) : null}
        {totalTokens !== undefined ? (
          <EvidenceValue
            label="Worker tokens (actual)"
            value={number.format(totalTokens)}
          />
        ) : null}
        <EvidenceValue
          label="Coordinator tokens avoided (estimate)"
          value={`≈${number.format(evidence.estimatedCoordinatorTokensAvoided)}`}
        />
      </div>

      {paths.length > 0 ? (
        <div className="border-t border-border-1 px-3 py-2 text-xs">
          <span className="text-fg-3">
            {evidence.operation === 'bulk_read' ? 'Files' : 'Target'}
          </span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {paths.map((path) => {
              const displayPath = safeDisplayPath(path);
              return (
                <span
                  key={path}
                  className="max-w-full truncate rounded-1 bg-bg-3 px-1.5 py-0.5 font-mono text-2xs text-fg-2"
                  title={displayPath}
                >
                  {displayPath}
                </span>
              );
            })}
          </div>
        </div>
      ) : null}

      {evidence.fallbackReason ? (
        <p className="border-t border-warn/30 bg-warn-muted px-3 py-2 text-xs leading-relaxed text-warn">
          {evidence.fallbackReason} The coordinator continued on its normal
          path.
        </p>
      ) : null}
      {evidence.persistenceWarning ? (
        <p className="border-t border-warn/30 bg-warn-muted px-3 py-2 text-xs leading-relaxed text-warn">
          {evidence.persistenceWarning}
        </p>
      ) : null}
    </section>
  );
}

function safeDisplayPath(path: string): string {
  if (!path.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(path)) return path;
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? 'workspace file';
}

function EvidenceValue({
  label,
  value,
}: {
  label: string;
  value: string;
}): React.JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-3 sm:block">
      <span className="text-fg-3">{label}</span>
      <span className="font-mono text-fg-1 sm:mt-0.5 sm:block">{value}</span>
    </div>
  );
}
