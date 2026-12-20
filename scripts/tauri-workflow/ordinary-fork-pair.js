// A local function inside the private comparison probe. Only numeric results
// cross the WebView boundary. Marks disappear with their owning document.
function _ordinaryForkPair(step, phase) {
  const find = (id) => document.querySelector('[data-testid="' + id + '"]');
  const el = (id) => find('chat-fixture-' + id);
  const marked = (key) =>
    performance.getEntriesByName('fork-pair-' + key).length > 0;
  const mark = (key) => performance.mark('fork-pair-' + key);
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
  if (step === 'seed') {
    if (!marked(step) && (!pending() || !send(step, 'Branch'))) return 0;
    return check(complete('Branch', 0) && !el('pending') && !input.value);
  }
  if (step === 'extra') {
    if (!marked(step) && (!choose(1) || !parent())) return 0;
    return check(press(step, el('fork')) && selected(3) && pending());
  }
  if (step === 'sibling') {
    if (!marked(step) && (!pending() || !send(step, 'Sibling'))) return 0;
    return check(complete('Sibling', 0) && !el('pending') && !input.value);
  }

  // Tab indices locate controls only. Check the unique first exchange before
  // every action. Native dispatch IDs and committed rows establish identity.
  const target = phase.endsWith('-b') || phase === 'late';
  const owner = (b) => (b ? 3 : 2);
  const question = (b) => (b ? 'Bravo' : source);
  const first = (b) => (b ? 'Sibling' : 'Branch');
  const index = (b) =>
    b && phase === 'close-a' && tabs.length === 3 ? 2 : owner(b);
  const visible = (b) =>
    selected(index(b)) &&
    row(0, 'completed', 'Development offline reply ready.', first(b));
  const visit = (b) => choose(index(b)) && visible(b);
  const both = () =>
    tabs.length === 4 &&
    busy(2) &&
    busy(3) &&
    tabs.slice(0, 2).every((t) => t.getAttribute('aria-busy') === 'false') &&
    newButton?.disabled;
  const submitted = step === 'bravo' || step.endsWith('-b');
  const number = submitted ? '2' : '1';
  if (step === 'alpha' || step === 'bravo') {
    if (
      !marked(step) &&
      (!visit(submitted) ||
        !complete(first(submitted), 0) ||
        !send(step, question(submitted)))
    )
      return 0;
    if (
      phase.startsWith('admit' + number + '-') ||
      phase.startsWith('capture' + number + '-') ||
      (phase === 'provisional' && submitted)
    )
      return check(failed());
    if (
      phase === 'reordered' ||
      (phase === 'provisional' && !submitted) ||
      (phase === 'overtake' && submitted)
    )
      return check(visible(submitted) && busy(index(submitted)));
    return check(visible(submitted) && partial(question(submitted), 1));
  }
  if (step === 'both' || step === 'back') {
    const b = (step === 'both') !== (phase === 'ba');
    return check(visit(b) && both() && partial(question(b), 1));
  }
  if (step === 'third') {
    if (!choose(0) || !fill(draft)) return 0;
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
      choose(0) && ready() && input.value === draft && !turns.length,
    );
  if (step === 'completed-a' || step === 'completed-b') {
    if (!visit(submitted)) return 0;
    if (phase === 'stream' || phase === 'stop-' + (submitted ? 'b' : 'a'))
      return check(
        complete(prompt, 2) &&
          row(1, 'interrupted', 'Development', question(submitted)) &&
          input.value === question(submitted) + ' draft',
      );
    return check(complete(question(submitted), 1));
  }
  if (step === 'stop' || step === 'force') {
    if (!visit(target) || !press(step + '-stop', el('stop'))) return 0;
    if (step === 'force' && !press('forced', el('force'))) return 0;
    return check(interrupted(question(target), 1) && busy(owner(!target)));
  }
  if (step === 'resume-a' || step === 'resume-b') {
    const value = question(submitted) + ' draft';
    if (
      !marked(step) &&
      (!visit(submitted) ||
        !interrupted(question(submitted), 1) ||
        !fill(value))
    )
      return 0;
    return check(
      press(step, el('resume'), true) &&
        visible(submitted) &&
        partial(prompt, 2) &&
        row(1, 'interrupted', 'Development', question(submitted)) &&
        input.value === value &&
        (phase === 'stream' && !submitted ? busy(2) : both()),
    );
  }
  if (step === 'resume-back')
    return check(
      visit(false) &&
        both() &&
        partial(prompt, 2) &&
        input.value === 'Alpha draft',
    );
  if (step === 'cancel')
    return check(
      visit(target) &&
        close(step, owner(target), true) &&
        !find('chat-close-confirm') &&
        both() &&
        partial(question(target), 1),
    );
  if (step === 'open-close')
    return check(
      visible(target) &&
        press(step, find('chat-context-close-' + owner(target))) &&
        document.activeElement === find('chat-close-cancel') &&
        both(),
    );
  if (step === 'confirm') {
    if (
      !press(step, find('chat-close-confirm')) ||
      tabs.length !== 3 ||
      find('chat-close-confirm')
    )
      return 0;
    if (phase === 'late') return check(tabs.every((_, i) => !busy(i)));
    return check(
      visit(!target) && busy(index(!target)) && partial(question(!target), 1),
    );
  }
  if (step === 'replace') {
    if (!marked('preserved')) {
      if (!choose(0) || input.value !== draft) return 0;
      mark('preserved');
    }
    if (!send(step, 'Again')) return 0;
    return check(partial('Again', 0) && busy(0) && busy(3) && !busy(2));
  }
  if (step === 'replaced')
    return check(choose(0) && complete('Again', 0) && !input.value);
  if (step === 'again') {
    if (
      !marked(step) &&
      (!visit(false) || !interrupted(source, 1) || !send(step, 'Again'))
    )
      return 0;
    return check(partial('Again', 2));
  }
  if (step === 'missing') {
    if (!visit(true) || !fill('Child draft')) return 0;
    if (
      !busy(2) ||
      !row(1, 'interrupted', '', 'Bravo') ||
      el('resume') ||
      !el('send')?.disabled
    )
      return 253;
    if (!marked(step)) {
      mark(step);
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      return 0;
    }
    return check(input.value === 'Child draft' && !el('stop'));
  }
  if (step === 'rebuild') {
    if (!visible(true) || !row(1, 'interrupted', '', 'Bravo') || busy(2))
      return 0;
    return check(
      press(step, el('resume'), true) &&
        partial(prompt, 2) &&
        input.value === 'Child draft',
    );
  }
  if (step === 'rebuilt')
    return check(
      visible(true) &&
        complete(prompt, 2) &&
        row(1, 'interrupted', '', 'Bravo') &&
        input.value === 'Child draft' &&
        !busy(2) &&
        !busy(3),
    );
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
    if (!visit(submitted) || !ready()) return 0;
    const q = question(submitted);
    if (
      (/^(admit1|capture1)/u.test(phase) && submitted) ||
      ['admit' + number + '-before', 'admit' + number + '-during'].includes(
        phase,
      )
    )
      return check(
        complete(first(submitted), 0) &&
          input.value === (phase.startsWith('admit' + number) ? q : ''),
      );
    if (
      phase === 'finish2-after' ||
      (!submitted &&
        [
          'finish1-after',
          'finish2-before',
          'finish2-during',
          'overtake',
        ].includes(phase))
    )
      return check(complete(q, 1));
    const text = phase.startsWith('finish' + number)
      ? 'Development offline reply ready.'
      : phase.startsWith('admit' + number) ||
          phase.startsWith('capture' + number) ||
          phase === 'provisional' ||
          (phase === 'overtake' && submitted)
        ? ''
        : 'Development';
    return check(
      turns.length === 2 &&
        row(1, 'interrupted', text, q) &&
        painted(el('resume')) &&
        !el('resume').disabled,
    );
  }
  return 255;
}
