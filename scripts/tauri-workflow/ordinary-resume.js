// A local function inside the private comparison probe. Only numeric results
// cross the WebView boundary. Marks disappear with their owning document.
function _ordinaryResume(step, phase) {
  const find = (id) => document.querySelector('[data-testid="' + id + '"]');
  const el = (id) => find('chat-fixture-' + id);
  const marked = (key) =>
    performance.getEntriesByName('resume-' + key).length > 0;
  const mark = (key) => performance.mark('resume-' + key);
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
  const text = () => el('transcript')?.textContent ?? '';
  const source = 'Recovery sample';
  const prompt =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  const draft = 'Draft pending';
  const edited = 'Edited draft';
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
  const partial = (n) =>
    painted(el('stop')) &&
    turns.length === n + 1 &&
    row(n, 'streaming', 'Development');
  const interrupted = (n, answer = 'Development') =>
    painted(el('interrupted')) &&
    painted(el('resume')) &&
    painted(el('send')) &&
    turns.length === n + 1 &&
    row(n, 'interrupted', answer);
  const complete = (n, question = prompt) =>
    painted(el('send')) &&
    !el('resume') &&
    !el('interrupted') &&
    turns.length === n + 1 &&
    row(n, 'completed', 'Development offline reply ready.', question);
  const resume = (key) => press(key, el('resume'), true);
  // The shared private switch fixture inserts a second, inert workspace here.
  if (step === 'damage') {
    return 255;
  }
  if (step === 'seed') {
    if (!marked('seed')) {
      if (!el('empty') || !input) return 0;
      if (
        el('resume') ||
        turns.length ||
        el('notice')?.textContent.trim() !== 'Offline simulated chat'
      )
        return 253;
      if (fill(source)) press('seed', el('send'));
      return 0;
    }
    if (phase === 'send')
      return el('refresh') && !el('refresh').disabled ? 1 : 0;
    if (!marked('seed-stop') && !partial(0)) return 0;
    if (!press('seed-stop', el('stop'))) return 0;
    return interrupted(0) && !input.value ? 1 : 0;
  }
  if (step === 'reloaded') {
    if (marked('seed')) return 0;
    if (
      !press(
        'select',
        document.querySelector('[data-workspace-id="dev-workspace"] button'),
      )
    )
      return 0;
    if (el('error')) press('retry', el('refresh'));
    return interrupted(0) && !input.value ? 1 : 0;
  }
  if (step === 'fault') {
    if (!marked('fault')) {
      if (interrupted(0) && fill(draft)) resume('fault');
      return 0;
    }
    return el('refresh') && !el('refresh').disabled && input?.value === draft
      ? 1
      : 0;
  }
  if (step === 'recover') {
    if (!press('refresh', el('refresh'))) return 0;
    if (el('error')) return 254;
    if (!painted(el('send'))) return 0;
    if (
      input.value !== (phase === 'send' ? '' : draft) ||
      !row(0, 'interrupted', 'Development')
    )
      return 251;
    if (phase === 'terminal') return complete(1) ? 1 : 254;
    if (phase === 'started' || phase === 'delta')
      return interrupted(1, phase === 'started' ? '' : 'Development') ? 1 : 254;
    return interrupted(0) ? 1 : 254;
  }
  if (step === 'stop' || step === 'force' || step === 'shutdown') {
    const n = step === 'force' ? 2 : 1;
    if (!marked(step)) {
      if (!interrupted(n - 1)) return 0;
      if (n === 1 && !fill(draft)) return 0;
      if (n === 2 && input.value !== edited) return 251;
      resume(step);
      return 0;
    }
    if (!marked('cancel' + step)) {
      if (!partial(n)) return 0;
      if (step === 'shutdown') return input.value === draft ? 1 : 251;
      if (n === 1) {
        if (!marked('edit')) {
          if (input.value !== draft) return 251;
          mark('edit');
        }
        if (!fill(edited)) return 0;
      }
      press('cancel' + step, el('stop'));
      return 0;
    }
    if (step === 'force' && !press('forced', el('force'))) return 0;
    return interrupted(n) && input.value === edited ? 1 : 0;
  }
  if (step === 'complete') {
    const n =
      phase === 'exercise'
        ? 3
        : phase === 'delta' || phase === 'started'
          ? 2
          : 1;
    const retained = phase === 'exercise' ? edited : draft;
    if (!marked('complete')) {
      if (!interrupted(n - 1, phase === 'started' ? '' : 'Development'))
        return 0;
      if (
        ['reload', 'send', 'visible', 'missing'].includes(phase) &&
        !fill(draft)
      )
        return 0;
      if (input.value !== retained) return 251;
      resume('complete');
      return 0;
    }
    if (input && input.value !== retained) return 251;
    if (partial(n) && !marked('delta')) mark('delta');
    if (!el('send') || turns[n]?.dataset.status !== 'completed') return 0;
    if (
      !marked('delta') ||
      !row(0, 'interrupted', 'Development') ||
      text().includes(retained)
    )
      return 253;
    if (!complete(n)) return 254;
    if (phase === 'visible') {
      turns[n].querySelector('[data-testid="chat-text"] p').textContent =
        'Wrong reply';
      return complete(n) ? 253 : 2;
    }
    return 1;
  }
  if (step === 'send-draft') {
    if (!marked('draft')) {
      if (!complete(3) || input.value !== edited) return 251;
      press('draft', el('send'));
      return 0;
    }
    return complete(4, edited) && input.value === '' ? 1 : 0;
  }
  return 255;
}
