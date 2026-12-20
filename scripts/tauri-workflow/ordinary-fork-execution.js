// Inlined into the private T48 WebView driver. Only numeric verdicts
// leave the document. Reuse its real control and transcript helpers.
function _execution(
  step,
  phase,
  {
    el,
    find,
    painted,
    marked,
    fill,
    press,
    turns,
    input,
    ready,
    selected,
    select,
    title,
    tabs,
    example,
    pending,
    complete,
    stopped,
    interrupted,
    partial,
    prompt,
    send,
    row,
    clear,
    close,
    rename,
    create,
    fork,
    childTitle,
    check,
  },
) {
  const first = (key, value) =>
    marked(key) ||
    (pending() &&
      fill(value) &&
      input.value === value &&
      press(key, el('send'), true));
  const ordinary = () =>
    ready() &&
    !el('pending') &&
    !fork &&
    el('send').type === 'submit' &&
    el('send').textContent.trim() === 'Send';
  const empty = () =>
    ordinary() && !turns.length && !el('resume') && painted(el('empty'));
  const draft = 'Keep draft';
  const q = 'Branch';
  const a = 'Sibling';
  const restored = () => {
    if (
      [
        'child-before-claim',
        'child-during-claim',
        'cancel-before',
        'wrong',
      ].includes(phase)
    )
      return pending();
    if (['child-after-claim', 'before', 'cancel-after', 'lost'].includes(phase))
      return empty() && el('empty').textContent.includes('fresh');
    if (['terminal', 'ack'].includes(phase))
      return ordinary() && complete(q, 0);
    return (
      ordinary() &&
      painted(el('resume')) &&
      turns.length === 1 &&
      row(0, 'interrupted', phase === 'delta' ? 'Development' : '', q)
    );
  };
  if (step.startsWith('extra')) {
    const n = Number(step.slice(5));
    return check(
      press(step, find('chat-new')) &&
        tabs.length === n &&
        selected(n - 1) &&
        empty(),
    );
  }
  if (step === 'name')
    return check(
      rename(childTitle, 'Named') &&
        title(2)?.textContent.trim() === 'Named' &&
        selected(2) &&
        pending() &&
        fill(q),
    );
  if (step === 'second') {
    if (
      !marked(step) &&
      (!select('parent-tab', 1) || !example() || input.value !== 'One draft')
    )
      return 0;
    return check(create(step) && pending() && selected(3) && fill(a));
  }
  if (step === 'firsttab')
    return check(select(step, 2) && pending() && input.value === q);
  if (step === 'run') return check(first(step, q) && partial(q));
  if (step === 'busy')
    return check(
      select(step, 3) &&
        input.value === a &&
        el('send')?.disabled &&
        !turns.length &&
        !el('stop') &&
        !el('resume') &&
        find('chat-new')?.disabled,
    );
  if (step === 'halt')
    return check(
      select('running', 2) &&
        stopped(step, q) &&
        interrupted(q) &&
        ordinary() &&
        !input.value,
    );
  if (step === 'force') {
    if (!marked('resume-force') && (!interrupted(q) || !fill(draft))) return 0;
    if (!press('resume-force', el('resume'), true) || !stopped(step, prompt, 1))
      return 0;
    return check(
      press('forced', el('force')) &&
        interrupted(prompt, 1) &&
        input.value === draft,
    );
  }
  if (step === 'resume-complete') {
    const n = phase === 'exercise' ? 2 : 1;
    if (
      !marked(step) &&
      (!interrupted(n === 2 ? prompt : q, n - 1) || !fill(draft))
    )
      return 0;
    return check(
      press(step, el('resume'), true) &&
        ordinary() &&
        complete(prompt, n) &&
        input.value === draft &&
        row(0, 'interrupted', 'Development', q),
    );
  }
  if (step === 'more')
    return check(
      send(step, draft) &&
        ordinary() &&
        complete(draft, phase === 'exercise' ? 3 : 2) &&
        !input.value,
    );
  if (step === 'run-second')
    return check(
      select('return', 3) &&
        first(step, a) &&
        ordinary() &&
        complete(a, 0) &&
        !input.value,
    );
  if (step === 'reloaded') {
    if (
      marked('example') ||
      !press(
        'choose',
        document.querySelector('[data-workspace-id="dev-workspace"] button'),
      )
    )
      return 0;
    if (el('error')) press('retry', el('refresh'));
    if (!ready() || input.value || find('chat-fork-example')) return 0;
    if (phase === 'exercise')
      return check(
        select('executed', 3) &&
          ordinary() &&
          complete(a, 0) &&
          tabs.length === 8,
      );
    return check(select('restored', 2) && restored());
  }
  if (step === 'parent-clear') {
    if (!marked(step) && (!select('p', 1) || !example())) return 0;
    return check(clear(step) && selected(1) && empty());
  }
  if (step === 'after-parent')
    return check(
      select('return-second', 3) &&
        send(step, 'After') &&
        ordinary() &&
        complete('After', 1) &&
        row(0, 'completed', 'Development offline reply ready.', a),
    );
  if (step === 'child-clear')
    return check(clear(step) && empty() && selected(3));
  if (step === 'start-fresh')
    return check(send(step, 'New') && ordinary() && complete('New', 0));
  if (step === 'all')
    return check(
      clear(step, true) && empty() && find('chat-clear-workspace')?.disabled,
    );
  if (step === 'cancel-close')
    return check(
      close(step, 2, true) && !find('chat-close-confirm') && partial(q),
    );
  if (step === 'close-active')
    return check(
      close(step, 2) && tabs.length === 2 && example() && painted(fork),
    );
  if (step === 'failure')
    return check(
      first(step, q) &&
        ordinary() &&
        turns.length === 1 &&
        turns[0].dataset.status === 'error' &&
        !el('resume'),
    );
  if (step === 'fault') {
    if (!first(step, q)) return 0;
    return check(
      painted(el('refresh')) &&
        !el('refresh').disabled &&
        !el('stop') &&
        !el('resume') &&
        !el('send'),
    );
  }
  if (step === 'recover')
    return check(press(step, el('refresh')) && selected(2) && restored());
  if (step === 'fire') return check(first(step, q));
  return 255;
}
