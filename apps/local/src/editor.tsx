import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Pencil } from 'lucide-react';
import { api, type Settings } from './transport';

export type EditSession = { token: string; path: string; contents: string };

function decode(contents: string) {
  // Keep the byte order mark outside the editable text and undo textarea's
  // newline normalization on each save. Never add or trim a final newline.
  const bom = contents.startsWith('\uFEFF') ? '\uFEFF' : '';
  const crlf = contents.includes('\r\n');
  const text = contents.slice(bom.length).replaceAll('\r\n', '\n');
  return {
    text,
    format: (bom ? 'UTF-8 BOM' : 'UTF-8') + (crlf ? ' · CRLF' : ' · LF'),
    encode: (draft: string) =>
      bom + (crlf ? draft.replaceAll('\n', '\r\n') : draft),
  };
}

export function Editor({
  session,
  settings,
  finish,
}: {
  session: EditSession;
  settings: Settings;
  finish: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const file = useMemo(() => decode(session.contents), [session.contents]);
  const [saved, setSaved] = useState(file.text);
  const [draft, setDraft] = useState(file.text);
  const [error, setError] = useState('');
  // Native close requests can arrive before the pending state has rendered.
  const submitting = useRef(false);
  const [pending, setPending] = useState('');
  const [closing, setClosing] = useState<'editor' | 'app'>();
  const dirty = saved !== draft;

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useLayoutEffect(() => {
    if (closing) cancel.current?.focus();
    else input.current?.focus();
  }, [closing]);

  async function submit(save: boolean, close?: 'editor' | 'app') {
    if (submitting.current) return;
    submitting.current = true;
    setError('');
    try {
      if (save && dirty) {
        setPending('Saving…');
        await api.saveEdit(session.token, file.encode(draft));
        setSaved(draft);
      }
      if (close) {
        setPending('Closing…');
        if (close === 'app') await api.endEdit(session.token, true);
        else await api.endEdit(session.token);
        finish();
      }
    } catch (reason) {
      setClosing(undefined);
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      submitting.current = false;
      setPending('');
    }
  }

  function requestClose(target: 'editor' | 'app') {
    if (submitting.current) return;
    if (dirty) setClosing(target);
    else void submit(false, target);
  }

  function escape() {
    if (submitting.current) return;
    if (closing) setClosing(undefined);
    else requestClose('editor');
  }

  useLayoutEffect(() => {
    function nativeClose() {
      requestClose('app');
    }
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!event.repeat) escape();
      } else if (
        event.metaKey &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 's'
      ) {
        event.preventDefault();
        if (!event.repeat && dirty) void submit(true, closing);
      }
    }
    window.addEventListener('harness-close-editor', nativeClose);
    document.addEventListener('keydown', shortcut);
    return () => {
      window.removeEventListener('harness-close-editor', nativeClose);
      document.removeEventListener('keydown', shortcut);
    };
  });

  return (
    <dialog
      ref={dialog}
      className="editor"
      aria-label={'Edit ' + session.path.split('/').pop()}
      onCancel={(event) => {
        event.preventDefault();
        escape();
      }}
    >
      <header className="bar">
        <Pencil size={15} />
        <strong className="truncate" title={session.path}>
          {session.path}
        </strong>
        <span className="right" role="status">
          {pending || (dirty ? 'Unsaved changes' : 'Saved')}
        </span>
      </header>
      <textarea
        className="code"
        ref={input}
        aria-label="File contents"
        value={draft}
        readOnly={!!pending || !!closing}
        wrap={settings.wrap ? 'soft' : 'off'}
        style={{ fontSize: settings.fontSize }}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        onChange={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (
            event.key !== 'Tab' ||
            event.shiftKey ||
            event.metaKey ||
            event.ctrlKey ||
            event.altKey ||
            pending ||
            closing
          )
            return;
          event.preventDefault();
          const field = event.currentTarget;
          field.setRangeText(
            '\t',
            field.selectionStart,
            field.selectionEnd,
            'end',
          );
          setDraft(field.value);
        }}
      />
      {error && (
        <div className="warning" role="alert">
          <AlertCircle size={16} />
          {error}
        </div>
      )}
      <footer>
        {closing ? (
          <>
            <strong className="question">Save changes?</strong>
            {closing === 'app' && <span>Harness Local will close.</span>}
            <button
              ref={cancel}
              disabled={!!pending}
              onClick={() => setClosing(undefined)}
            >
              Cancel
            </button>
            <button
              disabled={!!pending}
              onClick={() => void submit(false, closing)}
            >
              Discard
            </button>
            <button
              className="primary"
              disabled={!!pending}
              onClick={() => void submit(true, closing)}
            >
              Save changes
            </button>
          </>
        ) : (
          <>
            <span>{file.format}</span>
            <button
              className="right"
              disabled={!!pending}
              onClick={() => requestClose('editor')}
            >
              Done
            </button>
            <button
              className="primary"
              disabled={!dirty || !!pending}
              onClick={() => void submit(true)}
            >
              Save <kbd aria-hidden="true">⌘S</kbd>
            </button>
          </>
        )}
      </footer>
    </dialog>
  );
}
