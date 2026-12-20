// A local function inside the private comparison probe. Only numeric results
// cross the WebView boundary. Marks disappear with their owning document.
function _ordinaryClear(step, phase) {
  const find = (id) => document.querySelector('[data-testid="' + id + '"]');
  const el = (id) => find('chat-fixture-' + id);
  const marked = (key) =>
    performance.getEntriesByName('clearing-' + key).length > 0;
  const mark = (key) => performance.mark('clearing-' + key);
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
  const draft = 'Draft pending';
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
  const rename = (label, value = 'Custom') => {
    if (
      !press(
        'rename' + value,
        document.querySelector('button[aria-label="Rename ' + label + '"]'),
      )
    )
      return false;
    if (marked('save' + value)) return true;
    const field = find('chat-context-name-input');
    if (!painted(field)) return false;
    if (field.value !== value) {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      ).set.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      return false;
    }
    mark('save' + value);
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    return false;
  };
  const stopped = (key, q, n = 0) =>
    (marked(key) || partial(q, n)) && press(key, el('stop'));
  const first = () => row(0, 'interrupted', 'Development', source);
  const check = (ok) => (ok ? 1 : 0);

  const context = find('chat-clear-context'),
    workspace = find('chat-clear-workspace');
  const notice = find('chat-clear-notice');
  const scope = phase.startsWith('workspace-') ? 'workspace' : 'context';
  const cancel = find('chat-clear-cancel');
  const confirm = find('chat-clear-confirm');
  const dialog = (key, kind) => {
    if (!press(key, kind === 'context' ? context : workspace)) return false;
    return (
      painted(confirm) &&
      document.activeElement === cancel &&
      confirm.textContent.trim() ===
        (kind === 'context'
          ? 'Clear this conversation'
          : 'Clear workspace history')
    );
  };
  const clear = (key, kind, cancelled = false) => {
    if (marked(key + '-commit')) return !confirm;
    return (
      dialog(key, kind) &&
      press(key + '-commit', cancelled ? cancel : confirm, true)
    );
  };
  const disabled = () => context?.disabled && workspace?.disabled;
  const hidden = () =>
    ready() &&
    painted(el('empty')) &&
    !turns.length &&
    !el('resume') &&
    !el('interrupted') &&
    context?.disabled;
  const newButton = find('chat-new');
  const siblingDraft = 'Sibling draft';
  if (step === 'empty')
    return check(
      labels('Untitled') &&
        selected(0) &&
        empty() &&
        painted(context) &&
        painted(workspace) &&
        disabled() &&
        el('notice')?.textContent.trim() === 'Offline simulated chat' &&
        painted(newButton),
    );
  if (step === 'seed')
    return check(
      send('seed', source) &&
        stopped('stopseed', source) &&
        interrupted(source) &&
        labels(source) &&
        !context?.disabled &&
        !workspace?.disabled,
    );
  if (step.startsWith('add')) {
    const n = Number(step.slice(3));
    return check(
      press(step, newButton, true) &&
        tabs.length === n &&
        selected(n - 1) &&
        empty() &&
        context?.disabled &&
        !workspace?.disabled &&
        (n !== 8 || newButton.disabled),
    );
  }
  if (step === 'rename')
    return check(
      rename('Untitled') && labels(source, 'Custom') && selected(1) && empty(),
    );
  if (step === 'second') {
    if (!send('second', 'Bravo')) return 0;
    if (phase === 'exercise' && !marked('return')) {
      if (!marked('inactive') && !partial('Bravo')) return 0;
      if (!select('inactive', 0) || !first()) return 0;
      if (!disabled()) return 253;
      context.click();
      workspace.click();
    }
    return check(
      select('return', 1) &&
        !confirm &&
        stopped('secondstop', 'Bravo') &&
        interrupted('Bravo') &&
        labels(source, phase === 'exercise' ? 'Custom' : 'Bravo'),
    );
  }
  if (step === 'owner') {
    if (phase === 'exercise' && !marked('owner') && !fill(siblingDraft))
      return 0;
    return check(
      select('owner', 0) &&
        interrupted(source) &&
        (phase !== 'exercise' || fill(draft)),
    );
  }
  if (step === 'cancel')
    return check(
      (marked('cancelAll') || clear('cancelA', 'context', true)) &&
        clear('cancelAll', 'workspace', true) &&
        interrupted(source) &&
        input.value === draft &&
        !notice,
    );
  if (step === 'context' || step === 'workspace') {
    if (!clear(step, step)) return 0;
    if (!hidden() || !painted(notice)) return 0;
    const only = step === 'context';
    if (
      notice.textContent.trim() !==
      (only ? 'Conversation history cleared.' : 'Workspace history cleared.')
    )
      return 253;
    if (!selected(0) || workspace.disabled === (only && phase === 'exercise'))
      return 254;
    if (
      phase === 'exercise' &&
      (!labels(only ? source : 'Fresh', 'Custom') || input.value !== draft)
    )
      return 254;
    return 1;
  }
  if (step === 'sibling') {
    if (!select('tob', 1)) return 0;
    if (
      !marked('resumeb') &&
      (!interrupted('Bravo') || input.value !== siblingDraft)
    )
      return 0;
    return check(
      press('resumeb', el('resume'), true) &&
        complete(prompt, 1) &&
        row(0, 'interrupted', 'Development', 'Bravo') &&
        input.value === siblingDraft,
    );
  }
  if (step === 'third')
    return check(
      send('third', 'Closed') &&
        stopped('stopthird', 'Closed') &&
        interrupted('Closed'),
    );
  if (step === 'detach') {
    if (phase === 'detached')
      return check(
        close('detach', 0) &&
          labels('Untitled') &&
          hidden() &&
          !workspace.disabled,
      );
    return check(
      close('detach', 2) &&
        labels(source, 'Custom') &&
        selected(1) &&
        complete(prompt, 1) &&
        input.value === siblingDraft,
    );
  }
  if (step === 'fresh') {
    if (!select('toa', 0)) return 0;
    if (
      !marked('fresh') &&
      (!hidden() ||
        input.value !== draft ||
        !rename(source, 'Untitled') ||
        !labels('Untitled', 'Custom'))
    ) {
      if (!marked('saveUntitled') || !labels('Untitled', 'Custom')) return 0;
    }
    return check(
      send('fresh', 'Fresh') &&
        stopped('stopfresh', 'Fresh') &&
        interrupted('Fresh') &&
        labels('Fresh', 'Custom') &&
        fill(draft),
    );
  }
  if (step === 'resume')
    return check(
      press('resume', el('resume'), true) &&
        complete(prompt, 1) &&
        row(0, 'interrupted', 'Development', 'Fresh') &&
        input.value === draft,
    );
  if (step === 'final')
    return check(
      select('finalb', 1) &&
        send('last', 'Echo') &&
        complete('Echo', 0) &&
        labels('Fresh', 'Custom'),
    );
  if (step === 'close')
    return check(
      close('close', 0) &&
        tabs.length === 7 &&
        selected(0) &&
        empty() &&
        disabled(),
    );
  if (step === 'shutdown')
    return check(send('shutdown', 'Quit') && partial('Quit') && disabled());
  if (step === 'open') return check(dialog('open', scope));
  if (step === 'fault') {
    if (phase.endsWith('-dialog')) press('stale', confirm, true);
    else clear('fault', scope);
    return check(
      painted(el('refresh')) &&
        !el('refresh').disabled &&
        !notice &&
        !turns.length &&
        !confirm,
    );
  }
  if (step === 'recover') {
    if (!press('refresh', el('refresh')) || !ready()) return 0;
    const committed = phase.endsWith('-after') || phase.endsWith('-ack');
    return check(
      !notice &&
        !confirm &&
        labels(source, 'Bravo') &&
        selected(0) &&
        (committed
          ? hidden() && workspace.disabled === (scope === 'workspace')
          : interrupted(source)),
    );
  }
  if (step === 'reloaded') {
    if (
      marked('seed') ||
      marked('context') ||
      marked('workspace') ||
      !press(
        'select',
        document.querySelector('[data-workspace-id="dev-workspace"] button'),
      )
    )
      return 0;
    if (el('error')) press('retry', el('refresh'));
    if (!ready() || confirm || notice || input.value || !selected(0)) return 0;
    return check(
      phase === 'exercise'
        ? labels('Fresh', 'Custom') && hidden() && disabled()
        : labels(source) && (interrupted(source) || (hidden() && disabled())),
    );
  }
  return 255;
}
