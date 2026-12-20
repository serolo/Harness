// A local function inside the private comparison probe. Only numeric results
// cross the WebView boundary. Marks disappear with their owning document.
function _ordinaryForkFirst(step, phase, diagnose = false) {
  const find = (id) => document.querySelector('[data-testid="' + id + '"]');
  const el = (id) => find('chat-fixture-' + id);
  const marked = (key) =>
    performance.getEntriesByName('fork-first-established-' + key).length > 0;
  const mark = (key) => performance.mark('fork-first-established-' + key);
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
  const question = (b) => (b ? 'Bravo' : source);
  const owner = (b) => (b ? 3 : 2);
  const offset = (b) => (b ? 0 : 1);
  const index = (b) =>
    b && phase === 'close-a' && tabs.length === 4 ? 2 : owner(b);
  const child = step === 'bravo' || step.endsWith('-b');
  const q = question(child);
  const resumed = phase === 'stream' || phase === 'stop-' + (child ? 'b' : 'a');
  // Read-only observations of a pending poll. Never activate controls,
  // change selection, or count this second observation as proof.
  if (diagnose) {
    const seed = step === 'seed';
    if (!seed && step !== 'completed-a' && step !== 'completed-b') return 0;
    if (!selected(index(child))) return 100;
    if (seed && !marked(step)) return 101;
    const n = seed ? 0 : offset(child) + Number(resumed);
    const turn = turns[n];
    if (el('refresh')) return 104;
    if (el('resume')) return 105;
    if (el('interrupted')) return 106;
    if (turns.length !== n + 1) return 107;
    if (!painted(turn)) return 108;
    if (turn.dataset.status === 'streaming') return 109;
    if (turn.dataset.status !== 'completed') return 110;
    if (
      message(turn, 'chat-user-message-bubble') !==
      (seed ? 'Branch' : resumed ? prompt : q)
    )
      return 111;
    if (message(turn, 'chat-text') !== 'Development offline reply ready.')
      return 112;
    if (!painted(el('send'))) return 102;
    if (!input || input.readOnly) return 103;
    if (seed && el('pending')) return 113;
    if (input.value !== (!seed && resumed ? q + ' draft' : '')) return 114;
    if (
      !seed &&
      !child &&
      !row(0, 'completed', 'Development offline reply ready.', 'Branch')
    )
      return 115;
    if (
      !seed &&
      resumed &&
      !row(offset(child), 'interrupted', 'Development', q)
    )
      return 116;
    return 117;
  }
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
  if (step === 'extra' || step === 'extra2') {
    if (!marked(step) && (!choose(1) || !parent())) return 0;
    return check(
      press(step, el('fork')) &&
        selected(step === 'extra' ? 3 : 4) &&
        pending(),
    );
  }
  const fault = phase.replace(/^e-/u, '');
  const establishedFault = phase.startsWith('e-');
  const reversed = phase === 'ba' || phase === 'reordered' || establishedFault;
  const target = phase.endsWith('-b') || phase === 'late';
  const visit = (b) =>
    choose(index(b)) &&
    selected(index(b)) &&
    (b || row(0, 'completed', 'Development offline reply ready.', 'Branch'));
  const both = () =>
    tabs.length === 5 &&
    busy(2) &&
    busy(3) &&
    [0, 1, 4].every((i) => tabs[i].getAttribute('aria-busy') === 'false') &&
    newButton?.disabled;
  if (step === 'alpha' || step === 'bravo') {
    if (!marked(step)) {
      if (
        !visit(child) ||
        !ready() ||
        turns.length !== offset(child) ||
        !fill(q)
      )
        return 0;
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
    if (child !== establishedFault && /^(claim|admit|capture)-/u.test(fault))
      return check(failed());
    if (
      (child && ['reordered', 'overtake'].includes(phase)) ||
      (!child && phase === 'delayed')
    )
      return check(busy(owner(child)));
    return check(selected(owner(child)) && partial(q, offset(child)));
  }
  if (step === 'both' || step === 'back') {
    const b = (step === 'both') !== reversed;
    return check(visit(b) && both() && partial(question(b), offset(b)));
  }
  if (step === 'third' || step === 'deny-first') {
    // Even after F has captured its handle, a second first Send must be
    // disabled while a free slot exists. Verify the same draft again at capacity.
    if (!choose(4) || (!marked(step) && !fill(draft))) return 0;
    const occupancy =
      step === 'third' ? both() : busy(3) && !busy(2) && newButton?.disabled;
    if (
      !occupancy ||
      turns.length ||
      !painted(el('send')) ||
      !el('send').disabled
    )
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
  const held = step === 'survivor-a' || step === 'survivor-b';
  if (held || step === 'completed-a' || step === 'completed-b') {
    if (!visit(child)) return 0;
    const n = offset(child) + Number(resumed);
    const expected = resumed ? prompt : q;
    // Saving and tab changes can paint intermediate controls. Only signal
    // a final failure for an enabled Refresh or the exact requested turn.
    if (failed()) return 241;
    const turn = turns[n];
    if (
      painted(turn) &&
      message(turn, 'chat-user-message-bubble') === expected
    ) {
      if (turn.dataset.status === 'error') return 242;
      if (turn.dataset.status === 'interrupted') return 243;
      if (held && turn.dataset.status === 'completed') return 244;
    }
    if (held) {
      // The other reply has been confirmed. This one must still have
      // its original first delta and be the sole active tab before release.
      const phases = child
        ? ['ab', 'ba', 'delayed', 'stream']
        : ['reverse', 'reordered', 'replace'];
      return check(
        phases.includes(phase) &&
          tabs.length === 5 &&
          tabs.every((tab, i) =>
            i === owner(child)
              ? busy(i)
              : !selected(i) && tab.getAttribute('aria-busy') === 'false',
          ) &&
          newButton?.disabled &&
          partial(expected, n) &&
          (!resumed ||
            (row(offset(child), 'interrupted', 'Development', q) &&
              input.value === q + ' draft')),
      );
    }
    if (resumed)
      return check(
        complete(expected, n) &&
          row(offset(child), 'interrupted', 'Development', q) &&
          input.value === q + ' draft',
      );
    return check(complete(q, offset(child)) && !input.value);
  }
  if (step === 'stop' || step === 'force') {
    if (!visit(target) || !press(step + '-stop', el('stop'))) return 0;
    if (step === 'force' && !press('forced', el('force'))) return 0;
    return check(
      interrupted(question(target), offset(target)) && busy(owner(!target)),
    );
  }
  if (step === 'resume-a' || step === 'resume-b') {
    const value = q + ' draft';
    if (
      !marked(step) &&
      (!visit(child) || !interrupted(q, offset(child)) || !fill(value))
    )
      return 0;
    return check(
      press(step, el('resume'), true) &&
        selected(owner(child)) &&
        partial(prompt, 1 + offset(child)) &&
        row(offset(child), 'interrupted', 'Development', q) &&
        input.value === value &&
        (phase === 'stream' && !child ? busy(2) : both()),
    );
  }
  if (step === 'resume-back')
    return check(
      visit(false) &&
        both() &&
        partial(prompt, 1 + offset(child)) &&
        input.value === 'Alpha draft',
    );
  if (step === 'cancel')
    return check(
      visit(target) &&
        close(step, owner(target), true) &&
        !find('chat-close-confirm') &&
        both() &&
        partial(question(target), offset(target)),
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
        tabs.length === 5 &&
          !find('chat-close-confirm') &&
          tabs.every((_, i) => !busy(i)),
      );
    }
    if (
      !press(step, find('chat-close-confirm')) ||
      tabs.length !== 4 ||
      find('chat-close-confirm')
    )
      return 0;
    return check(
      visit(!target) &&
        busy(index(!target)) &&
        partial(question(!target), offset(!target)),
    );
  }
  if (step === 'replace') {
    if (!marked('preserved')) {
      if (!choose(4) || !pending() || input.value !== draft) return 0;
      mark('preserved');
    }
    if (!send(step, 'Again')) return 0;
    return check(partial('Again') && busy(4) && busy(2) && !busy(3));
  }
  if (step === 'replaced')
    return check(choose(4) && complete('Again', 0) && !input.value);
  if (step === 'fault') return check(failed());
  if (step === 'recover')
    return check(
      press('recover', el('refresh')) && ready() && tabs.length === 5,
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
    return check(ready() && tabs.length === 5 && input.value === '');
  }
  if (step === 'after-a' || step === 'after-b') {
    if (!visit(child) || !ready()) return 0;
    if (child === establishedFault)
      return check(
        phase === 'overtake'
          ? complete(q, offset(child))
          : interrupted(q, offset(child)),
      );
    if (establishedFault && ['admit-before', 'admit-during'].includes(fault))
      return check(complete('Branch', 0) && input.value === q);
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
    if (fault === 'finish-after') return check(complete(q, offset(child)));
    const text = fault.startsWith('finish-')
      ? 'Development offline reply ready.'
      : fault === 'admit-after' || fault.startsWith('capture-')
        ? ''
        : 'Development';
    return check(
      turns.length === offset(child) + 1 &&
        row(offset(child), 'interrupted', text, q) &&
        painted(el('resume')) &&
        !el('resume').disabled,
    );
  }
  return 255;
}
