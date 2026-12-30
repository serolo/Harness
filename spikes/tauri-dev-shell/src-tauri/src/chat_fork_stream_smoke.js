// Runs only in the launcher-authenticated packaged WebView. Return a fixed step
// number, never the DOM content or message/session data, across the callback.
function _chatForkStreamSmoke(phase) {
  const [step, mode] = phase.split(':');
  if (
    step === 'reload' &&
    window.__forkProof &&
    window.__forkProof.phase !== phase
  )
    return 0;
  if (window.__forkProof?.phase !== phase)
    window.__forkProof = { phase, index: 0 };
  const state = window.__forkProof;
  const el = (id) =>
    document.querySelector('[data-testid="chat-fixture-' + id + '"]');
  const tabs = Array.from(
    document.querySelectorAll('[data-testid="center-tabs"] [role="tab"]'),
  );
  const active = tabs.findIndex(
    (t) => t.getAttribute('aria-selected') === 'true',
  );
  const busy = (n) => tabs[n]?.getAttribute('aria-busy') === 'true';
  const space = Array.from(
    document.querySelectorAll('[data-testid="workspace-item"] button'),
  ).find((b) => b.textContent.includes('Development'));
  const click = (b) => {
    if (!b || b.disabled) return false;
    b.click();
    return true;
  };
  const text = el('transcript')?.textContent || '';
  const input = el('prompt');
  const draft = 'Keep this draft';
  if (
    text.includes('recovered_conversation_json') ||
    text.includes(draft) ||
    (active === 2 &&
      (text.includes('Parcel dispatched.') || text.includes('Parent '))) ||
    (active === 1 && text.includes('Child '))
  )
    return 240;

  // Resolve every control again on every poll, including after a refresh.
  const actions = [];
  const wait = (...steps) => actions.push(...steps);
  const select = (i) =>
    wait(
      () => active === i || click(tabs[i]?.querySelector('button')),
      () => active === i && el('transcript') && input && !el('refresh'),
    );
  const write = (body) =>
    wait(
      () => {
        if (!input || input.readOnly) return false;
        Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          'value',
        ).set.call(input, body);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      },
      () => input?.value === body,
    );
  const send = (body) => {
    write(body);
    wait(() => click(el('send')));
  };
  const fork = () => wait(() => click(el('fork')));
  const pending = () =>
    wait(
      () => active === 2 && el('pending') && !el('resume') && input && !busy(2),
    );
  const done = (prompt) =>
    wait(
      () =>
        !busy(2) &&
        !el('resume') &&
        !el('refresh') &&
        text.includes(prompt) &&
        text
          .slice(text.lastIndexOf(prompt))
          .includes('Forked chat offline reply ready.'),
    );
  const interrupted = () => !busy(active) && el('interrupted') && el('resume');
  const start = () =>
    wait(
      () => click(space),
      () => el('transcript') && tabs.length >= 2,
    );
  const childFragment = (prompt) =>
    text.includes(prompt) &&
    text.slice(text.lastIndexOf(prompt)).includes('Forked chat');
  const initialFork = mode === 'fork-before' || mode === 'fork-after';
  const claim = mode === 'claim-before' || mode === 'claim-after';
  const recover = ['admitted', 'captured', 'delta', 'both'].includes(mode);
  if (step === 'initial') {
    start();
    select(1);
    wait(
      () =>
        text.includes('Parcel dispatched.') && el('fork') && tabs.length === 2,
    );
  } else if (step === 'workflow') {
    fork();
    pending();
    select(1);
    send('Parent pending');
    wait(() => busy(1) && text.includes('Delivery '));
    select(2);
    pending();
    send('Child first');
    wait(
      () =>
        busy(1) && busy(2) && childFragment('Child first') && click(el('stop')),
      () => interrupted() && busy(1),
    );
    select(1);
    wait(
      () => busy(1) && click(el('stop')),
      () => click(el('force')),
      interrupted,
    );
    select(2);
    write(draft);
    wait(() => interrupted() && click(el('resume')));
    done('Continue the interrupted task.');
    wait(() => input?.value === draft);
    send('Child next');
    done('Child next');
    send('Child reload');
    wait(() => busy(2) && childFragment('Child reload'));
  } else if (step === 'crash') {
    fork();
    if (!initialFork) {
      pending();
      send('Child first');
      if (mode === 'both') {
        wait(() => busy(2) && childFragment('Child first'));
        select(1);
        send('Parent parallel');
      }
    }
    wait(() => el('refresh'));
  } else if (step === 'retry') {
    wait(
      () => click(el('refresh')),
      () => !el('refresh') && el('transcript') && tabs.length >= 2,
    );
    if (mode === 'fork-before') {
      select(1);
      wait(() => tabs.length === 2);
      fork();
    }
    select(2);
    if (initialFork || claim) {
      if (mode === 'claim-after')
        wait(
          () =>
            !el('pending') && !el('resume') && !text.includes('Child first'),
        );
      else pending();
      const body = initialFork ? 'Child first' : 'Child retry';
      send(body);
      done(body);
    } else if (recover) {
      wait(
        () =>
          interrupted() && text.includes('Child first') && click(el('resume')),
      );
      done('Continue the interrupted task.');
    } else {
      done('Child first');
      send('Child next');
      done('Child next');
    }
  } else if (step === 'fault') {
    fork();
    pending();
    send('Child first');
    if (mode === 'failure')
      wait(
        () =>
          !busy(2) &&
          !el('resume') &&
          text.includes('Child first') &&
          !text.includes('ready.'),
      );
    else done('Child first');
    send('Child next');
    done('Child next');
  } else if (step === 'reload') {
    start();
    select(2);
    wait(() => tabs.length === 3 && !el('pending') && !el('fork'));
    if (mode === 'workflow')
      wait(() => interrupted() && text.includes('Child reload'));
    else
      done(
        initialFork
          ? 'Child first'
          : claim
            ? 'Child retry'
            : recover
              ? 'Continue the interrupted task.'
              : 'Child next',
      );
  } else if (step === 'shutdown') {
    send('Child shutdown');
    wait(() => busy(2) && childFragment('Child shutdown'));
    select(1);
    send('Parent shutdown');
    wait(
      () =>
        busy(1) &&
        busy(2) &&
        text.slice(text.lastIndexOf('Parent shutdown')).includes('Delivery '),
    );
  } else return 241;

  if (state.index === actions.length) return 255;
  if (actions[state.index]()) state.index++;
  return state.index;
}
