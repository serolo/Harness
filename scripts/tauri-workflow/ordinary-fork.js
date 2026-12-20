// A local function inside the private comparison probe. Only numeric results
// cross the WebView boundary. Marks disappear with their owning document.
function _ordinaryFork(step, phase) {
  const find = (id) => document.querySelector('[data-testid="' + id + '"]');
  const el = (id) => find('chat-fixture-' + id);
  const marked = (key) =>
    performance.getEntriesByName('forking-' + key).length > 0;
  const mark = (key) => performance.mark('forking-' + key);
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
  const check = (ok) => (ok ? 1 : 0);
  const workspace = find('chat-clear-workspace');
  const context = find('chat-clear-context');
  const confirm = find('chat-clear-confirm');
  const clear = (key, whole = false) => {
    if (marked(key + 'ok'))
      return !confirm && painted(find('chat-clear-notice'));
    return (
      press(key, whole ? workspace : context) &&
      document.activeElement === find('chat-clear-cancel') &&
      press(key + 'ok', confirm, true)
    );
  };
  const add = find('chat-fork-example');
  const fork = el('fork');
  const exampleTitle = 'Offline fork example';
  const childTitle = 'Forked chat';
  const owner = phase === 'bounds' ? 6 : 1;
  const example = () =>
    selected(owner) &&
    !add &&
    painted(find('chat-example-notice')) &&
    complete('Show an offline fork example.', 0) &&
    el('send').disabled;
  const pending = (lost = false) => {
    const hint = el('pending');
    return (
      ready() &&
      painted(el('empty')) &&
      !turns.length &&
      !el('resume') &&
      !add &&
      !fork &&
      painted(hint) &&
      hint.textContent.includes('source is unavailable') === lost &&
      context?.disabled &&
      (lost
        ? hint.textContent.startsWith(
            'Pending offline fork — execution unavailable',
          ) &&
          el('send').disabled &&
          el('send').type === 'submit'
        : hint.textContent.startsWith('Pending offline fork.') &&
          hint.textContent.includes('branch point once') &&
          el('send').type === 'button' &&
          el('send').textContent.trim() === 'Send first message' &&
          el('send').disabled ===
            (!input.value ||
              (step === 'rename' && painted(find('chat-context-name-input')))))
    );
  };
  const create = (key) => press(key, fork, true);
  const blocked = (key, value, first = false) => {
    if (!fill(value) || el('send')?.disabled === first) return false;
    if (marked(key)) return input.value === value && !el('stop');
    mark(key);
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    );
    if (!first) el('send').click();
    input.form.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    return false;
  };
  const parentDraft = 'One draft',
    childDraft = 'Other draft';
  if (step === 'empty')
    return check(
      labels('Untitled') &&
        selected(0) &&
        empty() &&
        !fork &&
        painted(add) &&
        !add.disabled &&
        context?.disabled &&
        workspace?.disabled,
    );
  if (step === 'normal')
    return check(
      send('normal', source) &&
        complete(source, 0) &&
        labels(source) &&
        painted(add) &&
        !fork,
    );
  if (step.startsWith('add')) {
    const n = Number(step.slice(3));
    return check(
      press(step, find('chat-new'), true) &&
        tabs.length === n &&
        selected(n - 1) &&
        empty() &&
        painted(add),
    );
  }
  if (step === 'example')
    return check(
      press(step, add, true) &&
        tabs.length === owner + 1 &&
        example() &&
        title(owner)?.textContent.trim() === exampleTitle &&
        painted(fork) &&
        !fork.disabled,
    );
  if (step === 'draft') return check(example() && blocked(step, parentDraft));
  if (step === 'fork')
    return check(
      create(step) &&
        tabs.length === owner + 2 &&
        selected(owner + 1) &&
        pending() &&
        !input.value &&
        title(owner + 1)?.textContent.trim() === childTitle,
    );
  if (step === 'child')
    return check(pending() && blocked(step, childDraft, true));
  if (step === 'parent')
    return check(
      select(step, 1) &&
        example() &&
        input.value === parentDraft &&
        painted(fork),
    );
  if (step === 'rename')
    return check(
      select('child-again', 2) &&
        pending() &&
        input.value === childDraft &&
        rename(childTitle) &&
        labels(source, exampleTitle, 'Custom') &&
        input.value === childDraft,
    );
  if (step === 'cancel')
    return check(
      close(step, 2, true) &&
        !find('chat-close-confirm') &&
        selected(2) &&
        pending() &&
        input.value === childDraft,
    );
  if (step === 'close')
    return check(
      close(step, 2) &&
        labels(source, exampleTitle) &&
        example() &&
        input.value === parentDraft,
    );
  if (step === 'again') {
    if (!create(step) || !pending() || !selected(2)) return 0;
    if (!marked('clean-child')) {
      if (input.value) return 253;
      mark('clean-child');
    }
    return check(fill(childDraft));
  }
  if (step === 'sibling') {
    if (
      !marked(step) &&
      (!select('back', 1) || !example() || input.value !== parentDraft)
    )
      return 0;
    return check(
      create(step) &&
        labels(source, exampleTitle, childTitle, childTitle) &&
        selected(3) &&
        pending() &&
        !input.value,
    );
  }
  if (step === 'reloaded') {
    if (
      marked('example') ||
      !press(
        'select',
        document.querySelector('[data-workspace-id="dev-workspace"] button'),
      )
    )
      return 0;
    if (el('error')) press('retry', el('refresh'));
    if (!ready() || input.value || add || !selected(0)) return 0;
    return check(
      phase === 'exercise'
        ? labels(source, exampleTitle, childTitle, childTitle) &&
            complete(source, 0) &&
            !fork
        : labels('Untitled', childTitle) && empty(),
    );
  }
  if (step === 'clearother')
    return check(clear(step) && empty() && !fork && !add);
  if (step === 'clearsource') {
    if (
      !marked(step) &&
      (!select('tosource', 1) || !example() || !painted(fork))
    )
      return 0;
    return check(
      clear(step) &&
        empty() &&
        selected(1) &&
        !fork &&
        !add &&
        !find('chat-example-notice'),
    );
  }
  if (step === 'orphan')
    return check(
      select(step, 2) &&
        pending(true) &&
        (phase === 'exercise'
          ? blocked('orphanDraft', childDraft)
          : !input.value),
    );
  if (step === 'fresh')
    return check(
      select('fresh-tab', 1) &&
        send(step, 'Fresh') &&
        stopped('halt', 'Fresh') &&
        interrupted('Fresh') &&
        !fork,
    );
  if (step === 'resume')
    return check(
      press(step, el('resume'), true) &&
        complete(prompt, 1) &&
        row(0, 'interrupted', 'Development', 'Fresh') &&
        !fork &&
        !add,
    );
  if (step === 'detach')
    return check(
      close(step, 1) &&
        labels('Untitled', childTitle) &&
        pending(true) &&
        !workspace.disabled,
    );
  if (step === 'whole')
    return check(
      select('remaining', 1) &&
        clear(step, true) &&
        pending(true) &&
        workspace.disabled,
    );
  if (step === 'only')
    return check(close(step, 0) && labels(childTitle) && pending(true));
  if (step === 'replace')
    return check(
      close(step, 0) &&
        labels('Untitled') &&
        selected(0) &&
        empty() &&
        !fork &&
        !add,
    );
  if (step === 'limit')
    return check(
      select(step, owner) &&
        example() &&
        tabs.length === 8 &&
        !fork &&
        find('chat-new')?.disabled,
    );
  if (step === 'shutdown')
    return check(select('initial', 0) && send(step, 'Quit') && partial('Quit'));
  if (step === 'fault') {
    press(step, phase.startsWith('example-') ? add : fork, true);
    return check(
      marked(step) &&
        painted(el('refresh')) &&
        !el('refresh').disabled &&
        !el('pending') &&
        !find('chat-example-notice') &&
        !turns.length &&
        !fork,
    );
  }
  if (step === 'recover') {
    if (!press(step, el('refresh')) || !ready()) return 0;
    const committed = phase.endsWith('-after') || phase.endsWith('-ack');
    if (phase.startsWith('example-'))
      return check(
        selected(0) &&
          empty() &&
          (committed
            ? labels('Untitled', exampleTitle) && !add
            : labels('Untitled') && painted(add)),
      );
    return check(
      example() &&
        painted(fork) &&
        (committed
          ? labels('Untitled', exampleTitle, childTitle)
          : labels('Untitled', exampleTitle)),
    );
  }
  if (step === 'restored')
    return check(
      select(step, phase.startsWith('fork-') ? 2 : 1) &&
        (phase.startsWith('fork-') ? pending() : example() && painted(fork)),
    );
  return 255;
}
