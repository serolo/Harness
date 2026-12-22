import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { removeTestDirectory } from '../src/main/test-utils';
import { runInNewContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import { combinedDiffCases } from '../src/test/tauriCombinedDiff';
import {
  combinedPhases,
  recipeFor,
  inspectCombined,
  observeCheckout,
} from './tauri-dev-shell-combined-diff-smoke.mjs';

describe('private combined proof receipts', () => {
  let controlRoot: string;
  let log: string;
  beforeEach(() => {
    controlRoot = mkdtempSync(join(tmpdir(), 'combined-receipts-'));
    log = join(controlRoot, 'combined.receipts');
  });
  afterEach(() => removeTestDirectory(controlRoot));

  function inspect(rows: unknown[], phase = 'ab') {
    writeFileSync(log, rows.map((x) => JSON.stringify(x)).join('\n') + '\n');
    return inspectCombined({ controlRoot }, phase);
  }

  const ordered = [
    ['l', 7, 1, null],
    ['f', 7, 2, 1],
    ['l', 7, 4, null],
    ['f', 7, 5, 4],
  ];
  it.each(['ab', 'ba'])(
    'requires a stale-list denial before the final preview in %s, without another Node dispatch',
    async (phase) => {
      const { native } = await drivers();
      const branch = native.slice(
        native.indexOf(
          '"ab" | "ba" => {',
          native.indexOf('fn combined_review('),
        ),
        native.indexOf(
          '"refresh-crash" => {',
          native.indexOf('fn combined_review('),
        ),
      );
      const steps = branch.replace(/\s+/gu, '');
      const afterRefresh = steps.split('expect("list")?;')[1];
      expect(afterRefresh).toBeDefined();
      const [stale, resumed] = afterRefresh!.split('expect("again")?;');
      expect(stale).toContain('combined_denied(app,"diff:fileQuery",');
      expect(stale).toContain('"path":"README.md"');
      expect(stale).toMatch(/"list":1\}\),?\)\?;/u);
      expect(resumed).toContain('expect("paint")?;');
      const extra = [...ordered.slice(0, 3), ['f', 7, 5, 1], ['f', 7, 6, 4]];
      await expect(inspect(extra, phase)).rejects.toThrow(
        'combined-proof-receipt',
      );
    },
  );
  it.each(['ab', 'ba'])(
    'accepts the two reads across explicit Refresh during %s',
    async (phase) => {
      await expect(inspect(ordered, phase)).resolves.toBeUndefined();
    },
  );
  it.each([
    ['extra field', [...ordered.slice(0, 3), ['f', 7, 5, 4, 9]]],
    [
      'unexpected feed swap during the two live jobs',
      [...ordered.slice(0, 2), ['l', 8, 4, null], ['f', 8, 5, 4]],
    ],
    ['replayed sequence', [...ordered.slice(0, 3), ['f', 7, 4, 4]]],
    ['superseded list', [...ordered.slice(0, 3), ['f', 7, 5, 1]]],
    ['wrong preview owner', [...ordered.slice(0, 3), ['f', 8, 5, 4]]],
    ['missing response', ordered.slice(0, 3)],
    ['extra request', [...ordered, ['f', 7, 6, 4]]],
  ])('rejects %s', async (_, rows) => {
    await expect(inspect(rows)).rejects.toThrow('combined-proof-receipt');
  });
});

const file = (path: string) => readFileSync(path, 'utf8');
const proof = file('scripts/tauri-dev-shell-combined-diff-smoke.mjs');
const examples = [...combinedDiffCases.map((c) => c.name), 'binary', 'invalid'];
const phases = [
  ...examples,
  'list-crash',
  'preview-crash',
  'refresh-crash',
  'idle-crash',
  'reload',
  'checkout',
  'ab',
  'ba',
];

describe('fixed combined package matrix', () => {
  it('covers each Electron reference and keeps richer seeds off ordinary paths', () => {
    expect(combinedPhases).toEqual(phases);
    expect(Object.isFrozen(combinedPhases)).toBe(true);
    for (const phase of phases)
      expect(recipeFor(phase)).toBe(
        phase === 'list-crash'
          ? 'partial'
          : examples.slice(2).includes(phase)
            ? phase
            : null,
      );
    expect(() => recipeFor('unknown')).toThrow('combined-proof-case');
  });

  // Exercise the actual loop without building a package or starting a process.
  async function run(matrix = phases, fault = '') {
    const started: string[] = [];
    const closed: string[] = [];
    const process = { exitCode: 0 };
    const errors: string[] = [];
    const main = proof.slice(
      proof.indexOf("  let step = 'build';"),
      proof.lastIndexOf('}'),
    );
    const checks = proof.slice(
      proof.indexOf('const check ='),
      proof.indexOf('function replace('),
    );
    const open = async (
      profile: string,
      signal: AbortSignal,
      phase: string,
    ) => {
      expect(profile).toBe('clean');
      expect(signal.aborted).toBe(false);
      started.push(phase);
      return {
        async run() {
          if (phase === 'partial' && fault === 'run')
            throw Error('private contents');
          return Array.from(
            { length: phase === 'partial' && fault === 'short' ? 16 : 17 },
            () => ({
              outcome:
                phase === 'partial' && fault === 'credit'
                  ? 'completed'
                  : 'unverified',
            }),
          );
        },
        async close() {
          closed.push(phase);
          if (phase === 'partial' && fault === 'close')
            throw Error('private contents');
        },
      };
    };
    await runInNewContext(checks + '\n(async()=>{' + main + '})()', {
      combinedPhases: matrix,
      process,
      AbortSignal,
      instrument: () => {},
      console: { log: () => {}, error: (line: string) => errors.push(line) },
      withPrivateWorkflow: (
        _: unknown,
        exercise: (
          dir: string,
          launch: typeof open,
          signal: AbortSignal,
        ) => Promise<void>,
      ) => exercise('', open, new AbortController().signal),
    });
    expect(closed).toEqual(started);
    return { started, errors, exit: process.exitCode };
  }
  it('exercises every case once, refusing omitted and duplicate cases before launch', async () => {
    expect(await run()).toEqual({ started: phases, errors: [], exit: 0 });
    for (const matrix of [phases.slice(1), [...phases.slice(1), 'ba']])
      expect(await run(matrix)).toMatchObject({ started: [], exit: 1 });
  });
  it.each(['run', 'close', 'short', 'credit'])(
    'fails closed on %s without reporting private contents',
    async (fault) => {
      const result = await run(phases, fault);
      expect(result.exit).toBe(1);
      expect(result.started.at(-1)).toBe('partial');
      expect(result.errors).toEqual([expect.stringContaining('partial')]);
      expect(result.errors[0]).not.toContain('private contents');
    },
  );
});

it('restores the original checkout permission before verification and refuses an omitted revocation', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'combined-checkout-'));
  const worktreeRoot = join(parent, 'tree');
  try {
    mkdirSync(worktreeRoot, { mode: 0o700 });
    for (const revoke of [true, false]) {
      let calls = 0;
      const prepared = {
        paths: { worktreeRoot },
        verify: async () => {
          expect(statSync(worktreeRoot).mode & 0o777).toBe(0o700);
          calls++;
        },
      };
      await observeCheckout(prepared);
      if (revoke) {
        chmodSync(worktreeRoot, 0o500);
        await prepared.verify();
      } else
        await expect(prepared.verify()).rejects.toThrow(
          'combined-proof-checkout',
        );
      expect(calls).toBe(Number(revoke));
    }
  } finally {
    removeTestDirectory(parent);
  }
});

// Exercise both the inherited T55 replacements and T56's real edits in memory.
// The package separately verifies the Vite-generated Node bundle.
async function drivers(duplicate = false) {
  const base = 'spikes/tauri-dev-shell/src-tauri/src/workflow_comparison.';
  const generated: Record<string, string> = {};
  const read = (path: string) => generated[path] ?? file(path);
  if (duplicate) generated[base + 'js'] = read(base + 'js') + read(base + 'js');
  const edit = (path: string, fn: (text: string) => string) => {
    generated[path] = fn(read(path));
  };
  const first = file(
    'scripts/tauri-dev-shell-ordinary-fork-first-pair-smoke.mjs',
  );
  const helpers = first.slice(
    first.indexOf('const check ='),
    first.indexOf('// Called in the private coordinator'),
  );
  const launcher = first.slice(
    first.indexOf('  await edit(join(tools,'),
    first.indexOf('  await edit(join(files,'),
  );
  const workflow = first.slice(
    first.indexOf('  const js = await read(join(tools,'),
    first.indexOf('\n}\nif (\n  process.argv'),
  );
  const context = {
    source: base.slice(0, base.lastIndexOf('/')),
    join,
    tools: 'scripts/tauri-workflow',
    read,
    edit,
  };
  await runInNewContext(
    helpers + '\n(async()=>{' + launcher + workflow + '})()',
    { ...context },
  );
  const patch = proof.slice(
    proof.indexOf('function writeLayer('),
    proof.indexOf('function combinedObserver('),
  );
  const edits = proof.slice(
    proof.indexOf('  const js = await read(join(tools,'),
    proof.indexOf('\n}\n\nif (\n  process.argv'),
  );
  await runInNewContext(
    proof.slice(proof.indexOf('const check ='), proof.indexOf('const read =')) +
      'async ' +
      patch +
      '\n(async()=>{await instrumentLauncher("scripts");' +
      edits +
      '})()',
    { ...context },
  );
  return {
    web: read(base + 'js'),
    native: read(base + 'rs'),
    coordinator: read('scripts/tauri-workflow/tauri.mjs'),
  };
}

it('rejects ambiguous anchors and requires both sets of receipts on successful peer runs', async () => {
  await expect(drivers(true)).rejects.toThrow();
  const { native, coordinator } = await drivers();
  expect(native).toContain('combined_review(app,state,token,&phase)?;');
  expect(native).toContain('verify(owner,&order,&phase,true,false)?;');
  expect(coordinator).toContain('inspectCombined(prepared.paths,phase)');
  expect(coordinator).toContain('inspectForkFirst(prepared.paths,phase)');
  expect(coordinator).toContain('prepareCombinedReview(sessionRoot,recipe)');
});

it('imports the private T55 instrumenter without caching the unmodified two-argument coordinator', async () => {
  const first = 'scripts/tauri-dev-shell-ordinary-fork-first-pair-smoke.mjs';
  let result = '';
  const setup = proof.slice(
    proof.indexOf('  await edit(first,'),
    proof.indexOf('  await (await import(pathToFileURL(first)'),
  );
  const helpers = proof.slice(
    proof.indexOf('const check ='),
    proof.indexOf('const read ='),
  );
  await runInNewContext(helpers + '\n(async()=>{' + setup + '})()', {
    first,
    edit: (path: string, fn: (s: string) => string) => {
      result = fn(file(path));
    },
  });
  expect(result).not.toMatch(/^import .*offline-github-smoke/m);
  expect(result).toContain(
    "import('./tauri-dev-shell-offline-github-smoke.mjs')",
  );
  expect((await drivers()).coordinator).toContain(
    'openTauri(fixture, signal, phase)',
  );
});

// Monaco virtualizes lines and appends new elements out of visual order.
// Only bounding boxes indicate the order a reviewer actually sees.
function populate(column: Element, lines: string[]) {
  column.replaceChildren();
  return lines.map((text, i) => {
    const line = column.ownerDocument.createElement('div');
    line.className = 'view-line';
    line.style.top = i * 18 + 'px';
    line.textContent = text;
    column.prepend(line);
    return line;
  });
}

it.each(['partial', 'staged'])(
  'requires visible split columns and complete Electron lines after unfolding %s',
  async (phase) => {
    const { window, pane, poll, hide, show } = await proofPage(phase);
    try {
      const { entry, preview } = combinedDiffCases.find(
        (x) => x.name === phase,
      )!.rows[0]!;
      pane.innerHTML = `
      <div data-testid="diff-file-tree"><button title="alpha.txt" data-testid="diff-file-alpha.txt" aria-pressed="true">
        <span>alpha.txt</span><span>+${entry.additions} -${entry.deletions}</span><span aria-label="modified"></span>
      </button></div>
      <button data-testid="diff-view-toggle-layout">Unified</button>
      <div class="monaco-diff-editor side-by-side">
        <div class="editor original"><div class="view-lines"></div></div>
        <div class="editor modified"><div class="view-lines"></div></div>
      </div>
    `;
      let overlap = false;
      const old = pane.querySelector('.original .view-lines')!;
      const next = pane.querySelector('.modified .view-lines')!;
      const before = preview.oldContent.trimEnd().split('\n');
      const after = preview.newContent.trimEnd().split('\n');
      Object.defineProperty(
        window.HTMLElement.prototype,
        'getBoundingClientRect',
        {
          value(this: HTMLElement) {
            const left = this.closest('.modified') && !overlap ? 100 : 0;
            const top = parseInt(this.style.top, 10) || 0;
            return {
              left,
              right: left + 100,
              width: 100,
              height: 18,
              top,
              bottom: top + 18,
            };
          },
        },
      );
      const paint = () => poll('paint');
      if (phase === 'staged') {
        populate(old, before.slice(0, 4));
        populate(next, after.slice(0, 4));
        // Mirror the installed hideUnchangedRegionsFeature control. One
        // activation reveals the same region on both sides asynchronously.
        next.parentElement!.insertAdjacentHTML(
          'beforeend',
          `
        <div class="diff-hidden-lines-widget"><div class="diff-hidden-lines"><div class="center">
          <div><a title="Show Unchanged Region" role="button"><span class="codicon codicon-unfold"></span></a></div>
        </div></div></div>`,
        );
        const widget = pane.querySelector('.diff-hidden-lines-widget')!;
        let calls = 0;
        widget.querySelector('a')!.onclick = () => {
          calls++;
          widget.remove();
        };
        hide();
        expect(paint()).toBe(250);
        expect(calls).toBe(0);
        show();
        expect(paint()).toBe(0);
        expect(calls).toBe(1);
        expect(paint()).toBe(0);
      }
      const left = populate(old, before);
      const right = populate(next, after);
      expect(paint()).toBe(1);
      const editor = pane.querySelector('.monaco-diff-editor')!;
      editor.classList.remove('side-by-side');
      expect(paint()).not.toBe(1);
      editor.classList.add('side-by-side');
      overlap = true;
      expect(paint()).not.toBe(1);
      overlap = false;
      right[4]!.style.visibility = 'hidden';
      expect(paint()).not.toBe(1);
      right[4]!.style.visibility = 'visible';
      left[5]!.remove();
      expect(paint()).not.toBe(1);
      old.appendChild(left[5]!);
      expect(paint()).toBe(1);
      // Identical glyphs in one joined row cannot stand in for two lines.
      right[1]!.textContent = after[1]! + after[2]!;
      right[2]!.remove();
      expect(paint()).not.toBe(1);
      right[1]!.textContent = after[1]!;
      next.appendChild(right[2]!);
      expect(paint()).toBe(1);
      right[0]!.textContent = 'alpha';
      expect(paint()).not.toBe(1);
      right[0]!.textContent = after[0]!;
      pane.appendChild(window.document.createElement('select'));
      expect(paint()).not.toBe(1);
    } finally {
      window.close();
    }
  },
);

// Poll the generated workflow with real one-shot marks. A result can render
// between the click and its acknowledgement, removing the original button.
async function proofPage(phase: string) {
  const { web } = await drivers();
  const { window } = new JSDOM(`
    <div data-testid="project-group" data-project-id="dev-project">
      <div data-testid="workspace-item" data-workspace-id="dev-workspace">
        <button aria-current="true">Development</button><span data-testid="workspace-pinned-icon"></span>
      </div>
    </div>
    <span data-testid="workspace-title">Development</span>
    <button data-testid="workspace-review-combined" aria-selected="true"></button>
    <button data-testid="workspace-review-expand" aria-pressed="true"></button>
    <section data-testid="combined-review"></section>`);
  const { document } = window;
  let hidden = false;
  Object.defineProperty(document, 'hidden', { get: () => hidden });
  Object.defineProperty(window.HTMLElement.prototype, 'getClientRects', {
    value: () => [1],
  });
  const marks = new Set<string>();
  const run = runInNewContext(web + '\n_workflowComparison', {
    window,
    document,
    getComputedStyle: window.getComputedStyle,
    performance: {
      mark: (name: string) => marks.add(name),
      getEntriesByName: (name: string) => (marks.has(name) ? [{}] : []),
    },
  });
  return {
    window,
    pane: document.querySelector('section')!,
    show: () => {
      hidden = false;
    },
    hide: () => {
      hidden = true;
    },
    step: (name: string) => run(name),
    poll: (action: string) => run('combined:' + action + ':' + phase),
  };
}

it.each([
  ['binary', 'binary.bin', 'added', '', 'unsafe'],
  ['invalid', 'binary.bin', 'added', '+1', 'unsafe'],
  ['checkout', 'README.md', 'modified', '+2', 'failed-preview'],
  ['preview-crash', 'README.md', 'modified', '+2', 'failed-preview'],
])(
  'acknowledges a fast %s denial once, then requires the specific error view',
  async (phase, path, kind, stats, required) => {
    const { window, pane, poll } = await proofPage(phase);
    try {
      pane.innerHTML = `<div data-testid="diff-file-tree"><button title="${path}" data-testid="diff-file-${path}">
      <span>${path}</span><span>${stats}</span><span aria-label="${kind}"></span>
    </button></div><div data-testid="diff-view-empty"></div>`;
      let clicks = 0;
      pane.querySelector('button')!.onclick = () => {
        clicks++;
        pane.innerHTML =
          '<p role="alert" data-testid="combined-preview-error">Preview unavailable. Binary files and files over 64 KiB cannot be displayed. Refresh to select another file.</p>';
      };
      expect(poll('list')).toBe(1);
      expect(poll('choose')).toBe(0);
      expect(poll('choose')).toBe(1);
      expect(clicks).toBe(1);
      expect(poll(required)).toBe(1);
      pane.querySelector('p')!.dataset.testid = 'combined-list-error';
      expect(poll(required)).not.toBe(1);
      pane.innerHTML = '';
      expect(poll(required)).not.toBe(1);
    } finally {
      window.close();
    }
  },
);

it.each(['repeat', 'again', 'retry'])(
  'acknowledges %s once across a loading transition without crediting stale results',
  async (action) => {
    const { window, pane, poll } = await proofPage(
      action === 'repeat' ? 'changed' : 'preview-crash',
    );
    try {
      pane.innerHTML =
        action === 'retry'
          ? '<button data-testid="combined-refresh"></button><p role="alert" data-testid="combined-preview-error">Preview unavailable.</p>'
          : '<div data-testid="diff-file-tree"><button title="README.md" data-testid="diff-file-README.md"><span>README.md</span><span>+2</span><span aria-label="modified"></span></button></div>';
      let clicks = 0;
      pane.querySelector('button')!.onclick = () => {
        clicks++;
        pane.innerHTML =
          '<p data-testid="combined-loading">Loading changes…</p>';
      };
      expect(poll(action)).toBe(0);
      expect(poll(action)).toBe(1);
      expect(clicks).toBe(1);
      expect(poll(action === 'retry' ? 'list' : 'paint')).not.toBe(1);
    } finally {
      window.close();
    }
  },
);

it.each(['error', 'unhandledrejection', 'securitypolicyviolation'])(
  'preserves a content-free %s failure even when the next WebView poll is hidden',
  async (kind) => {
    const { window, poll, hide } = await proofPage('partial');
    try {
      expect(poll('paint')).toBe(0);
      const error = new window.Event(kind);
      Object.assign(error, {
        message: 'private proof canary',
        reason: new Error('private proof canary'),
      });
      window.dispatchEvent(error);
      hide();
      const code = poll('paint');
      expect(Number.isInteger(code)).toBe(true);
      expect(code).toBeGreaterThan(1);
      expect(code).toBeLessThanOrEqual(255);
      expect(code).not.toBe(250);
      expect(poll('paint')).toBe(code);
    } finally {
      window.close();
    }
  },
);

it('requires the Unified number gutter and separate painted deletions, staged and unstaged lines', async () => {
  const { window, pane, poll } = await proofPage('partial');
  try {
    pane.innerHTML = `
      <div data-testid="diff-file-tree"><button title="alpha.txt" data-testid="diff-file-alpha.txt" aria-pressed="true">
        <span>alpha.txt</span><span>+2 -2</span><span aria-label="modified"></span>
      </button></div>
      <button data-testid="diff-view-toggle-layout">Side-by-side</button>
      <div class="monaco-diff-editor">
        <div class="editor original"><div class="line-numbers">1</div></div>
        <div class="editor modified"><div class="view-lines"></div><div class="view-zones"></div></div>
      </div>`;
    // With restricted preferSplit, compactMode is false even when Unified is
    // selected. Monaco reserves the original line-number gutter and places
    // the modified editor immediately after it (diffEditorWidget.js).
    const editor = pane.querySelector('.monaco-diff-editor')!;
    let gutter = 24,
      offset = 0;
    Object.defineProperty(
      window.HTMLElement.prototype,
      'getBoundingClientRect',
      {
        value(this: HTMLElement) {
          const original = !!this.closest('.original');
          const modified = !!this.closest('.modified');
          const left = 80 + (modified ? gutter + offset : 0);
          const width = this.classList.contains('line-numbers')
            ? 24
            : original
              ? gutter
              : modified
                ? 600 - gutter - offset
                : 600;
          const top = parseInt(this.style.top, 10) || 0;
          return {
            width,
            height: 240,
            top,
            bottom: top + 240,
            left,
            right: left + width,
          };
        },
      },
    );
    const column = pane.querySelector('.view-lines')!;
    const { preview } = combinedDiffCases.find((x) => x.name === 'partial')!
      .rows[0]!;
    const lines = preview.oldContent.trimEnd().split('\n');
    lines.splice(1, 0, 'staged');
    lines.push('unstaged');
    const elements = populate(column, lines);
    // Monaco creates separate deleted-code zones beside the modified
    // view-lines container (diffEditorViewZones.js). They have their own
    // view-lines class. Each contains the rendered original line.
    for (const index of [10, 0]) {
      const zone = window.document.createElement('div');
      zone.className = 'view-lines line-delete monaco-mouse-cursor-text';
      zone.appendChild(elements[index]!);
      pane.querySelector('.view-zones')!.appendChild(zone);
    }
    expect(poll('unified')).toBe(1);
    editor.classList.add('side-by-side');
    expect(poll('unified')).not.toBe(1);
    editor.classList.remove('side-by-side');
    for (const invalid of [0, 40, 300]) {
      gutter = invalid;
      expect(poll('unified')).not.toBe(1);
    }
    gutter = 24;
    for (const displacement of [-10, 10]) {
      offset = displacement;
      expect(poll('unified')).not.toBe(1);
    }
    offset = 0;
    for (const index of [0, 10]) {
      const zone = elements[index]!.parentElement!;
      column.appendChild(elements[index]!);
      expect(poll('unified')).not.toBe(1);
      zone.appendChild(elements[index]!);
      elements[index]!.style.visibility = 'hidden';
      expect(poll('unified')).not.toBe(1);
      elements[index]!.style.visibility = 'visible';
      expect(poll('unified')).toBe(1);
    }
    elements[1]!.remove();
    expect(poll('unified')).not.toBe(1);
  } finally {
    window.close();
  }
});

it('requires a fresh ready mark and workspace feed before releasing the held pre-reload preview', async () => {
  const { native } = await drivers();
  const start = native.indexOf(
    '"changed" | "reload" => {',
    native.indexOf('fn combined_review('),
  );
  const block = native.slice(start, native.indexOf('"ab" | "ba" => {', start));
  const steps = block.replace(/\s+/gu, '');
  const reload = steps.slice(0, steps.indexOf('}else{'));
  const { window, step, poll } = await proofPage('reload');
  try {
    // New WebViews have no performance marks. Replay the actual workflow
    // steps in the order requested by this branch of the Rust driver.
    expect(step('workspace')).toBe(255);
    expect(poll('reloaded')).toBe(1);
    const checks = [
      ...reload.matchAll(/probe\(app,"(ready|workspace)"\)\?!=1/gu),
    ].map((m) => m[1]!);
    for (const check of checks) {
      const status = step(check);
      expect(status === 0 ? step(check) : status, check).toBe(1);
    }
    expect(checks).toEqual(['ready', 'workspace']);
    expect(poll('reloaded')).not.toBe(1);
    let cursor = 0;
    for (const required of [
      'letprior=state.chat_feed("main").ok_or(())?;',
      'held()?;',
      '.eval("window.location.reload()")',
      'expect("reloaded")?;',
      'probe(app,"ready")?!=1',
      'probe(app,"workspace")?!=1',
      'state.chat_feed("main").ok_or(())?==prior',
      'release()?;',
      'expect("open")?;',
    ]) {
      const at = reload.indexOf(required, cursor);
      expect(at, required).toBeGreaterThanOrEqual(cursor);
      cursor = at + required.length;
    }
    expect(steps).toContain(
      '}expect("list")?;expect("again")?;expect("paint")?;',
    );
  } finally {
    window.close();
  }
});
