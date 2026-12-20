import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import type { HarnessId } from '@shared/harness';
import type { LocalAnalyticsScope } from '@shared/observability';
import type { UsageCoachFeature } from '@shared/usageCoach';
import { IconButton } from '@renderer/components/ui';
import { AnalyticsDashboard } from './analytics/AnalyticsDashboard';

export interface UsagePanelProps {
  onClose: () => void;
  overviewOnly?: boolean;
}

export interface WorkspaceMetricsPanelProps {
  workspaceId: string;
  workspaceName: string;
  overviewOnly?: boolean;
  onTryModel?: (harness: HarnessId, model: string) => void;
  onOpenFeature?: (feature: UsageCoachFeature) => void;
}

interface AnalyticsRange {
  startAt: number;
  endAt: number;
}

const DAY_MS = 24 * 60 * 60 * 1_000;
const SCOPED_ANALYTICS_DAYS = 366;
const DRAG_STYLE = { WebkitAppRegion: 'drag' } as unknown as CSSProperties;
const NO_DRAG_STYLE = {
  WebkitAppRegion: 'no-drag',
} as unknown as CSSProperties;

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthRequest(date: Date): {
  month: string;
  startAt: number;
  endAt: number;
} {
  return {
    month: monthKey(date),
    startAt: new Date(date.getFullYear(), date.getMonth(), 1).getTime(),
    endAt: new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime(),
  };
}

function shiftMonth(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

function scopedAnalyticsRange(now = Date.now()): AnalyticsRange {
  return {
    startAt: now - SCOPED_ANALYTICS_DAYS * DAY_MS,
    endAt: now,
  };
}

export function UsagePanel({
  onClose,
  overviewOnly,
}: UsagePanelProps): React.JSX.Element {
  const [month, setMonth] = useState(() => shiftMonth(new Date(), 0));
  const request = useMemo(() => monthRequest(month), [month]);

  const title = new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
  }).format(month);
  const currentMonth = monthKey(new Date());

  return (
    <div
      className="flex h-full w-full min-w-0 flex-col overflow-hidden bg-surface-overlay"
      data-testid="usage-panel"
    >
      <header
        className="flex h-titlebar shrink-0 items-center gap-3 border-b border-border-1 pl-[88px] pr-5"
        style={DRAG_STYLE}
        data-testid="usage-titlebar"
      >
        <div style={NO_DRAG_STYLE}>
          <IconButton label="Close usage" size="sm" onClick={onClose}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
          </IconButton>
        </div>
        <div className="min-w-0">
          <h1
            id="usage-title"
            className="font-display text-lg font-semibold text-fg-1"
          >
            Usage
          </h1>
          <p className="text-xs text-fg-3">Harness-wide local analytics</p>
        </div>
        <div
          className="ml-auto flex shrink-0 items-center gap-2"
          style={NO_DRAG_STYLE}
        >
          <IconButton
            label="Previous month"
            size="sm"
            onClick={() => setMonth((value) => shiftMonth(value, -1))}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </IconButton>
          <span className="min-w-36 text-center text-sm text-fg-2">
            {title}
          </span>
          <IconButton
            label="Next month"
            size="sm"
            disabled={request.month >= currentMonth}
            onClick={() => setMonth((value) => shiftMonth(value, 1))}
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </IconButton>
        </div>
      </header>

      <div
        className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-5 lg:px-8"
        data-testid="usage-scroll-area"
      >
        <AnalyticsView
          overviewOnly={overviewOnly}
          request={request}
          scope={{ kind: 'all' }}
          scopeLabel="Harness usage"
        />
      </div>
    </div>
  );
}

export function WorkspaceMetricsPanel({
  workspaceId,
  workspaceName,
  overviewOnly,
  onTryModel,
  onOpenFeature,
}: WorkspaceMetricsPanelProps): React.JSX.Element {
  // This range is intentionally captured once per open panel. Re-renders and
  // tab changes must not make different views describe different time windows.
  const [request] = useState(scopedAnalyticsRange);

  return (
    <div
      className="flex h-full min-w-0 flex-col overflow-hidden"
      data-testid="workspace-metrics-panel"
    >
      <header className="shrink-0 border-b border-border-1 px-4 py-3">
        <p className="truncate text-xs font-medium text-fg-2">
          {workspaceName}
        </p>
        <p className="mt-1 text-2xs uppercase tracking-caps text-fg-3">
          {overviewOnly
            ? `Last ${SCOPED_ANALYTICS_DAYS} days`
            : 'Last 12 months'}
        </p>
      </header>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4">
        <AnalyticsView
          overviewOnly={overviewOnly}
          request={request}
          scope={{ kind: 'workspace', workspaceId }}
          scopeLabel={workspaceName}
          showHeader={false}
          onTryModel={onTryModel}
          onOpenFeature={onOpenFeature}
        />
      </div>
    </div>
  );
}

function AnalyticsView({
  request,
  scope,
  overviewOnly,
  scopeLabel,
  showHeader,
  onTryModel,
  onOpenFeature,
}: {
  request: AnalyticsRange;
  scope: LocalAnalyticsScope;
  overviewOnly?: boolean;
  scopeLabel?: string;
  showHeader?: boolean;
  onTryModel?: (harness: HarnessId, model: string) => void;
  onOpenFeature?: (feature: UsageCoachFeature) => void;
}): React.JSX.Element {
  const label =
    scopeLabel ??
    (scope.kind === 'all'
      ? 'Harness usage'
      : scope.kind === 'project'
        ? 'Selected project'
        : 'Selected workspace');

  return (
    <AnalyticsDashboard
      overviewOnly={overviewOnly}
      scope={scope}
      scopeLabel={label}
      startAt={request.startAt}
      endAt={request.endAt}
      showHeader={showHeader}
      onTryModel={onTryModel}
      onOpenFeature={onOpenFeature}
    />
  );
}
