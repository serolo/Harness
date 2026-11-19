import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  UsageCoachDisposition,
  UsageCoachListQuery,
  UsageCoachListResult,
  UsageCoachRecommendation,
  UsageCoachRecordedAction,
} from '@shared/usageCoach';
import { invoke } from '@renderer/ipc';

export interface UsageCoachState {
  data: UsageCoachListResult | null;
  loading: boolean;
  error: string | null;
  busyFingerprint: string | null;
  explanationFailures: Readonly<Record<string, true>>;
  staleResponseIgnored: boolean;
  status: string;
  retry: () => void;
  setDisposition: (
    fingerprint: string,
    disposition: UsageCoachDisposition,
  ) => Promise<void>;
  explain: (fingerprint: string) => Promise<void>;
  recordAction: (
    fingerprint: string,
    action: UsageCoachRecordedAction,
  ) => Promise<boolean>;
}

export function useUsageCoach(
  query: UsageCoachListQuery,
  enabled: boolean,
): UsageCoachState {
  const [data, setData] = useState<UsageCoachListResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyFingerprint, setBusyFingerprint] = useState<string | null>(null);
  const [explanationFailures, setExplanationFailures] = useState<
    Record<string, true>
  >({});
  const [staleResponseIgnored, setStaleResponseIgnored] = useState(false);
  const [status, setStatus] = useState('Recommendations are idle');
  const [retryKey, setRetryKey] = useState(0);
  const generation = useRef(0);
  const mounted = useRef(true);
  const identity = `${query.scope.kind}:${query.scope.kind === 'project' ? query.scope.projectId : query.scope.kind === 'workspace' ? query.scope.workspaceId : 'all'}:${query.startAt}:${query.endAt}`;

  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  useEffect(() => {
    if (!enabled) return;
    const current = generation.current + 1;
    generation.current = current;
    setLoading(true);
    setData(null);
    setExplanationFailures({});
    setStaleResponseIgnored(false);
    setError(null);
    setStatus('Loading local recommendations');
    void invoke('usageCoach:list', query)
      .then((result) => {
        if (generation.current !== current) {
          if (mounted.current) setStaleResponseIgnored(true);
          return;
        }
        setData(result);
        setStatus(
          result.recommendations.length === 0
            ? 'No recommendation has enough evidence yet'
            : `${result.recommendations.length} local recommendation${result.recommendations.length === 1 ? '' : 's'} loaded`,
        );
      })
      .catch((reason: unknown) => {
        if (generation.current !== current) {
          if (mounted.current) setStaleResponseIgnored(true);
          return;
        }
        setError(reason instanceof Error ? reason.message : String(reason));
        setStatus('Local recommendations failed to load');
      })
      .finally(() => {
        if (generation.current === current) setLoading(false);
      });
    return () => {
      generation.current += 1;
    };
  }, [enabled, identity, query, retryKey]);

  const setDisposition = useCallback(
    async (
      fingerprint: string,
      disposition: UsageCoachDisposition,
    ): Promise<void> => {
      const current = generation.current;
      setExplanationFailures((previous) => {
        if (previous[fingerprint] === undefined) return previous;
        const next = { ...previous };
        delete next[fingerprint];
        return next;
      });
      setBusyFingerprint(fingerprint);
      setStatus(
        disposition === 'snoozed'
          ? 'Snoozing recommendation'
          : disposition === 'dismissed'
            ? 'Dismissing recommendation'
            : 'Restoring recommendation',
      );
      try {
        const result = await invoke('usageCoach:setDisposition', {
          ...query,
          fingerprint,
          disposition,
        });
        if (generation.current !== current) {
          if (mounted.current) setStaleResponseIgnored(true);
          return;
        }
        setData(result);
        setStatus('Recommendation preference saved');
      } catch (reason) {
        if (generation.current !== current) {
          if (mounted.current) setStaleResponseIgnored(true);
          return;
        }
        setError(reason instanceof Error ? reason.message : String(reason));
        setStatus('Recommendation preference could not be saved');
      } finally {
        if (generation.current === current) setBusyFingerprint(null);
      }
    },
    [query],
  );

  const explain = useCallback(
    async (fingerprint: string): Promise<void> => {
      const current = generation.current;
      setBusyFingerprint(fingerprint);
      setStatus('Asking the configured review model for an explanation');
      try {
        const recommendation = await invoke('usageCoach:explain', {
          ...query,
          fingerprint,
        });
        if (generation.current !== current) {
          if (mounted.current) setStaleResponseIgnored(true);
          return;
        }
        setData((previous) =>
          previous
            ? {
                ...previous,
                recommendations: previous.recommendations.map((item) =>
                  item.fingerprint === fingerprint ? recommendation : item,
                ),
              }
            : previous,
        );
        setStatus(
          recommendation.explanation?.status === 'available'
            ? 'AI explanation loaded'
            : 'AI explanation is unavailable; deterministic evidence remains',
        );
      } catch {
        if (generation.current !== current) return;
        // Explain is optional. A provider failure must not replace the
        // deterministic recommendation list with the panel's fatal error state.
        setExplanationFailures((previous) => ({
          ...previous,
          [fingerprint]: true,
        }));
        setStatus('AI explanation failed; deterministic evidence remains');
      } finally {
        if (generation.current === current) setBusyFingerprint(null);
      }
    },
    [query],
  );

  const recordAction = useCallback(
    async (
      fingerprint: string,
      action: UsageCoachRecordedAction,
    ): Promise<boolean> => {
      const current = generation.current;
      try {
        await invoke('usageCoach:recordAction', {
          ...query,
          fingerprint,
          action,
        });
        return true;
      } catch {
        if (generation.current === current) {
          // Navigation/model selection already happened in the renderer. Coach
          // accounting is best-effort and must never undo that explicit action.
          setStatus(
            'Action completed; local coach accounting could not be recorded',
          );
        }
        return false;
      }
    },
    [query],
  );

  return {
    data,
    loading,
    error,
    busyFingerprint,
    explanationFailures,
    staleResponseIgnored,
    status,
    retry: () => setRetryKey((value) => value + 1),
    setDisposition,
    explain,
    recordAction,
  };
}

export function replaceRecommendation(
  result: UsageCoachListResult,
  recommendation: UsageCoachRecommendation,
): UsageCoachListResult {
  return {
    ...result,
    recommendations: result.recommendations.map((item) =>
      item.fingerprint === recommendation.fingerprint ? recommendation : item,
    ),
  };
}
