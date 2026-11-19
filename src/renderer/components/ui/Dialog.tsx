// Modal dialog on scrim — ported from components/overlay/Dialog.jsx. Matches the plain-
// `<div>` overlay pattern already used by SettingsPanel/NewWorkspaceDialog (this repo has
// no @radix-ui/react-dialog dependency; don't add one).

import {
  useEffect,
  useId,
  useRef,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

export interface DialogProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'title'
> {
  title?: ReactNode;
  description?: ReactNode;
  /** Panel width in px. Defaults to the design system's 460px dialog width. */
  width?: number;
  /** Optional fixed panel height, still bounded by the application viewport. */
  height?: number;
  /** Fill the entire application viewport instead of rendering a centered dialog. */
  fullScreen?: boolean;
  /** ID of a heading rendered by the dialog body when `title` is omitted. */
  dialogLabelledBy?: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  /** Optional body classes for full-height layouts that own their internal scrolling. */
  contentClassName?: string;
}

/** Fixed scrim + centered panel. radius-4, shadow-4, fade+rise entrance. */
export function Dialog({
  title,
  description,
  width = 460,
  height,
  fullScreen = false,
  dialogLabelledBy,
  onClose,
  footer,
  children,
  contentClassName = '',
  className = '',
  ...rest
}: DialogProps): React.JSX.Element {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const returnTarget = document.activeElement;
    const focusable = panelRef.current?.querySelector<HTMLElement>(
      '[data-dialog-initial-focus], button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    focusable?.focus();
    return () => {
      if (returnTarget instanceof HTMLElement && returnTarget.isConnected) {
        returnTarget.focus();
      }
    };
  }, []);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || !panelRef.current) return;
    const focusable = Array.from(
      panelRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (focusable.length === 0) {
      event.preventDefault();
      panelRef.current.focus();
      return;
    }
    const first = focusable[0]!;
    const last = focusable.at(-1)!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div
      className={`fixed inset-0 z-[100] flex animate-[hn-fade_180ms_var(--ease-out)] items-center justify-center bg-scrim ${className}`}
      onClick={onClose}
      onKeyDown={handleKeyDown}
      {...rest}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : dialogLabelledBy}
        aria-describedby={description ? descriptionId : undefined}
        onClick={(e) => e.stopPropagation()}
        style={
          fullScreen
            ? { width: '100%', height: '100%' }
            : {
                width,
                height,
                maxWidth: '94vw',
                maxHeight: '90vh',
              }
        }
        className={`flex animate-[hn-rise_280ms_var(--ease-out)] flex-col overflow-hidden bg-surface-overlay ${
          fullScreen
            ? 'h-full w-full'
            : 'rounded-4 border border-border-1 shadow-4'
        }`}
      >
        {title ? (
          <div
            id={titleId}
            className="px-4 pt-3.5 text-md font-semibold text-fg-1"
          >
            {title}
          </div>
        ) : null}
        {description ? (
          <div id={descriptionId} className="sr-only">
            {description}
          </div>
        ) : null}
        <div
          className={`min-h-0 flex-1 ${
            contentClassName || 'overflow-y-auto p-4'
          }`}
        >
          {children}
        </div>
        {footer ? (
          <div className="flex justify-end gap-2 border-t border-border-1 px-4 py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
