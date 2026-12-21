import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  linkSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDbAtPath, type AppDatabase } from '../src/main/db/openAtPath';
import { ChatContextsRepo } from '../src/main/db/repos/chatContexts';
import { TurnsRepo } from '../src/main/db/repos/turns';
import { EventsRepo } from '../src/main/db/repos/events';
import { insertDevelopment } from '../src/main/tauri/devShellOrdinaryChatSeed';
import { removeTestDirectory } from '../src/main/test-utils';

const workspaceId = 'dev-workspace';
const probe = resolve(
  'scripts/tauri-dev-shell-ordinary-fork-first-pair-probe.cjs',
);
const sqlite = resolve('node_modules/better-sqlite3');
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];

const runner = readFileSync(
  resolve('scripts/tauri-dev-shell-ordinary-fork-first-pair-smoke.mjs'),
  'utf8',
);

// Run the actual phase loop with one fake session per launch. Missing
// attempts, duplicate phases and cleanup after a failed proof all matter.
describe('packaged first-pair coverage', () => {
  const fixed = [
    'ab',
    'ba',
    'reverse',
    'reordered',
    'delayed',
    'crossed',
    'together',
    'replace',
    'stop-a',
    'stop-b',
    'force-a',
    'force-b',
    'close-a',
    'close-b',
    'late',
    'reload',
    'revoke',
    'shutdown',
  ];
  const faults = ['stream', 'double-claim', 'overtake', 'a-lost', 'b-lost'];
  for (const edge of ['before', 'during', 'after'])
    for (const op of ['claim', 'admit', 'capture', 'finish'])
      for (const owner of ['a', 'b']) faults.push([owner, op, edge].join('-'));

  async function run(mutate = '', fail = '') {
    const phases = runner.slice(
      runner.indexOf('const crashes ='),
      runner.indexOf('function replace('),
    );
    const main = runner.slice(
      runner.indexOf("  let step = 'build';"),
      runner.lastIndexOf('}'),
    );
    const started: string[] = [];
    const closed: string[] = [];
    const errors: string[] = [];
    const process = { exitCode: 0 };
    const runCode = phases + '\n' + mutate + '\n(async()=>{' + main + '})()';
    async function openTauri(
      profile: string,
      signal: AbortSignal,
      phase: string,
    ) {
      if (profile !== 'clean' || signal.aborted) throw Error('invalid launch');
      started.push(phase);
      return {
        run: async () =>
          Array.from({ length: phase === fail ? 16 : 17 }, () => ({
            outcome: 'unverified',
          })),
        close: async () => closed.push(phase),
      };
    }
    await runInNewContext(runCode, {
      process,
      instrument: () => {},
      AbortSignal,
      console: { log: () => {}, error: (line: string) => errors.push(line) },
      async withPrivateWorkflow(
        _: unknown,
        exercise: (
          dir: string,
          open: typeof openTauri,
          signal: AbortSignal,
        ) => Promise<void>,
      ) {
        const controller = new AbortController();
        await exercise('', openTauri, controller.signal);
      },
    });
    expect(started).toEqual(closed);
    return { started, errors, exit: process.exitCode };
  }
  it('attempts every owner and transition once, including receipt loss and active shutdown', async () => {
    const result = await run();
    expect(result.errors).toEqual([]);
    expect(result.exit).toBe(0);
    expect(result.started.sort()).toEqual([...fixed, ...faults].sort());
  });
  it.each(['phases.pop();', 'phases[1]=phases[0];', 'crashes.pop();'])(
    'refuses a damaged matrix before launching (%s)',
    async (mutation) => {
      expect(await run(mutation)).toMatchObject({ exit: 1, started: [] });
    },
  );
  it('closes a failed native session exactly once and rejects incomplete rows', async () => {
    const result = await run('', 'a-lost');
    expect(result.exit).toBe(1);
    expect(result.started.at(-1)).toBe('a-lost');
    expect(result.errors).toEqual([expect.stringContaining('a-lost')]);
  });
});

// The two children intentionally have the same firstSource and identical
// prompts. Fault injection must never derive the target from either one.
describe('private sidecar fault attribution', () => {
  const source = runner.slice(
    runner.indexOf('function proofOptions('),
    runner.indexOf('async function instrument('),
  );
  const digest = (...args: unknown[]) =>
    createHash('sha256').update(JSON.stringify(args)).digest('hex');
  const jobs = ['a', 'b'].map((id) => ({
    contextId: 'context-' + id,
    streamId: 'stream-' + id,
    firstSource: 'shared',
    prompt: 'identical',
    admittedId: 'turn-' + id,
  }));
  type Job = (typeof jobs)[number];
  function setup(phase: string, generation = 1) {
    const lines: string[] = [];
    const exits: number[] = [];
    const control = '/synthetic/profile/../control/';
    const fs = {
      existsSync: (name: string) => name === control + 'armed',
      readFileSync: (name: string) => {
        const owner = jobs.find(
          (job) => control + 'first-' + job.contextId === name,
        );
        if (!owner) throw Error('unrecognized owner');
        return digest(owner.contextId);
      },
      appendFileSync: (
        name: string,
        value: string,
        options: { mode: number },
      ) => {
        expect(name).toBe(control + 'first.receipts');
        expect(options.mode).toBe(0o600);
        lines.push(value);
      },
    };
    const result = runInNewContext(
      source +
        '\nconst options=proofOptions(phase,generation,"/synthetic/profile"); ({options, receipt:globalThis.firstProofReceipt})',
      {
        phase,
        generation,
        process: {
          stdout: { write: (_: string, cb: () => void) => cb() },
          getBuiltinModule: (name: string) =>
            name === 'fs' ? fs : { createHash },
          exit: (code: number) => exits.push(code),
        },
      },
    ) as {
      options: {
        forceTarget: (job: Job) => boolean;
        streamBarrier: (point: string, job: Job) => Promise<void>;
      };
      receipt: (
        id: string,
        record: { ordinaryCommit: string; contextId: string },
      ) => void;
    };
    return { ...result, lines, exits };
  }
  for (const [i, owner] of ['a', 'b'].entries()) {
    const target = jobs[i],
      peer = jobs[1 - i];
    it(
      'drops only the first committed claim receipt for ' +
        owner +
        ' in generation one',
      () => {
        const force = setup('force-' + owner);
        expect(force.options.forceTarget(target)).toBe(true);
        expect(force.options.forceTarget(peer)).toBe(false);
        const phase = owner + '-lost';
        const proof = setup(phase);
        const send = (
          state: typeof proof,
          job: Job,
          ordinaryCommit = 'claim',
        ) =>
          state.receipt(job.streamId, {
            contextId: job.contextId,
            ordinaryCommit,
          });
        send(proof, peer);
        send(proof, target, 'admit');
        expect(proof.lines).toEqual([]);
        expect(proof.exits).toEqual([]);
        send(proof, target);
        expect(proof.exits).toEqual([89]);
        const ticket = digest(1, target.contextId, target.streamId);
        expect(proof.lines).toEqual([
          'fault ' + digest(phase, 'lost', ticket, null) + '\n',
        ]);
        const recovered = setup(phase, 2);
        send(recovered, target);
        expect(recovered.lines).toEqual([]);
        expect(recovered.exits).toEqual([]);
      },
    );
    it.each(['claim', 'admit', 'capture', 'finish'])(
      'isolates the ' +
        owner +
        ' %s fault before, during and after the transaction',
      async (operation) => {
        const edges = ['before', 'during', 'after'].map(
          (edge) => operation + '-' + edge,
        );
        for (const point of edges) {
          const phase = owner + '-' + point;
          const proof = setup(phase);
          for (const other of edges) {
            await proof.options.streamBarrier(other, peer);
            if (other !== point)
              await proof.options.streamBarrier(other, target);
          }
          expect(proof.exits).toEqual([]);
          await proof.options.streamBarrier(point, target);
          expect(proof.exits).toEqual([89]);
          const ticket = digest(1, target.contextId, target.streamId);
          expect(proof.lines).toEqual([
            'fault ' + digest(phase, point, ticket, target.admittedId) + '\n',
          ]);
          const recovered = setup(phase, 2);
          await recovered.options.streamBarrier(point, target);
          expect(recovered.lines).toEqual([]);
          expect(recovered.exits).toEqual([]);
        }
      },
    );
  }
});

// Apply the real private edits to in-memory copies. No app launch, staged
// artifacts or access to the rest of the smoke runner.
async function privateDrivers() {
  const file = (name: string) => readFileSync(resolve(name), 'utf8');
  const helpers = runner.slice(
    runner.indexOf('const check ='),
    runner.indexOf('// Called in the private coordinator'),
  );
  const patches = runner.slice(
    runner.indexOf('  await edit(web,'),
    runner.indexOf('\n}\nif (\n  process.argv'),
  );
  const base = 'spikes/tauri-dev-shell/src-tauri/src/workflow_comparison.';
  const generated = { web: file(base + 'js'), native: file(base + 'rs') };
  await runInNewContext(`${helpers}\n(async () => { ${patches} })()`, {
    js: file('scripts/tauri-workflow/ordinary-fork-first-pair.js'),
    rust: file('scripts/tauri-workflow/ordinary-fork-first-pair.rs'),
    web: 'web',
    native: 'native',
    edit(key: keyof typeof generated, transform: (text: string) => string) {
      generated[key] = transform(generated[key]);
    },
  });
  return generated;
}

// A deterministic clock and main-window callback queue exercise the actual
// private poll loop with repeated WebKit hidden responses.
const visibilityCase = `
use std::{cell::{Cell, RefCell}, sync::mpsc, time::Duration};
const DRIVER: &str = "";
const RENDERER_SMOKE_TIMEOUT: usize = 10;
const RENDERER_SMOKE_POLL_INTERVAL: usize = 1;
struct Instant;
thread_local! { static CLOCK: Cell<usize> = const { Cell::new(0) }; }
impl Instant { fn now() -> usize { CLOCK.with(Cell::get) } }
mod thread {
  pub fn sleep(n: usize) { super::CLOCK.with(|c| c.set(c.get()+n)) }
}
#[derive(Default)]
struct AppHandle {
  codes: RefCell<std::collections::VecDeque<u8>>,
  focus: Cell<u8>, minimized: Cell<bool>, restored: Cell<u8>,
}
impl AppHandle {
  fn get_webview_window(&self, label: &str) -> Option<&Self> { assert_eq!(label, "main"); Some(self) }
  fn eval_with_callback(&self, _: &str, f: impl FnOnce(String)) -> Check<()> {
    let code = self.codes.borrow_mut().pop_front().unwrap_or(250);
    if code != 254 { f(code.to_string()); }
    Ok(())
  }
  fn set_always_on_top(&self, on: bool) -> Check<()> { assert!(on); Ok(()) }
  fn is_minimized(&self) -> Check<bool> { Ok(self.minimized.get()) }
  fn unminimize(&self) -> Check<()> {
    assert!(self.minimized.replace(false)); self.restored.set(self.restored.get()+1); Ok(())
  }
  fn show(&self) -> Check<()> { Ok(()) }
  fn set_focus(&self) -> Check<()> { self.focus.set(self.focus.get()+1); Ok(()) }
}
#[test]
fn hidden_visibility_episodes() {
  let run = |codes: &[u8], minimized, step| {
    let app = AppHandle::default();
    app.codes.borrow_mut().extend(codes);
    app.minimized.set(minimized);
    let result = probe(&app,step).unwrap();
    (result,app.focus.get(),app.restored.get())
  };
  let late = "proof:confirm:late";
  assert_eq!(run(&[0,1],false,late), (1,0,0));
  let before = Instant::now();
  assert_eq!(run(&[],false,late), (252,1,0));
  assert_eq!(Instant::now() - before, RENDERER_SMOKE_TIMEOUT);
  assert_eq!(run(&[250,254,250,1], false, late), (1,1,0));
  assert_eq!(run(&[250,250,0,250,250,1],true,late), (1,2,1));
  assert_eq!(run(&[250,109,250,1],false,"proof:completed-b:ab"), (1,2,0));
  assert_eq!(run(&[250,241],false,late), (241,1,0));
}
`;

// Compile the actual private verifier without linking a WebView or Tauri.
// The package proof runs on Apple silicon. Other Electron hosts do not
// require a Rust toolchain for this suite.
it.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64')(
  'checks hidden windows, authenticated Rust crash prefixes and attention only at the final commit',
  async () => {
    const { native } = await privateDrivers();
    const poll = native.slice(
      native.indexOf('fn probe('),
      native.indexOf('fn outcome('),
    );
    const source = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-fork-first-pair.rs'),
      'utf8',
    ).split(/^fn ordinary_fork_first\(/m);
    expect(source).toHaveLength(2);
    const cases = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-fork-first-pair-trace.test.rs'),
      'utf8',
    );
    const root = mkdtempSync(join(tmpdir(), 'first-pair-trace-'));
    try {
      const binary = join(root, 'trace-tests');
      const compile = spawnSync(
        'rustc',
        ['--test', '--edition=2021', '-', '-o', binary],
        {
          encoding: 'utf8',
          input: [
            'type Check<T> = Result<T, ()>;',
            source[0],
            cases,
            poll,
            visibilityCase,
          ].join('\n'),
          timeout: 15000,
        },
      );
      expect(compile.error).toBeUndefined();
      expect(compile.status, compile.stderr).toBe(0);
      const test = spawnSync(binary, ['--test-threads=1'], {
        encoding: 'utf8',
        timeout: 3000,
      });
      expect(test.error).toBeUndefined();
      expect(test.status, test.stdout + test.stderr).toBe(0);
      expect(test.stdout).toContain('4 passed');
    } finally {
      removeTestDirectory(root);
    }
  },
  20000,
);

describe('private first Send WebView observations', () => {
  it('raises the private window after start authentication and before its first paint', async () => {
    const { native } = await privateDrivers();
    const launch = native.slice(
      native.indexOf('fn run('),
      native.indexOf('let restarts=ordinary_fork_first('),
    );
    const accepted = launch.indexOf('token.accept("start"');
    const raised = launch.indexOf('.set_always_on_top(true)');
    expect(accepted).toBeGreaterThan(0);
    expect(raised).toBeGreaterThan(accepted);
    expect(launch.indexOf('.show()')).toBeGreaterThan(raised);
  });
  const driver = readFileSync(
    resolve('scripts/tauri-workflow/ordinary-fork-first-pair.js'),
    'utf8',
  );
  const page = (script = driver, entry = '_ordinaryForkFirst') => {
    const tab = (label: string, i: number) =>
      `<div role="tab" aria-selected="${i === 3}" aria-busy="${i === 2 || i === 3}"><button>${label}</button><span data-testid="chat-tab-status" aria-hidden="true"></span></div>`;
    const { window } = new JSDOM(`
      <div data-testid="center-tabs">${['Untitled', 'Offline fork example', 'Forked chat', 'Forked chat', 'Forked chat', 'Forked chat'].map(tab).join('')}</div>
      <button data-testid="chat-new" disabled>New</button>
      <textarea data-testid="chat-fixture-prompt" readonly></textarea>
      <button data-testid="chat-fixture-stop">Stop</button>
      <div data-testid="chat-fixture-transcript">
       <div data-testid="turn" data-status="streaming">
        <span data-testid="chat-user-message-bubble">Bravo</span>
        <span data-testid="chat-text">Development </span>
       </div>
      </div>
    `);
    const { document, HTMLTextAreaElement, Event, KeyboardEvent } = window;
    const marks = new Set<string>();
    Object.defineProperty(window.HTMLElement.prototype, 'getClientRects', {
      value: () => [1],
    });
    const run = runInNewContext(script + '\n' + entry, {
      document,
      HTMLTextAreaElement,
      Event,
      KeyboardEvent,
      performance: {
        mark: (key: string) => marks.add(key),
        getEntriesByName: (key: string) => (marks.has(key) ? [{}] : []),
      },
      getComputedStyle: (node: HTMLElement) => ({
        visibility: node.style.visibility || 'visible',
      }),
    }) as (step: string, phase: string, diagnose?: boolean) => number;
    return { window, document, run };
  };
  it('never activates or credits a hidden confirmation, even after both terminals', async () => {
    const { web } = await privateDrivers();
    const { window, document, run } = page(web, '_workflowComparison');
    try {
      let hidden = true;
      Object.defineProperty(document, 'hidden', { get: () => hidden });
      const poll = () => run('proof:confirm:late', '');
      const button = document.createElement('button');
      button.dataset.testid = 'chat-close-confirm';
      document.body.append(button);
      let clicks = 0;
      button.onclick = () => {
        clicks++;
      };
      document
        .querySelectorAll('[role=tab]')
        .forEach((tab) => tab.setAttribute('aria-busy', 'false'));
      expect(poll()).toBe(250);
      expect(clicks).toBe(0);
      hidden = false;
      expect(poll()).toBe(0);
      expect(clicks).toBe(1);
      hidden = true;
      expect(poll()).toBe(250);
      hidden = false;
      expect(poll()).toBe(0);
      expect(clicks).toBe(1);
      button.remove();
      hidden = true;
      expect(poll()).toBe(250);
      hidden = false;
      expect(poll()).toBe(1);
    } finally {
      window.close();
    }
  });
  const faults: Record<string, (doc: Document) => void> = {
    'extra parent history': (d) => {
      const current = d.querySelector('[data-testid=turn]')!;
      const source = current.cloneNode(true) as HTMLElement;
      source.dataset.status = 'completed';
      source.querySelector(
        '[data-testid=chat-user-message-bubble]',
      )!.textContent = 'Show an offline fork example.';
      current.before(source);
    },
    'duplicate literal': (d) => {
      const prompt = d.querySelector('[data-testid=chat-user-message-bubble]')!;
      prompt.after(prompt.cloneNode(true));
    },
    'hidden prompt': (d) =>
      d
        .querySelector('[data-testid=chat-user-message-bubble]')!
        .setAttribute('inert', ''),
    'other first text in pending child tab': (d) => {
      d.querySelector(
        '[data-status=streaming] [data-testid=chat-user-message-bubble]',
      )!.textContent = 'Alpha';
    },
    'completed instead of partial': (d) => {
      d.querySelector(
        '[data-status=streaming] [data-testid=chat-text]',
      )!.textContent = 'Development offline reply ready.';
    },
    'hidden sibling busy dot': (d) =>
      d
        .querySelectorAll('[data-testid=chat-tab-status]')[2]
        .setAttribute('hidden', ''),
    'missing child progress': (d) =>
      d.querySelectorAll('[role=tab]')[3].setAttribute('aria-busy', 'false'),
    'hidden sibling owner': (d) =>
      d.querySelectorAll('[role=tab]')[2].setAttribute('inert', ''),
    'inactive Stop': (d) =>
      d
        .querySelector('[data-testid=chat-fixture-stop]')!
        .setAttribute('disabled', ''),
    'third ordinary job': (d) =>
      d.querySelectorAll('[role=tab]')[0].setAttribute('aria-busy', 'true'),
    'busy established child': (d) =>
      d.querySelectorAll('[role=tab]')[5].setAttribute('aria-busy', 'true'),
    'busy example': (d) =>
      d.querySelectorAll('[role=tab]')[1].setAttribute('aria-busy', 'true'),
    'unlocked new tab': (d) =>
      d.querySelector('[data-testid=chat-new]')!.removeAttribute('disabled'),
  };
  it.each(Object.keys(faults))(
    'refuses first-message overlap with %s',
    (fault) => {
      const { window, document, run } = page();
      try {
        expect(run('both', 'ab')).toBe(1);
        faults[fault](document);
        expect(run('both', 'ab')).not.toBe(1);
      } finally {
        window.close();
      }
    },
  );
  it('distinguishes Alpha and Bravo after switching a live pair', () => {
    const { window, document, run } = page();
    try {
      expect(run('both', 'ab')).toBe(1);
      expect(run('back', 'ba')).toBe(1);
      const tabs = document.querySelectorAll('[role=tab]');
      tabs[3].setAttribute('aria-selected', 'false');
      tabs[2].setAttribute('aria-selected', 'true');
      expect(run('back', 'ab')).not.toBe(1);
      document.querySelector(
        '[data-testid=chat-user-message-bubble]',
      )!.textContent = 'Alpha';
      expect(run('back', 'ab')).toBe(1);
      const alpha = document.querySelector('[data-testid=turn]')!;
      const prior = alpha.cloneNode(true) as HTMLElement;
      prior.dataset.status = 'completed';
      prior.querySelector(
        '[data-testid=chat-user-message-bubble]',
      )!.textContent = 'Branch';
      prior.querySelector('[data-testid=chat-text]')!.textContent =
        'Development offline reply ready.';
      alpha.before(prior);
      expect(run('back', 'ab')).not.toBe(1);
      prior.remove();
      expect(run('back', 'ab')).toBe(1);
      expect(run('both', 'ba')).toBe(1);
      tabs[2].setAttribute('aria-busy', 'false');
      expect(run('both', 'ba')).not.toBe(1);
      tabs[3].setAttribute('aria-busy', 'false');
      expect(run('survivor-a', 'reverse')).toBe(0);
      tabs[2].setAttribute('aria-busy', 'true');
      for (const phase of ['reverse', 'reordered', 'replace'])
        expect(run('survivor-a', phase)).toBe(1);
      expect(run('survivor-a', 'ab')).toBe(0);
      alpha.before(prior);
      expect(run('survivor-a', 'reverse')).toBe(0);
      prior.remove();
      tabs[2].setAttribute('aria-busy', 'false');
      document.querySelector('textarea')!.readOnly = false;
      document.querySelector<HTMLElement>(
        '[data-testid=chat-fixture-stop]',
      )!.dataset.testid = 'chat-fixture-send';
      alpha.setAttribute('data-status', 'completed');
      alpha.querySelector('[data-testid=chat-text]')!.textContent =
        'Development offline reply ready.';
      expect(run('completed-a', 'reverse')).toBe(1);
      alpha.before(prior);
      expect(run('completed-a', 'reverse', true)).toBe(107);
      expect(run('completed-a', 'reverse')).toBe(0);
    } finally {
      window.close();
    }
  });
  it('waits for the correct sole survivor to paint after the first completion', () => {
    const { window, document, run } = page();
    try {
      const tabs = document.querySelectorAll('[role=tab]');
      const held = () => run('survivor-b', 'ab');
      expect(held()).toBe(0);
      tabs[2].setAttribute('aria-busy', 'false');
      tabs[3].setAttribute('aria-selected', 'false');
      tabs[2].setAttribute('aria-selected', 'true');
      expect(held()).toBe(0);
      tabs[3].setAttribute('aria-selected', 'true');
      expect(held()).toBe(0);
      tabs[2].setAttribute('aria-selected', 'false');
      for (const phase of ['ab', 'ba', 'delayed'])
        expect(run('survivor-b', phase)).toBe(1);
      for (const phase of ['reverse', 'together', 'stream'])
        expect(run('survivor-b', phase)).toBe(0);
      expect(run('survivor-a', 'reverse')).toBe(0);
      tabs[4].removeAttribute('aria-busy');
      expect(held()).toBe(0);
      tabs[4].remove();
      expect(held()).toBe(0);
    } finally {
      window.close();
    }
  });
  it('requires the interrupted turn, Resume partial and preserved draft after recovery', () => {
    const { window, document, run } = page();
    try {
      const held = () => run('survivor-b', 'stream');
      document
        .querySelectorAll('[role=tab]')[2]
        .setAttribute('aria-busy', 'false');
      const interrupted = document.querySelector('[data-testid=turn]')!;
      const resumed = interrupted.cloneNode(true) as HTMLElement;
      resumed.querySelector(
        '[data-testid=chat-user-message-bubble]',
      )!.textContent =
        'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
      interrupted.after(resumed);
      interrupted.setAttribute('data-status', 'interrupted');
      expect(held()).toBe(0);
      document.querySelector('textarea')!.value = 'Bravo draft';
      expect(held()).toBe(1);
      interrupted.querySelector(
        '[data-testid=chat-user-message-bubble]',
      )!.textContent = 'Alpha';
      expect(held()).toBe(0);
    } finally {
      window.close();
    }
  });
  it('distinguishes a failed or prematurely released survivor from transient peer readback', () => {
    const { window, document, run } = page();
    try {
      const held = () => run('survivor-b', 'ab');
      document
        .querySelectorAll('[role=tab]')[2]
        .setAttribute('aria-busy', 'false');
      const refresh = document.createElement('button');
      refresh.dataset.testid = 'chat-fixture-refresh';
      document.body.append(refresh);
      expect(held()).toBe(241);
      refresh.remove();
      const turn = document.querySelector('[data-testid=turn]')!;
      const user = turn.querySelector(
        '[data-testid=chat-user-message-bubble]',
      )!;
      for (const [status, code] of [
        ['error', 242],
        ['interrupted', 243],
        ['completed', 244],
      ] as const) {
        turn.setAttribute('data-status', status);
        user.textContent = 'Alpha';
        expect(held()).toBe(0);
        user.textContent = 'Bravo';
        expect(held()).toBe(code);
      }
    } finally {
      window.close();
    }
  });
  it('diagnoses setup without selecting, filling or repeating the seed action', () => {
    const { window, document, run } = page();
    try {
      const tabs = document.querySelectorAll('[role=tab]');
      const input = document.querySelector('textarea')!;
      const send = document.querySelector<HTMLButtonElement>(
        '[data-testid=chat-fixture-stop]',
      )!;
      input.readOnly = false;
      send.type = 'button';
      send.dataset.testid = 'chat-fixture-send';
      send.textContent = 'Send first message';
      const pending = document.createElement('span');
      pending.dataset.testid = 'chat-fixture-pending';
      document.body.append(pending);
      const turn = document.querySelector('[data-testid=turn]')!;
      const transcript = turn.parentElement!;
      turn.remove();
      const actions: string[] = [];
      for (const kind of ['input', 'click'])
        document.addEventListener(kind, () => actions.push(kind));
      const phase = 'a-admit-during';
      const diagnose = () => run('seed', phase, true);
      expect(diagnose()).toBe(100);
      expect(run('completed-a', phase, true)).toBe(100);
      expect(run('example', phase, true)).toBe(0);
      tabs[3].setAttribute('aria-selected', 'false');
      tabs[5].setAttribute('aria-selected', 'true');
      expect(diagnose()).toBe(101);
      expect(input.value).toBe('');
      expect(actions).toEqual([]);
      expect(run('seed', phase)).toBe(0);
      expect(input.value).toBe('Branch');
      expect(diagnose()).toBe(101);
      expect(run('seed', phase)).toBe(0);
      expect(diagnose()).toBe(107);
      transcript.append(turn);
      turn.setAttribute('data-status', 'completed');
      turn.querySelector(
        '[data-testid=chat-user-message-bubble]',
      )!.textContent = 'Branch';
      turn.querySelector('[data-testid=chat-text]')!.textContent =
        'Development offline reply ready.';
      expect(diagnose()).toBe(113);
      expect(run('seed', phase)).toBe(0);
      pending.remove();
      expect(diagnose()).toBe(114);
      expect(run('seed', phase)).toBe(0);
      input.value = '';
      expect(diagnose()).toBe(117);
      expect(run('seed', phase)).toBe(1);
      expect(actions).toEqual(['input', 'click', 'click']);
    } finally {
      window.close();
    }
  });
  it('reports bounded pending reasons without crediting a partial, stale or obscured reply', () => {
    const { window, document, run } = page();
    try {
      const pending = (code: number) => {
        expect(run('completed-b', 'ab', true)).toBe(code);
        expect(run('completed-b', 'ab')).not.toBe(1);
      };
      const turn = document.querySelector('[data-testid=turn]')!;
      pending(109);
      turn.setAttribute('inert', '');
      pending(108);
      turn.removeAttribute('inert');
      turn.setAttribute('data-status', 'unknown');
      pending(110);
      turn.setAttribute('data-status', 'completed');
      const question = turn.querySelector(
        '[data-testid=chat-user-message-bubble]',
      )!;
      question.textContent = 'unrelated content';
      pending(111);
      question.textContent = 'Bravo';
      pending(112);
      turn.querySelector('[data-testid=chat-text]')!.textContent =
        'Development offline reply ready.';
      pending(102);
      document.querySelector<HTMLElement>(
        '[data-testid=chat-fixture-stop]',
      )!.dataset.testid = 'chat-fixture-send';
      pending(103);
      const input = document.querySelector('textarea')!;
      input.readOnly = false;
      for (const [id, code] of [
        ['refresh', 104],
        ['resume', 105],
        ['interrupted', 106],
      ] as const) {
        const notice = document.createElement('button');
        notice.dataset.testid = 'chat-fixture-' + id;
        document.body.append(notice);
        pending(code);
        notice.remove();
      }
      input.value = 'unrelated draft';
      pending(114);
      input.value = '';
      expect(run('completed-b', 'ab', true)).toBe(117);
      expect(run('completed-b', 'ab')).toBe(1);
    } finally {
      window.close();
    }
  });
  it('distinguishes the wrong resumed predecessor from a lost draft and requires both', () => {
    const { window, document, run } = page();
    try {
      const diagnose = () => run('completed-b', 'stop-b', true);
      const completion = () => run('completed-b', 'stop-b');
      const input = document.querySelector('textarea')!;
      input.readOnly = false;
      document.querySelector<HTMLElement>(
        '[data-testid=chat-fixture-stop]',
      )!.dataset.testid = 'chat-fixture-send';
      const prior = document.querySelector('[data-testid=turn]')!;
      const resumed = prior.cloneNode(true) as HTMLElement;
      resumed.setAttribute('data-status', 'completed');
      resumed.querySelector(
        '[data-testid=chat-user-message-bubble]',
      )!.textContent =
        'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
      resumed.querySelector('[data-testid=chat-text]')!.textContent =
        'Development offline reply ready.';
      prior.after(resumed);
      input.value = 'Bravo draft';
      expect(diagnose()).toBe(116);
      expect(completion()).toBe(0);
      prior.setAttribute('data-status', 'interrupted');
      input.value = 'Alpha draft';
      expect(diagnose()).toBe(114);
      expect(completion()).toBe(0);
      input.value = 'Bravo draft';
      expect(diagnose()).toBe(117);
      expect(completion()).toBe(1);
    } finally {
      window.close();
    }
  });
  it.each(['alpha', 'bravo'])(
    'checks the one-use explanation and tries Enter and submit before explicit first activation in %s',
    (step) => {
      const { window, document, run } = page();
      try {
        const tabs = document.querySelectorAll('[role=tab]');
        const target = step === 'alpha' ? 2 : 3;
        tabs[3].setAttribute('aria-selected', 'false');
        tabs[target].setAttribute('aria-selected', 'true');
        tabs[target].setAttribute('aria-busy', 'false');
        document
          .querySelector('[data-testid=chat-fixture-transcript]')!
          .replaceChildren();
        const form = document.createElement('form');
        const input = document.querySelector('textarea')!;
        input.readOnly = false;
        const button = document.querySelector<HTMLButtonElement>(
          '[data-testid=chat-fixture-stop]',
        )!;
        button.type = 'button';
        button.dataset.testid = 'chat-fixture-send';
        button.textContent = 'Send first message';
        const pending = document.createElement('div');
        pending.dataset.testid = 'chat-fixture-pending';
        pending.textContent = 'Pending offline fork.';
        form.append(input, button);
        document.body.append(form, pending);
        const actions: string[] = [];
        input.addEventListener('keydown', (e) => actions.push(e.key));
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          actions.push('submit');
        });
        button.addEventListener('click', () => actions.push('click'));
        const attempt = () => run(step, step === 'bravo' ? 'ab' : 'ba');
        expect(attempt()).toBe(0);
        expect(input.value).toBe(step === 'bravo' ? 'Bravo' : 'Alpha');
        expect(attempt()).toBe(0);
        expect(actions).toEqual([]);
        pending.textContent =
          'Pending offline fork. Sending the first message uses the branch point once. The original messages stay in the source conversation.';
        expect(attempt()).toBe(0);
        expect(actions).toEqual(['Enter', 'submit']);
        expect(attempt()).toBe(0);
        expect(actions).toEqual(['Enter', 'submit', 'click', 'click']);
        expect(attempt()).toBe(0);
        expect(actions).toHaveLength(4);
      } finally {
        window.close();
      }
    },
  );
});
describe.skipIf(process.platform === 'win32')(
  'private first-pair SQLite proof',
  () => {
    let raw: string, root: string, live: string, exit: string, seed: string;
    beforeEach(() => {
      raw = mkdtempSync(join(tmpdir(), 'fork-first-pair-proof-'));
      root = realpathSync(raw);
      const file = (dir: string) => {
        const path = join(root, dir);
        mkdirSync(path, { mode: 0o700 });
        return join(path, 'app.db');
      };
      live = file('live');
      exit = file('exit');
      seed = file('seed');
    });
    afterEach(() => removeTestDirectory(raw));
    function inspect(
      path: string,
      phase: string,
      when: string,
      expected: number,
      prior?: string,
      reason = phase + '/' + when,
    ) {
      const before = readFileSync(path);
      const result = spawnSync(
        process.execPath,
        [probe, sqlite, path, phase, when, ...(prior ? [prior] : [])],
        {
          timeout: 4000,
          maxBuffer: 4096,
          encoding: 'utf8',
          env: { ELECTRON_RUN_AS_NODE: '1', TMPDIR: tmpdir(), HOME: root },
        },
      );
      expect(result.error).toBeUndefined();
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe('');
      expect(result.status, reason).toBe(expected);
      expect(readFileSync(path).equals(before)).toBe(true);
    }
    async function write(
      path: string,
      action: (db: AppDatabase) => Promise<unknown>,
    ) {
      const db = openDbAtPath(path);
      try {
        await action(db);
      } finally {
        await db.destroy();
      }
    }
    const hash = (text: string) =>
      createHash('sha256').update(text).digest('hex');
    async function fixture(reverse = false) {
      const owners: string[] = [];
      const ids: string[] = [];
      let base = 0;
      let parent = '',
        child = '',
        alpha = '';
      async function save(
        db: AppDatabase,
        idx: number,
        position: number,
        text: string,
      ) {
        const start = base + idx * 10;
        const contextId = owners[position];
        const turns = new TurnsRepo(db);
        const { id: turnId } = await turns.create({
          workspaceId,
          contextId,
          idx,
          startedAt: start,
          mode: 'default',
          status: 'streaming',
          ...(position === 0
            ? {}
            : { harness: 'codex', model: 'offline-example-v1' }),
        });
        ids.push(turnId);
        if (position === 1)
          parent = 'offline48-' + hash('harness/offline48/' + turnId);
        if (position === 2)
          alpha = 'child49-' + hash('harness/offline49/' + contextId);
        if (position === 3)
          child = 'child49-' + hash('harness/offline49/' + contextId);
        if (position)
          await turns.setSessionId(
            turnId,
            position === 1
              ? parent
              : 'child49-' + hash('harness/offline49/' + contextId),
          );
        const events = new EventsRepo(db);
        await events.append({
          turnId,
          ts: start,
          event: { kind: 'user_message', text },
        });
        for (const [n, delta] of fragments
          .slice(0, idx <= 1 ? 4 : 1)
          .entries()) {
          await events.append({
            turnId,
            ts: idx === 0 ? start : start + n + 1,
            event: { kind: 'text', delta },
          });
        }
        if (idx <= 1)
          await turns.setStatus(turnId, 'completed', {
            endedAt: idx === 0 ? start : start + 5,
          });
      }
      await write(seed, async (db) => {
        await insertDevelopment(db, root, root, 'idle');
        const tabs = new ChatContextsRepo(db);
        for (const label of [
          'Untitled',
          'Offline fork example',
          'Forked chat',
          'Forked chat',
          'Forked chat',
          'Forked chat',
        ]) {
          const tab = await tabs.create({ workspaceId, label });
          owners.push(tab.id);
          base = Math.max(base, tab.createdAt);
        }
        await save(db, 0, 1, 'Show an offline fork example.');
        await save(db, 1, 5, 'Branch');
        await db
          .updateTable('chat_contexts')
          .set({
            initial_session_id: parent,
            initial_harness: 'codex',
            initial_model: 'offline-example-v1',
            fork_session: 1,
          })
          .where('position', 'in', [2, 3, 4])
          .execute();
      });
      copyFileSync(seed, live);
      await write(live, async (db) => {
        await db.updateTable('workspaces').set({ status: 'working' }).execute();
        for (const pos of reverse ? [3, 2] : [2, 3]) {
          const winner = await new ChatContextsRepo(db).claimForkSeed(
            owners[pos],
            workspaceId,
          );
          expect(winner).toMatchObject({
            id: owners[pos],
            initialSessionId: parent,
          });
        }
        if (reverse) {
          await save(db, 2, 3, 'Bravo');
          await save(db, 3, 2, 'Alpha');
        } else {
          await save(db, 2, 2, 'Alpha');
          await save(db, 3, 3, 'Bravo');
        }
      });
      return { owners, ids, base, parent, child, alpha };
    }

    it('requires two partial first replies, each in its original tab and session', async () => {
      const { owners, ids, parent, child, alpha, base } = await fixture();
      inspect(seed, 'ab', 'seed', 0);
      inspect(live, 'ab', 'live', 0);
      inspect(live, 'ba', 'live', 1);

      const faults: Record<string, (db: AppDatabase) => Promise<unknown>> = {
        'lost child session': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: null })
            .where('idx', '=', 3)
            .execute(),
        'child replayed parent': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: parent })
            .where('idx', '=', 3)
            .execute(),
        'first inherited sibling session': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: child })
            .where('idx', '=', 2)
            .execute(),
        'initial separate child lost': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: null })
            .where('idx', '=', 1)
            .execute(),
        'second inherits first session': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: alpha })
            .where('idx', '=', 3)
            .execute(),
        'third pending consumed': (db) =>
          db
            .updateTable('chat_contexts')
            .set({
              fork_session: 0,
              initial_session_id: null,
              initial_harness: null,
              initial_model: null,
            })
            .where('position', '=', 4)
            .execute(),
        'child reclassified': (db) =>
          db
            .updateTable('turns')
            .set({ context_id: owners[4] })
            .where('idx', '=', 3)
            .execute(),
        'hidden ancestry': (db) =>
          db
            .updateTable('turns')
            .set({ reverted_at: base })
            .where('idx', '=', 0)
            .execute(),
        'seed restored': (db) =>
          db
            .updateTable('chat_contexts')
            .set({
              fork_session: 1,
              initial_session_id: parent,
              initial_harness: 'codex',
              initial_model: 'offline-example-v1',
            })
            .where('position', '=', 3)
            .execute(),
        'first seed restored': (db) =>
          db
            .updateTable('chat_contexts')
            .set({
              fork_session: 1,
              initial_session_id: parent,
              initial_harness: 'codex',
              initial_model: 'offline-example-v1',
            })
            .where('position', '=', 2)
            .execute(),
        'early attention': (db) =>
          db
            .updateTable('workspaces')
            .set({ status: 'needs_attention' })
            .execute(),
        'wrong start order': (db) =>
          db
            .updateTable('events')
            .set({ ts: base + 32 })
            .where('turn_id', '=', ids[2])
            .where('kind', '=', 'text')
            .execute(),
        'missing partial': (db) =>
          db
            .deleteFrom('events')
            .where('turn_id', '=', ids[3])
            .where('kind', '=', 'text')
            .execute(),
        'unexpected private content': (db) =>
          db
            .updateTable('events')
            .set({ payload_json: '{"kind":"text","delta":"private-canary"}' })
            .where('turn_id', '=', ids[3])
            .where('kind', '=', 'text')
            .execute(),
      };
      for (const [reason, fault] of Object.entries(faults)) {
        copyFileSync(live, exit);
        await write(exit, fault);
        inspect(exit, 'ab', 'live', 1, undefined, reason);
      }
    }, 15000);

    it('examines committed WAL bytes and rejects a relinked WAL even if the main file is valid', async () => {
      const { parent } = await fixture();
      await write(live, async (db) => {
        await db
          .updateTable('turns')
          .set({ session_id: parent })
          .where('idx', '=', 2)
          .execute();
        copyFileSync(live, exit);
        inspect(exit, 'ab', 'live', 0);
        copyFileSync(live + '-wal', exit + '-wal');
        const wal = readFileSync(exit + '-wal');
        expect(wal.length).toBeGreaterThan(32);
        inspect(exit, 'ab', 'live', 1);
        expect(readFileSync(exit + '-wal')).toEqual(wal);
      });
      // Exercise the original seed copy separately. SQLite would ignore
      // a zero-byte WAL, so only ownership checks reject this file.
      inspect(seed, 'ab', 'seed', 0);
      writeFileSync(seed + '-wal', '', { mode: 0o600 });
      linkSync(seed + '-wal', join(root, 'unexpected-link'));
      inspect(seed, 'ab', 'seed', 1);
    });

    it('requires both seeds spent, no turn and no working edge for double claim', async () => {
      const { owners } = await fixture();
      copyFileSync(seed, exit);
      await write(exit, async (db) => {
        const tabs = new ChatContextsRepo(db);
        for (const pos of [2, 3])
          await tabs.claimForkSeed(owners[pos], workspaceId);
      });
      inspect(exit, 'double-claim', 'barrier', 0);
      inspect(seed, 'double-claim', 'barrier', 1);
      inspect(live, 'double-claim', 'barrier', 1);
      await write(exit, (db) =>
        db.updateTable('workspaces').set({ status: 'working' }).execute(),
      );
      inspect(exit, 'double-claim', 'barrier', 1);
    });

    it.each([
      { kind: 'hard', link: linkSync },
      { kind: 'symbolic', link: symlinkSync },
    ])('rejects a $kind link to the live snapshot', async ({ link }) => {
      await fixture();
      link(live, exit);
      inspect(exit, 'ab', 'live', 1);
    });

    it('requires the reverse order to have its own child session on the older row', async () => {
      const { ids, parent } = await fixture(true);
      inspect(live, 'ba', 'live', 0);
      inspect(live, 'ab', 'live', 1);
      await write(live, (db) =>
        db
          .updateTable('turns')
          .set({ session_id: parent })
          .where('id', '=', ids[2])
          .execute(),
      );
      inspect(live, 'ba', 'live', 1);
    });
    it.each(['a', 'b'])(
      'distinguishes pending, spent, inserted and captured states of %s during the other first Send',
      async (target) => {
        const prefix = (name: string) => target + '-' + name;
        const pos = target === 'a' ? 2 : 3;
        const { ids, owners, parent } = await fixture(target === 'a');
        await write(live, (db) =>
          db
            .deleteFrom('events')
            .where('turn_id', '=', ids[3])
            .where('kind', '=', 'text')
            .execute(),
        );
        inspect(live, prefix('capture-after'), 'barrier', 0);
        inspect(live, prefix('capture-during'), 'barrier', 1);
        await write(live, (db) =>
          db
            .updateTable('turns')
            .set({ session_id: null })
            .where('idx', '=', 3)
            .execute(),
        );
        for (const phase of ['admit-after', 'capture-before', 'capture-during'])
          inspect(live, prefix(phase), 'barrier', 0);
        inspect(live, prefix('capture-after'), 'barrier', 1);
        await write(live, async (db) => {
          await db.deleteFrom('events').where('turn_id', '=', ids[3]).execute();
          await db.deleteFrom('turns').where('idx', '=', 3).execute();
        });
        for (const phase of [
          'claim-after',
          'admit-before',
          'admit-during',
          'lost',
        ])
          inspect(live, prefix(phase), 'barrier', 0);
        inspect(live, prefix('claim-during'), 'barrier', 1);
        await write(live, (db) =>
          db
            .updateTable('chat_contexts')
            .set({
              fork_session: 1,
              initial_harness: 'codex',
              initial_model: 'offline-example-v1',
              initial_session_id: parent,
            })
            .where('id', '=', owners[pos])
            .execute(),
        );
        inspect(live, prefix('claim-before'), 'barrier', 0);
        inspect(live, prefix('claim-during'), 'barrier', 0);
        inspect(live, prefix('claim-after'), 'barrier', 1);
        inspect(live, prefix('lost'), 'barrier', 1);
      },
      15000,
    );
    it('requires a distinct claim for each owner, two distinct native tickets and both committed partials', async () => {
      const { ids, owners, parent, base, alpha } = await fixture();
      copyFileSync(live, exit);
      await write(exit, async (db) => {
        const events = new EventsRepo(db),
          turns = new TurnsRepo(db);
        for (const i of [2, 3]) {
          const start = base + 30 + i * 10;
          for (const [n, delta] of fragments.slice(1).entries()) {
            await events.append({
              turnId: ids[i],
              ts: start + n,
              event: { kind: 'text', delta },
            });
          }
          await turns.setStatus(ids[i], 'completed', { endedAt: start + 3 });
        }
        await db.updateTable('workspaces').set({ status: 'idle' }).execute();
      });
      const digest = (...args: unknown[]) => hash(JSON.stringify(args));
      const a = digest(1, owners[2], 'x'),
        b = digest(1, owners[3], 'y');
      const native = join(root, 'first.1'),
        node = join(root, 'first.receipts');
      const tickets =
        a + ' ' + digest(ids[2]) + '\n' + b + ' ' + digest(ids[3]) + '\n';
      const execution = (
        id: string,
        text: string,
        session = parent,
        first = true,
      ) =>
        'execute ' +
        digest(id, first, session, 'codex', 'offline-example-v1', text, false);
      const lines = [
        'claim ' + digest(owners[5]),
        execution(owners[5], 'Branch'),
        'dispatch ' + digest(a),
        'claim ' + digest(owners[2]),
        execution(owners[2], 'Alpha'),
        'partial ' + digest(a, ids[2]),
        'dispatch ' + digest(b),
        'claim ' + digest(owners[3]),
        execution(owners[3], 'Bravo'),
        'partial ' + digest(b, ids[3]),
      ];
      const record = (rows: string[]) =>
        writeFileSync(node, rows.join('\n') + '\n', { mode: 0o600 });
      writeFileSync(native, tickets, { mode: 0o600 });
      record(lines);
      inspect(exit, 'ab', 'exit', 0, live);
      for (const [i, entry] of lines.entries()) {
        const missing = lines.filter((_, j) => j !== i);
        record(missing);
        inspect(exit, 'ab', 'exit', 1, live, 'lost ' + i);
        record([...lines.slice(0, i), entry, ...lines.slice(i)]);
        inspect(exit, 'ab', 'exit', 1, live, 'duplicated ' + i);
      }
      for (const [i, wrong] of [
        [3, lines[7]],
        [4, execution(owners[2], 'Alpha', parent, false)],
        [5, 'partial ' + digest(a, ids[3])],
        [7, lines[3]],
        [8, execution(owners[3], 'Bravo', alpha)],
        [9, 'partial ' + digest(b, ids[2])],
      ] as const) {
        const changed = lines.slice();
        changed[i] = wrong;
        record(changed);
        inspect(exit, 'ab', 'exit', 1, live);
      }
      for (const idx of [3, 7]) {
        const changed = lines.slice();
        [changed[idx], changed[idx + 1]] = [changed[idx + 1], changed[idx]];
        record(changed);
        inspect(exit, 'ab', 'exit', 1, live);
      }
      record(lines);
      for (const bad of [
        tickets.replace(b, a),
        tickets.replace(digest(ids[3]), digest(ids[0])),
        tickets + tickets,
      ]) {
        writeFileSync(native, bad);
        inspect(exit, 'ab', 'exit', 1, live);
      }
      writeFileSync(native, tickets);
      await write(exit, (db) =>
        db
          .updateTable('events')
          .set({ ts: base + 25 })
          .where('turn_id', '=', ids[2])
          .where('ts', '=', base + 21)
          .execute(),
      );
      inspect(
        exit,
        'ab',
        'exit',
        1,
        live,
        'replaced committed event timestamp',
      );
    }, 20000);
  },
);
