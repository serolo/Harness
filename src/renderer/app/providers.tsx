// App-wide providers (Phase 0): TanStack Query + theme context + Radix's
// Tooltip provider.
//
// - QueryClientProvider: one QueryClient for the app. Phase 0 issues no queries, but the
//   provider is in place so later phases (command results, caching/invalidation) can use
//   `useQuery`/`useMutation` without re-plumbing the root.
// - ThemeContext: publishes the tokens from `theme.ts` so components can read them.
// - Tooltip.Provider (Radix): a single provider at the root is the recommended Radix
//   pattern and also proves the Radix primitive import is wired end-to-end.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Tooltip from '@radix-ui/react-tooltip';
import { theme as defaultTheme, themes } from '@renderer/app/theme';
import type { Theme } from '@renderer/app/theme';
import { isAppearanceTheme, type AppearanceTheme } from '@shared/settings';
import { invoke, onEvent } from '@renderer/ipc';
import { getRendererTransport } from '@renderer/ipc/transport';

/** React context carrying the active theme tokens. */
const ThemeContext = createContext<Theme>(defaultTheme);
const BuiltInBrowserContext = createContext(false);
const ReconcileThemeContext = createContext<(theme: AppearanceTheme) => void>(
  () => undefined,
);

/** Keep the launcher hidden until the global browser preference is known. */
export function useBuiltInBrowserEnabled(): boolean {
  return useContext(BuiltInBrowserContext);
}

/** Read the active theme tokens (colors/spacing). */
export function useTheme(): Theme {
  return useContext(ThemeContext);
}

/** Apply a disposable theme from an authoritative Settings read. */
export function useReconcileTheme(): (theme: AppearanceTheme) => void {
  return useContext(ReconcileThemeContext);
}

/**
 * Factory for the app's QueryClient. Extracted so tests can build an isolated client
 * (with retries off) rather than sharing the app singleton.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Command results are explicitly invalidated by mutations/events, so avoid
        // background refetch churn in a desktop app.
        refetchOnWindowFocus: false,
      },
    },
  });
}

/** Props for the root provider tree. */
export interface ProvidersProps {
  children: ReactNode;
  loadRuntimeTheme?: boolean;
}

/** Wraps the app in the Query, Theme, and Tooltip providers. */
export function Providers({
  children,
  loadRuntimeTheme = true,
}: ProvidersProps): React.JSX.Element {
  // One client for the lifetime of the app; `useState` initializer guarantees it is
  // created once (not on every render).
  const [queryClient] = useState(createQueryClient);
  const [theme, setTheme] = useState<Theme>(defaultTheme);
  const [browserEnabled, setBrowserEnabled] = useState(false);
  const settingsRequest = useRef(0);

  const applyTheme = useCallback((next: unknown): void => {
    const appearance = isAppearanceTheme(next) ? next : 'dark';
    document.documentElement.dataset.theme =
      appearance === 'light' ? 'light' : 'dark';
    setTheme(themes[appearance]);
  }, []);
  const reconcileTheme = useCallback(
    (next: AppearanceTheme): void => {
      settingsRequest.current++;
      applyTheme(next);
    },
    [applyTheme],
  );

  useEffect(() => {
    if (!loadRuntimeTheme) {
      applyTheme('dark');
      setBrowserEnabled(false);
      return;
    }
    const disposable = getRendererTransport().disposableSettings === true;
    // A late startup read must not restore Browser after a settings change.
    const loadSettings = (): void => {
      const current = ++settingsRequest.current;
      void invoke('settings:getEffective', undefined)
        .then((settings) => {
          if (current !== settingsRequest.current) return;
          applyTheme(settings.appearance?.theme);
          setBrowserEnabled(
            !disposable && settings.agent?.claudeChromeEnabled !== true,
          );
        })
        .catch(() => {
          // Keep the last committed development theme during a sidecar restart.
          if (current === settingsRequest.current && !disposable)
            applyTheme('dark');
        });
    };
    const unsubscribe = onEvent('settings:changed', loadSettings);
    loadSettings();
    return () => {
      settingsRequest.current++;
      unsubscribe();
    };
  }, [applyTheme, loadRuntimeTheme]);

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeContext.Provider value={theme}>
        <ReconcileThemeContext.Provider value={reconcileTheme}>
          <BuiltInBrowserContext.Provider value={browserEnabled}>
            <Tooltip.Provider delayDuration={300}>{children}</Tooltip.Provider>
          </BuiltInBrowserContext.Provider>
        </ReconcileThemeContext.Provider>
      </ThemeContext.Provider>
    </QueryClientProvider>
  );
}
