import { useId } from 'react';
import type { UpdateStatus } from '@shared/ipc';
import { Button, Dialog } from '@renderer/components/ui';

export interface UpdateModalProps {
  status: UpdateStatus;
  open: boolean;
  installing?: boolean;
  onClose: () => void;
  onRetry: () => void;
  onInstall: () => void;
}

function statusMessage(status: UpdateStatus, installing: boolean): string {
  if (installing) return 'Restarting Harness to install the update…';
  switch (status.state) {
    case 'idle':
    case 'checking':
      return 'Checking for updates…';
    case 'available':
      return 'An update is available and will download automatically.';
    case 'downloading':
      return 'Downloading the update…';
    case 'downloaded':
      return 'The update is ready. Restart Harness when convenient to install it.';
    case 'not-available':
      return 'Harness is up to date.';
    case 'unsupported':
      return (
        status.message ?? 'Automatic updates are unavailable in this build.'
      );
    case 'error':
      return status.message ?? 'Unable to check for updates.';
  }
}

/** Accessible, consent-driven application-update dialog. */
export function UpdateModal({
  status,
  open,
  installing = false,
  onClose,
  onRetry,
  onInstall,
}: UpdateModalProps): React.JSX.Element | null {
  const heading = useId();
  if (!open) return null;

  const progress =
    status.state === 'downloading' && Number.isFinite(status.percent)
      ? Math.min(100, Math.max(0, status.percent ?? 0))
      : undefined;
  const retryable = status.state === 'error';
  const downloaded = status.state === 'downloaded';

  const downloading =
    status.state === 'available' || status.state === 'downloading';
  const updating = downloaded || downloading;
  const title = installing
    ? 'Updating Harness'
    : downloaded
      ? 'Your update is ready'
      : downloading
        ? 'A new version of Harness is available'
        : 'Harness update';
  const changes = status.releaseNotes?.split('\n').filter(Boolean) ?? [];

  return (
    <Dialog
      dialogLabelledBy={heading}
      width={updating && !installing ? 536 : 448}
      contentClassName="overflow-y-auto p-5"
      onClose={installing ? () => {} : onClose}
      data-testid="update-modal"
      footer={
        <>
          {retryable ? (
            <Button onClick={onRetry} disabled={installing}>
              Try again
            </Button>
          ) : null}
          <Button onClick={onClose} disabled={installing}>
            {downloaded ? 'Later' : downloading ? 'Hide' : 'Close'}
          </Button>
          {downloaded ? (
            <Button variant="primary" onClick={onInstall} disabled={installing}>
              {installing ? 'Restarting…' : 'Restart and update'}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex items-center gap-3">
        <img
          className="size-16 shrink-0"
          alt=""
          src={new URL('../../../../build/icon.png', import.meta.url).href}
        />
        <div className="min-w-0">
          <h2
            id={heading}
            className="text-[17px] font-semibold leading-tight text-fg-1"
          >
            {title}
          </h2>
          {updating && !installing && status.version ? (
            <p className="mt-1 text-base text-fg-2">
              Harness{' '}
              <strong className="font-medium text-fg-1">
                {status.version}
              </strong>
              {status.currentVersion && (
                <>
                  {' '}
                  · Currently installed <span>{status.currentVersion}</span>
                </>
              )}
            </p>
          ) : (
            <p
              role={retryable ? 'alert' : 'status'}
              className="mt-1 text-base text-fg-2"
            >
              {statusMessage(status, installing)}
            </p>
          )}
        </div>
      </div>
      {updating && !installing && changes.length > 0 && (
        <section
          aria-label="What’s new"
          className="mt-4 rounded-3 border border-border-1 bg-surface-app px-4 py-3"
        >
          <h3 className="mb-2 text-base font-semibold text-fg-1">What’s new</h3>
          <ul className="max-h-[32vh] list-disc space-y-1.5 overflow-y-auto pl-4 pr-1 text-base leading-normal text-fg-1 marker:text-accent [overflow-wrap:anywhere]">
            {changes.map((change, index) => (
              <li key={index}>{change}</li>
            ))}
          </ul>
        </section>
      )}
      {(downloading || installing || status.state === 'checking') && (
        <div className="mt-4 space-y-2">
          {downloading && (
            <div className="flex items-center justify-between text-sm font-medium text-fg-2">
              <span role="status">
                {status.state === 'available'
                  ? 'Starting download…'
                  : 'Downloading update…'}
              </span>
              {progress !== undefined && (
                <span className="tabular-nums text-fg-1">
                  {Math.round(progress)}%
                </span>
              )}
            </div>
          )}
          <progress
            className="block h-2 w-full overflow-hidden rounded-full accent-blue-500 [&[value]]:appearance-none [&::-webkit-progress-bar]:bg-bg-4 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-blue-500 [&::-webkit-progress-value]:transition-[width] motion-reduce:[&::-webkit-progress-value]:transition-none"
            max={100}
            value={progress}
            aria-label={
              installing
                ? 'Restarting Harness'
                : downloading
                  ? 'Update download progress'
                  : 'Checking for updates'
            }
          />
        </div>
      )}
    </Dialog>
  );
}
