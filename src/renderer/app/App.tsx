// Root React component: composes the app-wide providers around the 3-pane layout.

import { getRendererTransport } from '@renderer/ipc/transport';
import { Providers } from '@renderer/app/providers';
import { AppLayout } from '@renderer/app/AppLayout';
import { OnboardingWizard } from '@renderer/features/onboarding/OnboardingWizard';

/** The application root rendered into `#root` by main.tsx. */
export function App(): React.JSX.Element {
  const transport = getRendererTransport();
  const review =
    transport.disposableFixtureGitStaging === true ||
    transport.disposableFixtureDiff === true ||
    transport.disposableFixtureGitWorkbench === true;

  return (
    <Providers loadRuntimeTheme={!review}>
      <AppLayout />
      {!review && <OnboardingWizard />}
    </Providers>
  );
}
