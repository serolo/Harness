// A local function inside the private comparison probe. Only numeric results
// cross the WebView boundary. Marks disappear with their owning document.
function _ordinaryMixed(step, phase) {
  const find = (id) => document.querySelector('[data-testid="' + id + '"]');
  const el = (id) => find('chat-fixture-' + id);
  const marked = (key) =>
    performance.getEntriesByName('mixed-' + key).length > 0;
  const mark = (key) => performance.mark('mixed-' + key);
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
  const established = () =>
    row(0, 'completed', 'Development offline reply ready.', 'Branch');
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
    if (phase === 'pending' || phase === 'siblings') {
      if (!marked(step) && (!choose(1) || !parent())) return 0;
      return check(press(step, el('fork')) && selected(3) && pending());
    }
    return check(
      press(step, newButton) && selected(3) && tabs.length === 4 && empty(),
    );
  }
  if (step === 'sibling') {
    if (!marked(step) && (!pending() || !send(step, 'Sibling'))) return 0;
    return check(complete('Sibling', 0) && !el('pending') && !input.value);
  }
  if (step === 'clear-source') {
    if (!marked(step) && (!choose(1) || !parent())) return 0;
    if (!press(step, find('chat-clear-context'))) return 0;
    if (
      !marked('cleared') &&
      document.activeElement !== find('chat-clear-cancel')
    )
      return 0;
    return check(
      press('cleared', find('chat-clear-confirm')) &&
        painted(find('chat-clear-notice')) &&
        selected(1) &&
        empty() &&
        !el('fork') &&
        !find('chat-example-notice'),
    );
  }
  // The original ordinary chat is tab 0. The application-created child
  // remains tab 2 until a confirmed close changes the displayed order.
  const both = () =>
    tabs.length === 4 &&
    busy(0) &&
    busy(2) &&
    tabs[1].getAttribute('aria-busy') === 'false' &&
    tabs[3].getAttribute('aria-busy') === 'false' &&
    newButton?.disabled;
  const question = (child) => (child ? 'Bravo' : source);
  const owner = (child) => (child ? 2 : 0);
  const n = (child) => Number(child);
  const visible = (child) =>
    selected(owner(child)) && (!child || established());
  const childFirst = phase === 'ba' || phase === 'siblings';
  if (step === 'alpha' || step === 'bravo') {
    const child = step === 'bravo';
    if (
      !marked(step) &&
      (!choose(owner(child)) || !visible(child) || !send(step, question(child)))
    )
      return 0;
    const crashing =
      phase.startsWith('admit' + (child ? '2' : '1')) ||
      (child && phase.startsWith('capture-'));
    return check(crashing ? failed() : partial(question(child), n(child)));
  }
  if (step === 'both' || step === 'back') {
    const child = step === 'both' ? !childFirst : childFirst;
    return check(
      choose(owner(child)) &&
        both() &&
        visible(child) &&
        partial(question(child), n(child)),
    );
  }
  const extraHistory = () =>
    phase === 'siblings' ? complete('Sibling', 0) : !turns.length;
  const incompatible = () =>
    (phase === 'pending' || phase === 'siblings') &&
    tabs.length === 4 &&
    tabs.every((tab, index) =>
      index === owner(childFirst)
        ? busy(index)
        : tab.getAttribute('aria-busy') === 'false',
    ) &&
    newButton?.disabled &&
    painted(title(3)) &&
    title(3).textContent.trim() === 'Forked chat' &&
    (phase === 'siblings' ||
      (pending() &&
        el('pending').textContent.trim() ===
          (step === 'first-offered'
            ? 'Pending offline fork. Sending the first message uses the branch point once. The original messages stay in the source conversation.'
            : 'Pending offline fork. Wait for the current reply to finish before sending your first message.')));
  if (step === 'first-offered') {
    if (!choose(3) || (!marked(step) && !fill(draft))) return 0;
    if (
      phase !== 'pending' ||
      !incompatible() ||
      !extraHistory() ||
      el('send').disabled ||
      el('stop') ||
      input.value !== draft ||
      !input.form
    )
      return 253;
    if (!marked(step)) {
      mark(step);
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
    return 1;
  }
  // The historical denied observation remains available to replay tests.
  // T52 offers an established sibling at one free slot. Do not submit it.
  if (step === 'offered') {
    if (!choose(3) || !fill(draft)) return 0;
    return check(
      phase === 'siblings' &&
        incompatible() &&
        extraHistory() &&
        painted(el('send')) &&
        !el('send').disabled &&
        !el('stop') &&
        input.value === draft,
    );
  }
  if (step === 'third' || step === 'denied') {
    if (!choose(3)) return 0;
    if (!['siblings', 'pending'].includes(phase) || step !== 'third') {
      if (!fill(draft)) return 0;
    }
    if (
      step === 'third' &&
      ['siblings', 'pending'].includes(phase) &&
      !marked(step)
    ) {
      if (input.value !== draft || !el('send')?.disabled) return 253;
      el('send')?.click();
    }
    // Check the incompatible owner while capacity is still available.
    const occupied = step === 'third' ? both() : incompatible();
    if (!occupied || !el('send')?.disabled || !extraHistory()) return 253;
    if (!marked(step)) {
      mark(step);
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      return 0;
    }
    return check(!el('stop') && input.value === draft);
  }
  const closing = phase.startsWith('close-') || phase === 'late';
  const target = phase.endsWith('-b') || phase === 'late';
  const position = (child) => (child && phase === 'close-a' ? 1 : owner(child));
  if (step === 'draft')
    return check(
      choose(closing ? 2 : 3) &&
        ready() &&
        input.value === draft &&
        extraHistory() &&
        (phase !== 'pending' || pending()),
    );
  if (step === 'completed-a' || step === 'completed-b') {
    const child = step.endsWith('-b');
    if (!choose(position(child)) || (child && !established())) return 0;
    if (
      (phase === 'stop-a' && !child) ||
      (phase === 'stop-b' && child) ||
      phase === 'stream'
    )
      return check(
        complete(prompt, n(child) + 1) &&
          row(n(child), 'interrupted', 'Development', question(child)) &&
          input.value === question(child) + ' draft',
      );
    return check(complete(question(child), n(child)));
  }
  if (step === 'stop' || step === 'force') {
    if (!choose(owner(target)) || !press(step + '-stop', el('stop'))) return 0;
    if (step === 'force' && !press('forced', el('force'))) return 0;
    return check(
      interrupted(question(target), n(target)) && busy(owner(!target)),
    );
  }
  if (step === 'resume-a' || step === 'resume-b') {
    const child = step.endsWith('-b');
    const value = question(child) + ' draft';
    if (
      !marked(step) &&
      (!choose(owner(child)) ||
        !interrupted(question(child), n(child)) ||
        !fill(value))
    )
      return 0;
    return check(
      press(step, el('resume'), true) &&
        partial(prompt, n(child) + 1) &&
        row(n(child), 'interrupted', 'Development', question(child)) &&
        (phase === 'stream' && !child ? busy(0) : both()) &&
        input.value === value,
    );
  }
  if (step === 'cancel')
    return check(
      choose(owner(target)) &&
        close(step, owner(target), true) &&
        !find('chat-close-confirm') &&
        both() &&
        partial(question(target), n(target)),
    );
  if (step === 'open-close')
    return check(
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
    if (phase === 'late') return check(!busy(0) && !busy(1));
    return check(
      choose(position(!target)) &&
        busy(position(!target)) &&
        partial(question(!target), n(!target)),
    );
  }
  if (step === 'again') {
    if (
      !marked(step) &&
      (!choose(0) || !interrupted(source) || !send(step, 'Again'))
    )
      return 0;
    return check(partial('Again', 1));
  }
  if (step === 'missing') {
    if (!choose(2) || !fill('Child draft')) return 0;
    if (
      !busy(0) ||
      !established() ||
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
    if (
      !marked(step) &&
      (!established() || !row(1, 'interrupted', '', 'Bravo') || busy(0))
    )
      return 0;
    return check(
      press(step, el('resume'), true) &&
        partial(prompt, 2) &&
        input.value === 'Child draft',
    );
  }
  if (step === 'rebuilt')
    return check(
      complete(prompt, 2) &&
        established() &&
        row(1, 'interrupted', '', 'Bravo') &&
        input.value === 'Child draft' &&
        !busy(0) &&
        !busy(2),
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
    const child = step.endsWith('-b');
    if (!choose(owner(child)) || !visible(child) || !ready()) return 0;
    const name = question(child);
    if (
      phase === 'admit1-before' ||
      (child && (phase.startsWith('admit1') || phase === 'admit2-before'))
    )
      // Without a started receipt the composer keeps its unsent draft.
      return check(
        child
          ? complete('Branch', 0) &&
              input.value === (phase === 'admit2-before' ? name : '')
          : painted(el('empty')) &&
              !turns.length &&
              !el('resume') &&
              input.value === name,
      );
    if (
      phase === 'finish2-after' ||
      (!child && ['finish1-after', 'finish2-before'].includes(phase))
    )
      return check(complete(name, n(child)));
    const text =
      phase === 'finish' + (child ? '2' : '1') + '-before'
        ? 'Development offline reply ready.'
        : phase === 'admit' + (child ? '2' : '1') + '-after' ||
            (child && phase.startsWith('capture-'))
          ? ''
          : 'Development';
    return check(
      turns.length === n(child) + 1 &&
        row(n(child), 'interrupted', text, name) &&
        painted(el('resume')) &&
        !el('resume').disabled,
    );
  }
  return 255;
}
