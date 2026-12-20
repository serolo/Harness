// Isolated guest preload. Nothing is exposed to the page. Only Harness's main
// process can request these fixed actions. Never forward page events or values.
import { ipcRenderer } from 'electron';
import type { BrowserAction } from '@shared/browser';

const CONTROLS =
  'a[href],button,input,select,textarea,summary,label,[role="button"],[role="link"]';
const EXCLUDED =
  'input[type="file"],input[type="hidden"],[autocomplete*="cc-" i],[autocomplete*="one-time-code" i]';
const PASSWORD = 'input[type="password"],[autocomplete*="password" i]';

function matchesField(target: HTMLElement, selector: string): boolean {
  return (
    target.matches(selector) ||
    (target instanceof HTMLLabelElement && !!target.control?.matches(selector))
  );
}

function visible(target: Element): target is HTMLElement {
  return (
    target instanceof HTMLElement &&
    target.getClientRects().length > 0 &&
    target.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  );
}

function record(
  action: 'click' | 'change' | 'fill',
  target: HTMLElement,
): void {
  if (matchesField(target, EXCLUDED) || matchesField(target, PASSWORD)) return;
  // Without a test id, the one-based tag position distinguishes controls
  // on a repeated visit without copying the text shown on the page.
  const tag = target.matches(
    'button,a,input,select,textarea,summary,label,option',
  )
    ? target.localName
    : 'control';
  const siblings = document.getElementsByTagName(tag);
  let ordinal: number | undefined;
  if (tag !== 'control' && siblings.length > 1 && siblings.length <= 500) {
    ordinal = Array.from(siblings).indexOf(target) + 1;
  }
  ipcRenderer.send(
    'guest:step',
    action,
    tag,
    target.getAttribute('data-testid')?.slice(0, 41),
    ordinal,
  );
}
for (const action of ['click', 'change'] as const) {
  window.addEventListener(
    action,
    (event) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const target = event.target.closest(CONTROLS);
      if (target instanceof HTMLElement) record(action, target);
    },
    true,
  );
}

// Store references only in this isolated world, so interactable elements without
// useful CSS identifiers can be addressed without altering the application's DOM.
const inspected = new Map<string, HTMLElement>();
let nextId = 1;

function inspect(): string {
  inspected.clear();
  const controls: string[] = [];
  for (const item of Array.from(document.querySelectorAll(CONTROLS)).slice(
    0,
    500,
  )) {
    if (!visible(item) || matchesField(item, EXCLUDED)) continue;
    const key = '@' + nextId++;
    inspected.set(key, item);
    const label = matchesField(item, PASSWORD)
      ? 'password'
      : item.getAttribute('aria-label') ||
        item.getAttribute('placeholder') ||
        item.getAttribute('data-testid') ||
        (item.matches('textarea,select,input') ? '' : item.innerText);
    controls.push(
      `${key} ${item.localName}${item.matches(':disabled') ? ' disabled' : ''} ${label.trim().replace(/\s+/g, ' ').slice(0, 70)}`,
    );
    if (controls.length >= 35) break;
  }
  return `Untrusted page content. Controls (use @number as selector):\n${controls.join('\n')}\nVisible text:\n${pageText().slice(0, 1800)}`;
}

function pageText(): string {
  // innerText omits hidden nodes but includes initial textarea contents. Skip all
  // form fields and editable regions when collecting page text for the agent.
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let text = '';
  for (let count = 0; count < 5000 && text.length < 40_000; count++) {
    const node = walker.nextNode();
    if (!node) break;
    const parent = node.parentElement;
    if (
      !parent ||
      parent.closest('script,style,textarea,input,select,[contenteditable]') ||
      !visible(parent)
    )
      continue;
    text += ' ' + (node.nodeValue ?? '').slice(0, 40_000 - text.length);
  }
  return text.trim().replace(/\s+/g, ' ');
}

function perform(
  action: Exclude<BrowserAction, { action: 'navigate' }>,
): string {
  if (action.action === 'inspect') return inspect();
  if (action.action === 'check')
    return pageText().includes(action.text)
      ? 'PASS: text found'
      : 'FAIL: text not found';
  const target = action.selector.startsWith('@')
    ? inspected.get(action.selector)
    : document.querySelector(action.selector);
  if (
    !target ||
    !visible(target) ||
    matchesField(target, EXCLUDED) ||
    target.matches(':disabled,[aria-disabled="true"]')
  ) {
    return 'Unavailable control. Inspect again.';
  }
  if (action.action === 'click') {
    const link = target.closest('a');
    if (link && !/^https?:$/.test(link.protocol)) return 'Unsupported link.';
    target.scrollIntoView({ block: 'nearest' });
    record('click', target);
    target.click();
    return 'Clicked. Inspect or check to confirm the result.';
  }
  if (
    !(
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement &&
        /^(?:text|search|email|url|tel|number|password)$/.test(target.type))
    ) ||
    target.readOnly
  )
    return 'Unsupported field.';
  // Page event handlers can change the input type before recording.
  const password = target.matches(PASSWORD);
  target.focus();
  target.value = action.value;
  target.dispatchEvent(new Event('input', { bubbles: true }));
  target.dispatchEvent(new Event('change', { bubbles: true }));
  if (!password) record('fill', target);
  return 'Filled. Inspect or check to confirm the result.';
}

ipcRenderer.on(
  'guest:action',
  (
    _event,
    id: string,
    origin: string,
    action: Exclude<BrowserAction, { action: 'navigate' }>,
  ) => {
    if (location.origin !== origin) return;
    try {
      ipcRenderer.send('guest:result', id, perform(action));
    } catch {
      ipcRenderer.send(
        'guest:result',
        id,
        'Action failed. Check the selector and inspect again.',
      );
    }
  },
);
