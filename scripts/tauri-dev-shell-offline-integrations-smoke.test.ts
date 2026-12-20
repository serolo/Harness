import { link, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import { describe, expect, it, onTestFinished } from 'vitest';
import { DevShellOfflineIntegrations } from '../src/main/tauri/devShellOfflineIntegrations';
import {
  integrationsRecord,
  offlineIntegrationsProfile,
} from '../src/test/tauriOfflineIntegrations';
import {
  expectedSlots,
  instrumentWriter,
  phases,
} from './tauri-dev-shell-offline-integrations-smoke.mjs';
import { inspectIntegrationsSlots } from './tauri-workflow/integrations-storage.mjs';

describe('private Integrations crash driver', () => {
  it('never repairs a stale restored readback and dispatches only an explicit installed choice', async () => {
    const source = await readFile(
      new URL('./tauri-workflow/integrations-recovery.js', import.meta.url),
      'utf8',
    );
    const { window } = new JSDOM(`
      <section id="settings-section-integrations">
        <div id="offline-integrations" data-state="ready" data-revision="2" data-status="3">
          Offline integration simulation
          No real account is connected. Samples are discarded on quit.
          Not connected
          <span>The simulated inspection failed.</span>
          <button id="integrations-refresh">Refresh</button>
          <button id="integrations-begin">Sign in</button>
          <select id="integrations-sample">
            <option value="3" selected>Failed</option>
            <option value="0">Installed</option>
          </select>
        </div>
      </section>`);
    onTestFinished(() => window.close());
    const { document, Event } = window;
    const panel = document.getElementById('offline-integrations')!;
    const select = document.querySelector('select')!;
    const writes: string[] = [];
    panel.addEventListener('change', () => writes.push(select.value));
    const probe = runInNewContext(source + '\n_integrationsRecovery', {
      Event,
    });
    const step = (name: string) =>
      probe(name, {
        overlay: document.body,
        byId: (id: string, scope: Element) => scope.querySelector('#' + id),
        text: (node: Element) => node.textContent,
        enabled: (node: Element | null) => node?.matches(':enabled'),
      });
    for (let poll = 0; poll < 3; poll++) expect(step('jira-restored')).toBe(0);
    expect(select.value).toBe('3');
    expect(writes).toEqual([]);
    expect(step('jira-choose-installed')).toBe(1);
    expect(writes).toEqual(['0']);
    // The selection can change before the sidecar acknowledges revision 3.
    expect(step('jira-restored')).toBe(0);
    panel.dataset.status = '0';
    panel.dataset.revision = '3';
    panel.querySelector('span')!.textContent =
      'The simulated CLI is installed and signed out.';
    expect(step('jira-restored')).toBe(1);
    expect(step('jira-restored')).toBe(1);
    expect(writes).toEqual(['0']);
  });

  it('distinguishes committed, torn, staged and untouched bytes across all 22 phases', () => {
    const launch = 'ab'.repeat(32);
    const record = (revision: number, status: number) =>
      integrationsRecord(launch, { revision, status });
    const empty = { a: '', b: '' };
    const a = record(1, 4);
    const b = record(2, 4);
    const logout = record(3, 0);
    const cut = logout.indexOf('"checksum"');
    const checkpoints = {
      lifecycle: { a: record(5, 0), b: record(4, 4) },
      keyboard: { a, b: '' },
      samples: { a: logout, b: record(2, 3) },
      section: empty,
      'held-section': empty,
      acknowledged: { a, b: '' },
      cancel: empty,
      pending: empty,
      'held-reload': empty,
      'held-cancel': empty,
      logout: { a: logout, b },
      first: { a: '?', b: '' },
      before: { a, b: '' },
      partial: { a, b: '?' + b.slice(1, 17) },
      overwrite: { a: '?' + logout.slice(1, cut) + a.slice(cut), b },
      staged: { a, b: '?' + b.slice(1) },
      after: { a, b },
      'logout-staged': { a: '?' + logout.slice(1), b },
      'logout-after': { a: logout, b },
      reload: { a, b },
      exhausted: { a, b: '' },
      shutdown: empty,
    };
    expect(phases).toStrictEqual(Object.keys(checkpoints));
    for (const [name, expected] of Object.entries(checkpoints))
      expect(expectedSlots(name, launch)).toStrictEqual(expected);
    expect(() => expectedSlots('held-unknown', launch)).toThrow();
  });

  it('requires unique injection anchors and places each interruption on the intended side of publication', () => {
    const admitted = 'this.active = integrationsRequest;';
    const invalidate = 'writeIntegrations(target.fd, "?");';
    const stage = 'writeIntegrations(target.fd, "?" + body);';
    const publish = 'writeIntegrations(target.fd, "!");';
    const verify = 'if (integrationsContents(target) !== "!" + body)';
    const anchors = [admitted, invalidate, stage, publish, verify];
    const source = anchors.join('\n');
    const patched = instrumentWriter(source);
    for (const anchor of anchors) {
      expect(() => instrumentWriter(source.replace(anchor, ''))).toThrow();
      expect(() => instrumentWriter(source + anchor)).toThrow();
    }
    const between = (start: string, end: string) =>
      patched.slice(patched.indexOf(start), patched.indexOf(end));
    const held = between(admitted, invalidate);
    expect(held).toContain("integrationsRequest.action === 'complete'");
    expect(held.indexOf("mark44('integrations-held')")).toBeGreaterThan(0);
    expect(held.indexOf("mark44('integrations-retired')")).toBeGreaterThan(
      held.indexOf("mark44('integrations-held')"),
    );
    expect(held).toContain("exit44('before')");
    for (const phase of ['first', 'partial', 'overwrite'])
      expect(between(invalidate, stage)).toContain("exit44('" + phase + "')");
    for (const phase of ['staged', 'logout-staged'])
      expect(between(stage, publish)).toContain("exit44('" + phase + "')");
    for (const phase of ['after', 'reload', 'logout-after'])
      expect(between(publish, verify)).toContain("exit44('" + phase + "')");
    expect(source).not.toContain('SIGKILL');
  });

  it.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
    'requires both original slots and the exact predecessor after real sign-in, renewal and logout',
    async () => {
      const { root, profile, pins, a, b, digest } =
        await offlineIntegrationsProfile();
      const session = new DevShellOfflineIntegrations(root, digest);
      onTestFinished(() => session.close());
      const expected = expectedSlots('lifecycle', digest);
      const inspect = (slots = expected) =>
        inspectIntegrationsSlots(profile, pins, slots);
      await inspect(expectedSlots('pending', digest));
      await expect(inspect()).rejects.toThrow();
      const send = (request: unknown) => session.request('main:1', request);
      let state = await send({ action: 'read' });
      const step = async (action: string, sample?: number) => {
        state = await send({
          action,
          revision: state.revision,
          token: state.token,
          ...(sample === undefined ? {} : { sample }),
        });
      };
      await step('sample', 1);
      await step('sample', 0);
      await step('begin');
      await step('cancel');
      for (const action of [
        'begin',
        'complete',
        'refresh',
        'begin',
        'cancel',
        'begin',
        'complete',
        'refresh',
      ])
        await step(action);
      await expect(inspect()).rejects.toThrow();
      await step('logout');
      await step('refresh');
      await inspect();
      session.close();
      await inspect();
      await expect(
        inspect(expectedSlots('lifecycle', 'a'.repeat(64))),
      ).rejects.toThrow();
      for (const bad of [
        '',
        '?' + expected.b.slice(1),
        expected.b + '\n',
        expected.a,
      ]) {
        await writeFile(b, bad);
        await expect(inspect()).rejects.toThrow();
      }
      await writeFile(b, expected.b);
      await link(a, a + '-alias');
      await expect(inspect()).rejects.toThrow();
      await unlink(a + '-alias');
      await inspect();
      await rename(b, b + '-original');
      await writeFile(b, expected.b, { flag: 'wx', mode: 0o600 });
      await expect(inspect()).rejects.toThrow();
    },
  );
});
