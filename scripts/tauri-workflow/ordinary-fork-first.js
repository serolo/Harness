// A local function inside the private comparison probe. Only numeric results
// cross the WebView boundary. Marks disappear with their owning document.
function _ordinaryForkFirst(step, phase) {
  const find = (id) => document.querySelector('[data-testid="' + id + '"]');
  const el = (id) => find('chat-fixture-' + id);
  const marked = (key) =>
    performance.getEntriesByName('fork-first-' + key).length > 0;
  const mark = (key) => performance.mark('fork-first-' + key);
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
  const choose = (index) => selected(index) || select(step + '-tab', index);
  const failed = () => painted(el('refresh')) && !el('refresh').disabled;
  const parent = () =>
    selected(1) &&
    painted(find('chat-example-notice')) &&
    complete('Show an offline fork example.', 0) &&
    painted(el('fork'));
  const pending = () =>
    ready() &&
    !turns.length &&
    painted(el('pending')) &&
    el('send').type === 'button' &&
    el('send').textContent.trim() === 'Send first message';
  if (step === 'example')
    return check(press(step, find('chat-fork-example')) && parent());
  if (step === 'fork')
    return check(
      press(step, el('fork'), true) &&
        selected(2) &&
        pending() &&
        labels('Untitled', 'Offline fork example', 'Forked chat'),
    );
  if (step === 'extra')
    return check(
      press(step, newButton) &&
        selected(3) &&
        empty() &&
        labels('Untitled', 'Offline fork example', 'Forked chat', 'Untitled'),
    );
  const reversed = phase === 'ba' || phase === 'reordered';
  const target = phase.endsWith('-b') || phase === 'late';
  const question = (b) => (b ? 'Bravo' : source);
  const owner = (b) => (b ? 2 : 0);
  const index = (b) =>
    b && phase === 'close-a' && tabs.length === 3 ? 1 : owner(b);
  const visit = (b) => choose(index(b)) && selected(index(b));
  const both = () =>
    tabs.length === 4 &&
    busy(0) &&
    busy(2) &&
    [1, 3].every((i) => tabs[i].getAttribute('aria-busy') === 'false') &&
    newButton?.disabled;
  const child = step === 'bravo' || step.endsWith('-b');
  const q = question(child);
  if (step === 'alpha' || step === 'bravo') {
    if (!marked(step)) {
      if (!visit(child) || !ready() || turns.length || !fill(q)) return 0;
      if (child) {
        if (
          !pending() ||
          el('send').disabled ||
          el('pending').textContent.trim() !==
            'Pending offline fork. Sending the first message uses the branch point once. The original messages stay in the source conversation.'
        )
          return 0;
        if (!marked('intent')) {
          mark('intent');
          input.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Enter',
              bubbles: true,
              cancelable: true,
            }),
          );
          input.form.dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
          );
          return 0;
        }
      }
      if (!send(step, q)) return 0;
    }
    if (child && /^(claim|admit|capture)-/u.test(phase)) return check(failed());
    if (child && ['reordered', 'overtake'].includes(phase))
      return check(busy(2));
    return check(selected(owner(child)) && partial(q));
  }
  if (step === 'both' || step === 'back') {
    const b = (step === 'both') !== reversed;
    return check(visit(b) && both() && partial(question(b)));
  }
  if (step === 'third') {
    if (!choose(3) || (!marked(step) && !fill(draft))) return 0;
    if (!both() || turns.length || !painted(el('send')) || !el('send').disabled)
      return 253;
    if (!marked(step)) {
      mark(step);
      el('send').click();
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      return 0;
    }
    return check(!el('stop') && input.value === draft);
  }
  if (step === 'draft')
    return check(
      choose(tabs.length - 1) &&
        ready() &&
        input.value === draft &&
        !turns.length,
    );
  if (step === 'completed-a' || step === 'completed-b') {
    if (!visit(child)) return 0;
    if (phase === 'stream' || phase === 'stop-' + (child ? 'b' : 'a'))
      return check(
        complete(prompt, 1) &&
          row(0, 'interrupted', 'Development', q) &&
          input.value === q + ' draft',
      );
    return check(complete(q, 0) && !input.value);
  }
  if (step === 'stop' || step === 'force') {
    if (!visit(target) || !press(step + '-stop', el('stop'))) return 0;
    if (step === 'force' && !press('forced', el('force'))) return 0;
    return check(interrupted(question(target)) && busy(owner(!target)));
  }
  if (step === 'resume-a' || step === 'resume-b') {
    const value = q + ' draft';
    if (!marked(step) && (!visit(child) || !interrupted(q) || !fill(value)))
      return 0;
    return check(
      press(step, el('resume'), true) &&
        selected(owner(child)) &&
        partial(prompt, 1) &&
        row(0, 'interrupted', 'Development', q) &&
        input.value === value &&
        (phase === 'stream' && !child ? busy(0) : both()),
    );
  }
  if (step === 'resume-back')
    return check(
      visit(false) &&
        both() &&
        partial(prompt, 1) &&
        input.value === 'Alpha draft',
    );
  if (step === 'cancel')
    return check(
      visit(target) &&
        close(step, owner(target), true) &&
        !find('chat-close-confirm') &&
        both() &&
        partial(question(target)),
    );
  if (step === 'open-close')
    return check(
      selected(owner(target)) &&
        press(step, find('chat-context-close-' + owner(target))) &&
        document.activeElement === find('chat-close-cancel') &&
        both(),
    );
  if (step === 'confirm') {
    if (phase === 'late') {
      if (
        find('chat-close-confirm') &&
        !press(step, find('chat-close-confirm'))
      )
        return 0;
      return check(
        tabs.length === 4 &&
          !find('chat-close-confirm') &&
          tabs.every((_, i) => !busy(i)),
      );
    }
    if (
      !press(step, find('chat-close-confirm')) ||
      tabs.length !== 3 ||
      find('chat-close-confirm')
    )
      return 0;
    return check(
      visit(!target) && busy(index(!target)) && partial(question(!target)),
    );
  }
  if (step === 'replace') {
    if (!marked('preserved')) {
      if (!choose(3) || input.value !== draft) return 0;
      mark('preserved');
    }
    if (!send(step, 'Again')) return 0;
    return check(partial('Again') && busy(3) && busy(2) && !busy(0));
  }
  if (step === 'replaced')
    return check(choose(3) && complete('Again', 0) && !input.value);
  if (step === 'fault') return check(failed());
  if (step === 'recover')
    return check(
      press('recover', el('refresh')) && ready() && tabs.length === 4,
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
    return check(ready() && tabs.length === 4 && input.value === '');
  }
  if (step === 'after-a' || step === 'after-b') {
    if (!visit(child) || !ready()) return 0;
    if (!child)
      return check(phase === 'overtake' ? complete(q, 0) : interrupted(q));
    if (['claim-before', 'claim-during'].includes(phase))
      return check(pending() && input.value === q);
    if (
      ['claim-after', 'admit-before', 'admit-during', 'overtake'].includes(
        phase,
      )
    )
      return check(
        !turns.length &&
          !el('pending') &&
          !el('resume') &&
          el('empty')?.textContent.includes('fresh') &&
          el('send').type === 'submit',
      );
    if (phase === 'finish-after') return check(complete(q, 0));
    const text = phase.startsWith('finish-')
      ? 'Development offline reply ready.'
      : phase === 'admit-after' || phase.startsWith('capture-')
        ? ''
        : 'Development';
    return check(
      turns.length === 1 &&
        row(0, 'interrupted', text, q) &&
        painted(el('resume')) &&
        !el('resume').disabled,
    );
  }
  return 255;
}
