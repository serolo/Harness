// A local function inside the private comparison probe. Only numeric results
// cross the WebView boundary. Marks disappear with their owning document.
function _ordinaryConcurrency(step, phase) {
  const find = (id) => document.querySelector('[data-testid="' + id + '"]');
  const el = (id) => find('chat-fixture-' + id);
  const marked = (key) =>
    performance.getEntriesByName('concurrent-' + key).length > 0;
  const mark = (key) => performance.mark('concurrent-' + key);
  const painted = (node) =>
    !!node &&
    node.getClientRects().length > 0 &&
    getComputedStyle(node).visibility === 'visible' &&
    !node.closest('[hidden],[inert],[aria-hidden=true]');
  const press = (key, button, twice = false) => {
    if (marked(key)) return true;
    if (painted(button) && !button.disabled) {
      mark(key);
      button.click();
      if (twice) button.click();
    }
    return false;
  };
  const turns = [
    ...(el('transcript')?.querySelectorAll('[data-testid="turn"]') ?? []),
  ];
  const source = 'Alpha';
  const prompt =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  const draft = 'Unsent third';
  const input = el('prompt');
  const fill = (value) => {
    if (!painted(input) || input.readOnly || input.disabled) return false;
    if (input.value === value) return true;
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    ).set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return false;
  };
  const message = (turn, id) => {
    const fields = turn?.querySelectorAll('[data-testid="' + id + '"]');
    if (!fields?.length) return '';
    const field = fields[0];
    if (fields.length !== 1 || !painted(field)) return null;
    return field.textContent.trim();
  };
  const row = (n, status, answer, question = n === 0 ? source : prompt) => {
    const turn = turns[n];
    return (
      painted(turn) &&
      turn.dataset.status === status &&
      message(turn, 'chat-user-message-bubble') === question &&
      message(turn, 'chat-text') === answer
    );
  };
  const tabs = [...(find('center-tabs')?.querySelectorAll('[role=tab]') ?? [])];
  const selected = (i) => tabs[i]?.getAttribute('aria-selected') === 'true';
  const title = (i) => tabs[i]?.querySelector('button');
  const labels = (...names) =>
    tabs.length === names.length &&
    names.every(
      (name, i) => painted(title(i)) && title(i).textContent.trim() === name,
    );
  const ready = () => painted(el('send')) && !input?.readOnly && !el('refresh');
  const empty = () =>
    ready() &&
    painted(el('empty')) &&
    !turns.length &&
    !el('resume') &&
    !input.value;
  const interrupted = (q, n = 0) =>
    painted(el('resume')) &&
    painted(el('interrupted')) &&
    ready() &&
    turns.length === n + 1 &&
    row(n, 'interrupted', 'Development', q);
  const partial = (q, n = 0) =>
    painted(el('stop')) &&
    !el('stop').disabled &&
    turns.length === n + 1 &&
    row(n, 'streaming', 'Development', q);
  const complete = (q, n) =>
    ready() &&
    !el('resume') &&
    !el('interrupted') &&
    turns.length === n + 1 &&
    row(n, 'completed', 'Development offline reply ready.', q);
  const send = (key, q) =>
    marked(key) || (fill(q) && press(key, el('send'), true));
  const select = (key, i) => (marked(key) ? selected(i) : press(key, title(i)));
  const close = (key, i, cancel = false) => {
    if (!press(key, find('chat-context-close-' + i))) return false;
    if (
      !marked(key + '-resolve') &&
      document.activeElement !== find('chat-close-cancel')
    )
      return false;
    return press(
      key + '-resolve',
      find(cancel ? 'chat-close-cancel' : 'chat-close-confirm'),
    );
  };
  const check = (ok) => (ok ? 1 : 0);
  const newButton = find('chat-new');
  if (step === 'empty')
    return check(
      labels('Untitled') &&
        selected(0) &&
        empty() &&
        el('notice')?.textContent.trim() === 'Offline simulated chat' &&
        painted(newButton),
    );
  if (step === 'add2' || step === 'add3') {
    const count = Number(step.slice(3));
    return check(
      press(step, newButton, true) &&
        tabs.length === count &&
        selected(count - 1) &&
        empty(),
    );
  }
  const busy = (i) => {
    const tab = tabs[i];
    const dot = tab?.querySelector('[data-testid="chat-tab-status"]');
    // The dot is decorative. The tab owns the accessible busy state.
    return (
      painted(tab) &&
      tab.getAttribute('aria-busy') === 'true' &&
      !!dot &&
      painted(dot.parentElement) &&
      !dot.matches('[hidden],[inert]') &&
      dot.getClientRects().length > 0 &&
      getComputedStyle(dot).visibility === 'visible'
    );
  };
  const both = () =>
    tabs.length === 3 &&
    busy(0) &&
    busy(1) &&
    tabs[2].getAttribute('aria-busy') === 'false' &&
    newButton?.disabled;
  const choose = (index) => selected(index) || select(step + '-tab', index);
  const failed = () => painted(el('refresh')) && !el('refresh').disabled;
  if (step === 'alpha' || step === 'bravo') {
    const first = step === 'alpha';
    const name = first ? source : 'Bravo';
    if (!marked(step)) {
      if (!choose(first ? 0 : 1) || !send(step, name)) return 0;
    }
    return check(
      phase.startsWith('admit' + (first ? '1' : '2'))
        ? failed()
        : partial(name),
    );
  }
  if (step === 'both') return check(selected(1) && both() && partial('Bravo'));
  if (step === 'third') {
    if (!choose(2) || !fill(draft)) return 0;
    if (!both() || !el('send')?.disabled || turns.length) return 253;
    if (!marked(step)) {
      mark(step);
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      return 0;
    }
    return check(!el('stop') && input.value === draft);
  }
  if (step === 'back') return check(choose(0) && both() && partial(source));
  if (step === 'draft')
    return check(
      choose(phase === 'close' ? 1 : 2) &&
        ready() &&
        input.value === draft &&
        turns.length === 0,
    );
  if (step === 'completed-a' || step === 'completed-b') {
    const i = step === 'completed-a' ? 0 : phase === 'close' ? 0 : 1;
    if (!choose(i)) return 0;
    if (phase === 'stop' && i === 0)
      return check(
        complete(prompt, 1) &&
          row(0, 'interrupted', 'Development', source) &&
          input.value === 'Alpha draft',
      );
    return check(complete(step === 'completed-a' ? source : 'Bravo', 0));
  }
  if (step === 'stop' || step === 'force') {
    const i = step === 'stop' ? 0 : 1;
    if (!choose(i) || !press(step + '-stop', el('stop'))) return 0;
    if (i === 1 && !press('force', el('force'))) return 0;
    return check(interrupted(i === 0 ? source : 'Bravo') && busy(1 - i));
  }
  if (step === 'resume') {
    if (
      !marked('resume') &&
      (!fill('Alpha draft') || !press('resume', el('resume'), true))
    )
      return 0;
    return check(
      partial(prompt, 1) &&
        row(0, 'interrupted', 'Development', source) &&
        both() &&
        input.value === 'Alpha draft',
    );
  }
  if (step === 'cancel')
    return check(
      close('cancel', 0, true) &&
        !find('chat-close-confirm') &&
        both() &&
        partial(source),
    );
  if (step === 'close')
    return check(
      close('close', 0) &&
        tabs.length === 2 &&
        selected(0) &&
        busy(0) &&
        partial('Bravo'),
    );
  if (step === 'fault') return check(failed());
  if (step === 'recover')
    return check(
      press('recover', el('refresh')) && ready() && tabs.length === 3,
    );
  if (step === 'reloaded') {
    if (
      marked('alpha') ||
      !press(
        'select',
        document.querySelector('[data-workspace-id="dev-workspace"] button'),
      )
    )
      return 0;
    if (el('error')) press('retry', el('refresh'));
    return check(ready() && tabs.length === 3 && input.value === '');
  }
  if (step === 'after-a' || step === 'after-b') {
    const i = step === 'after-a' ? 0 : 1;
    if (!choose(i) || !ready()) return 0;
    const name = i === 0 ? source : 'Bravo';
    if (
      phase.startsWith('admit') &&
      (phase === 'admit1-before' || (i === 1 && phase !== 'admit2-after'))
    )
      return check(turns.length === 0 && painted(el('empty')));
    if (
      phase === 'finish2-after' ||
      (i === 0 && ['finish1-after', 'finish2-before'].includes(phase))
    )
      return check(complete(name, 0));
    const text =
      phase === 'finish' + (i + 1) + '-before'
        ? 'Development offline reply ready.'
        : phase === 'admit' + (i + 1) + '-after'
          ? ''
          : 'Development';
    return check(
      turns.length === 1 &&
        row(0, 'interrupted', text, name) &&
        painted(el('resume')) &&
        !el('resume').disabled,
    );
  }
  return 255;
}
