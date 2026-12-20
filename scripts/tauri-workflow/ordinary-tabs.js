// A local function inside the private comparison probe. Only numeric results
// cross the WebView boundary. Marks disappear with their owning document.
function _ordinaryTabs(step, phase) {
  const find = (id) => document.querySelector('[data-testid="' + id + '"]');
  const el = (id) => find('chat-fixture-' + id);
  const marked = (key) =>
    performance.getEntriesByName('tabs-' + key).length > 0;
  const mark = (key) => performance.mark('tabs-' + key);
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
  const rename = (label) => {
    if (
      !press(
        'rename',
        document.querySelector('button[aria-label="Rename ' + label + '"]'),
      )
    )
      return false;
    if (marked('save')) return true;
    const field = find('chat-context-name-input');
    if (!painted(field)) return false;
    if (field.value !== '  Custom  ') {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      ).set.call(field, '  Custom  ');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      return false;
    }
    mark('save');
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    return false;
  };
  const stopped = (key, q, n = 0) =>
    (marked(key) || partial(q, n)) && press(key, el('stop'));
  const first = () => row(0, 'interrupted', 'Development', source);
  const check = (ok) => (ok ? 1 : 0);
  const done = () =>
    complete(prompt, 2) &&
    first() &&
    row(1, 'interrupted', 'Development', prompt);
  const newButton = find('chat-new');
  if (step === 'empty')
    return check(
      labels('Untitled') &&
        selected(0) &&
        empty() &&
        el('notice')?.textContent.trim() === 'Offline simulated chat' &&
        painted(newButton),
    );
  if (step.startsWith('add')) {
    const count = Number(step.slice(3));
    return check(
      press(step, newButton, true) &&
        tabs.length === count &&
        selected(count - 1) &&
        empty(),
    );
  }
  if (step === 'limit') {
    if (!newButton?.disabled || tabs.length !== 8) return 253;
    newButton.click();
    return 1;
  }
  if (step.startsWith('remove')) {
    const [count, i] = step.slice(6).split('-').map(Number);
    if (!marked(step) && !select(step + '-selected', i)) return 0;
    if (!close(step, i)) return 0;
    return check(
      tabs.length === Math.max(1, count - 1) &&
        selected(Math.max(0, Math.min(i, count - 2))) &&
        empty() &&
        !find('chat-close-confirm') &&
        !newButton?.disabled,
    );
  }
  if (step === 'seed')
    return check(
      send('seed', source) &&
        stopped('seedstop', source) &&
        interrupted(source) &&
        labels(source) &&
        !input.value,
    );
  if (step === 'new')
    return check(
      press('new', newButton, true) &&
        labels(source, 'Untitled') &&
        selected(1) &&
        empty(),
    );
  if (step === 'rename')
    return check(
      rename('Untitled') && labels(source, 'Custom') && selected(1) && empty(),
    );
  if (step === 'second')
    return check(
      send('second', 'Bravo') &&
        stopped('stopsecond', 'Bravo') &&
        interrupted('Bravo') &&
        labels(source, 'Bravo'),
    );
  if (step === 'switch') {
    if (!send('switch', 'Bravo')) return 0;
    if (!marked('tofirst') && !partial('Bravo')) return 0;
    if (!marked('back')) {
      if (!select('tofirst', 0) || !fill(draft)) return 0;
      if (!first() || turns.length !== 1 || !newButton?.disabled) return 253;
      // T50 grants both actions independently. Leave this draft intact
      // while the concurrent package exercises the actual second start.
      if (
        !painted(el('send')) ||
        el('send').disabled ||
        !painted(el('resume')) ||
        el('resume').disabled
      )
        return 0;
    }
    if (!marked('sibling')) {
      if (!select('back', 1) || !stopped('switchstop', 'Bravo')) return 0;
      if (!interrupted('Bravo') || !fill('Sibling draft')) return 0;
      if (
        !labels(source, 'Custom') ||
        !tabs.every((t) =>
          t.getAttribute('aria-label')?.includes('interrupted'),
        )
      )
        return 253;
    }
    return check(
      select('sibling', 0) && interrupted(source) && input.value === draft,
    );
  }
  if (step === 'force') {
    if (
      !press('resume', el('resume'), true) ||
      !stopped('resumestop', prompt, 1) ||
      !press('force', el('force'))
    )
      return 0;
    return check(interrupted(prompt, 1) && first() && input.value === draft);
  }
  if (step === 'complete') {
    if (!press('again', el('resume'), true)) return 0;
    if (partial(prompt, 2) && !marked('delta')) mark('delta');
    if (!marked('b')) {
      if (!done()) return 0;
      if (!marked('delta') || input.value !== draft) return 253;
    }
    return check(
      select('b', 1) && interrupted('Bravo') && input.value === 'Sibling draft',
    );
  }
  if (step === 'reloaded') {
    if (
      marked('seed') ||
      !press(
        'select',
        document.querySelector('[data-workspace-id="dev-workspace"] button'),
      )
    )
      return 0;
    if (el('error')) press('retry', el('refresh'));
    return check(
      labels(source, 'Custom') && selected(0) && done() && !input.value,
    );
  }
  if (step === 'detach') {
    if (!marked('detach') && (!select('selectb', 1) || !interrupted('Bravo')))
      return 0;
    return check(
      close('detach', 0) &&
        labels('Custom') &&
        selected(0) &&
        interrupted('Bravo') &&
        !input.value,
    );
  }
  if (step === 'next')
    return check(
      send('next', 'Bravo next') &&
        complete('Bravo next', 1) &&
        row(0, 'interrupted', 'Development', 'Bravo') &&
        labels('Custom'),
    );
  if (step === 'shutdown')
    return check(send('shutdown', 'Bravo') && partial('Bravo'));
  if (
    step === 'active' ||
    (step === 'fault' && ['active-terminal', 'post-frame'].includes(phase))
  ) {
    if (!marked('more') && !selected(0) && !select('activeowner', 0)) return 0;
    if (!send('more', 'More')) return 0;
    if (!marked('cancel') && !partial('More', 1)) return 0;
    if (!close('cancel', 0, true)) return 0;
    if (!marked('stopowner')) {
      if (phase === 'background') {
        if (!select('activebg', 1) || !fill('Kept')) return 0;
      } else if (!partial('More', 1)) return 0;
    }
    if (!close('stopowner', 0)) return 0;
    if (step === 'active')
      return check(
        labels('Untitled') &&
          selected(0) &&
          ready() &&
          !turns.length &&
          el('empty') &&
          input.value === (phase === 'background' ? 'Kept' : ''),
      );
  }
  if (step === 'fault') {
    if (phase.startsWith('create-')) press('create', newButton);
    else if (phase.startsWith('rename-')) rename(source);
    else if (phase.startsWith('close-') || phase.startsWith('last-'))
      close('remove', 0);
    else if (phase === 'send') send('fault', 'Bravo');
    else if (
      phase === 'resume' &&
      !marked('badresume') &&
      select('faulta', 0) &&
      interrupted(source)
    )
      press('badresume', el('resume'));
    return check(painted(el('refresh')) && !el('refresh').disabled);
  }
  if (step === 'recover') {
    if (!press('recover', el('refresh')) || !ready()) return 0;
    if (phase === 'last-after' || phase === 'close-after')
      return check(labels('Untitled') && empty());
    const two = [
      'send',
      'resume',
      'active-terminal',
      'post-frame',
      'create-after',
      'close-before',
    ].includes(phase);
    const names = [phase === 'rename-after' ? 'Custom' : source];
    if (two)
      names.push(['send', 'resume'].includes(phase) ? 'Bravo' : 'Untitled');
    if (!labels(...names)) return 254;
    const target = phase === 'send' ? 1 : 0;
    if (!selected(target) && !select('recoveredtab', target)) return 0;
    if (phase === 'send') return check(interrupted('Bravo'));
    if (phase === 'resume' || ['active-terminal', 'post-frame'].includes(phase))
      return check(
        first() && interrupted(phase === 'resume' ? prompt : 'More', 1),
      );
    return check(interrupted(source));
  }
  return 255;
}
