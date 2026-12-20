import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { Script, createContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import { describe, it, expect } from 'vitest';
import { compare } from './observations.mjs';
import { offlineEnvironmentProfile } from '../../src/test/tauriOfflineEnvironment';
import {
  integrationsRecord,
  offlineIntegrationsProfile,
} from '../../src/test/tauriOfflineIntegrations';
import {
  completedIntegrations,
  inspectIntegrationsSlots,
} from './integrations-storage.mjs';
import {
  completedEnvironment,
  environmentRecord,
  inspectEnvironmentSlots,
} from './environment-storage.mjs';
import {
  agentsMatch,
  consumeAgentsEvidence,
  consumeEnvironmentEvidence,
  consumeIntegrationsEvidence,
  createReceiver,
  environmentMatches,
  integrationsMatch,
  openTauri,
  registrationMatches,
} from './tauri.mjs';

const challenge = 'ba'.repeat(32);
const binding = { fixture: 'changed', challenge };
const records = [
  { id: 'changed.workspace', outcome: 'selected' },
  { id: 'changed.files', outcome: 'capability-error' },
  { id: 'changed.changes', outcome: 'error-zero' },
];
const ready = JSON.stringify({ ...binding, phase: 'ready' });
const result = { ...binding, phase: 'result', records };
const closed = JSON.stringify({ ...binding, phase: 'closed' });
const receiver = () => createReceiver('changed', challenge);

describe('Tauri verification-only child handshake', () => {
  it('accepts one complete exchange per challenge', () => {
    const receive = receiver();
    expect(receive(ready)).toBeUndefined();
    expect(receive(JSON.stringify(result))).toStrictEqual(records);
    expect(receive(closed)).toBeUndefined();
    expect(() => receive(ready)).toThrow();
  });
  it('denies missing, stale and duplicate phases', () => {
    const raw = JSON.stringify(result);
    for (const seq of [
      [raw],
      [closed],
      [ready, ready],
      [ready, closed],
      [ready, raw, raw],
      [ready, raw, closed, closed],
      [ready, raw, ready],
    ]) {
      const receive = receiver();
      expect(() => seq.forEach((line) => receive(line))).toThrow();
    }
  });
  it('rejects malformed, replayed and content-bearing results without echoing diagnostics', () => {
    const canary = 'private-workflow-canary';
    for (const raw of [
      '',
      canary,
      ready + '\n' + closed,
      ...[
        { ...result, challenge: '0'.repeat(64) },
        { ...result, fixture: 'clean' },
        { ...result, mode: 'fixture-git-staging' },
        { ...result, stderr: canary },
        { ...result, records: records.slice(1) },
        { ...result, records: [...records].reverse() },
        { ...result, records: [records[0], records[0], records[2]] },
        {
          ...result,
          records: [{ ...records[0], outcome: canary }, ...records.slice(1)],
        },
        {
          ...result,
          records: [
            { ...records[0], text: canary.repeat(9000) },
            ...records.slice(1),
          ],
        },
        {
          ...result,
          records: [
            { ...records[0], id: 'clean.workspace' },
            ...records.slice(1),
          ],
        },
      ].map((v) => JSON.stringify(v)),
    ]) {
      const attempt = () => {
        const receive = receiver();
        receive(ready);
        receive(raw);
      };
      expect(attempt).toThrow();
      expect(attempt).not.toThrow(/private-workflow-canary/);
    }
  });
  it('rejects opt-in and imported launch selectors before building or launching', async () => {
    for (const fixture of [
      'imported-read-only',
      'fixture-chat',
      '--agent-sign-in',
      'clean\0',
    ]) {
      await expect(
        openTauri(fixture, new AbortController().signal),
      ).rejects.toThrow();
    }
  });
});

it.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'requires the exact edited server and ordered arguments in slot A alongside the empty sixth revision in slot B',
  async () => {
    const { profile, pins, digest, a, b } = await offlineEnvironmentProfile();
    const expected = completedEnvironment(digest);
    const inspect = () => inspectEnvironmentSlots(profile, pins, expected);
    const server = { server: 2, args: [3, 2], env: [[1, 1]] };
    await writeFile(b, environmentRecord(digest, 6));
    for (const wrong of [
      '',
      environmentRecord(digest, 3, [], [server]),
      environmentRecord(digest, 5),
      environmentRecord(digest, 5, [], [{ ...server, args: [2, 3] }]),
      environmentRecord(digest, 5, [], [{ ...server, env: [] }]),
    ]) {
      await writeFile(a, wrong);
      await expect(inspect()).rejects.toThrow();
    }
    await writeFile(a, environmentRecord(digest, 5, [], [server]));
    await inspect();
    await writeFile(b, environmentRecord(digest, 4));
    await expect(inspect()).rejects.toThrow();
  },
);

it.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'requires both original Integrations slots, including the prior connected revision after logout',
  async () => {
    const { profile, pins, digest, a, b } = await offlineIntegrationsProfile();
    const expected = completedIntegrations(digest);
    const inspect = () => inspectIntegrationsSlots(profile, pins, expected);
    const unused = () =>
      inspectIntegrationsSlots(profile, pins, { a: '', b: '' });
    const disconnected = integrationsRecord(digest, { revision: 5, status: 0 });
    const connected = integrationsRecord(digest, { revision: 4, status: 4 });
    await unused();
    await writeFile(a, disconnected);
    await expect(unused()).rejects.toThrow();
    await expect(inspect()).rejects.toThrow();
    await writeFile(b, connected);
    await inspect();
    for (const invalid of [
      '?' + connected.slice(1),
      integrationsRecord(challenge, { revision: 4, status: 4 }),
      integrationsRecord(digest, { revision: 3, status: 4 }),
      integrationsRecord(digest, { revision: 4, status: 0 }),
      disconnected,
    ]) {
      await writeFile(b, invalid);
      await expect(inspect()).rejects.toThrow();
    }
    await writeFile(b, connected);
    await writeFile(a, integrationsRecord(digest, { revision: 5, status: 4 }));
    await expect(inspect()).rejects.toThrow();
    await writeFile(a, disconnected);
    await inspect();
    await rename(a, a + '.old');
    await writeFile(a, disconnected, { flag: 'wx', mode: 0o600 });
    await expect(inspect()).rejects.toThrow();
  },
);

describe('private ordinary chat exchange', () => {
  const fixture = 'clean';
  const outcomes =
    'selected readme clean terminal-only disconnected registration-denied create-enabled worktree-only offered offered loaded loaded preferences-only restricted restricted persisted-once completed-reloaded'.split(
      ' ',
    );
  const clean =
    'workspace files changes toolbar github project branch location prs issues usage metrics agents environment integrations theme chat'
      .split(' ')
      .map((name, i) => ({ id: 'clean.' + name, outcome: outcomes[i] }));
  const chat = [
    'empty',
    'sent',
    'partial',
    1,
    4,
    1,
    1,
    'committed',
    'reloaded',
  ];
  const envelope = {
    fixture,
    challenge,
    phase: 'result',
    records: clean,
    chat,
  };
  const start = () => {
    const read = createReceiver(fixture, challenge);
    read(JSON.stringify({ fixture, challenge, phase: 'ready' }));
    return read;
  };
  it('requires ordered, challenge-bound evidence only on clean chat success', () => {
    const good = JSON.stringify(envelope);
    for (const bad of [
      { ...envelope, chat: undefined },
      { ...envelope, chat: true },
      { ...envelope, chat: [...chat].reverse() },
      ...chat.map((_, i) => ({
        ...envelope,
        chat: chat.map((value, j) => (i === j ? 'bad' : value)),
      })),
      { ...envelope, chat: [...chat, 'private-canary'] },
      { ...envelope, challenge: 'fc'.repeat(32) },
      { ...envelope, fixture: 'changed' },
      {
        ...envelope,
        records: [
          ...clean.slice(0, -1),
          { id: 'clean.chat', outcome: 'composer-disabled' },
        ],
      },
      {
        ...envelope,
        records: [
          ...clean.slice(0, -1),
          {
            id: 'clean.chat',
            outcome: 'completed-reloaded',
            contextId: 'another',
          },
        ],
      },
    ]) {
      const receive = start();
      expect(() => receive(JSON.stringify(bad))).toThrow(
        'tauri-comparison-evidence',
      );
      expect(() => receive(good)).toThrow();
    }
    const changed = receiver();
    changed(ready);
    expect(() => changed(JSON.stringify({ ...result, chat }))).toThrow();
  });
  const location = [
    'selected',
    'created',
    'reloaded',
    'archived',
    'restored',
    'development',
    1,
    1,
    1,
    1,
    1,
    1,
  ];
  const lifecycle = {
    ...envelope,
    records: clean.map((row) =>
      row.id === 'clean.location' ? { ...row, outcome: 'both' } : row,
    ),
    location,
  };
  const firstId = '01923456-aaaa-7abc-8bcd-0123456789ab';
  const secondId = '01923456-aaaa-7abc-8bcd-0123456789ac';
  const otherId = '01923456-aaaa-7abc-8bcd-0123456789ad';
  function registrationResult(first = firstId, second = secondId) {
    const registration = [
      'cancelled',
      'added',
      'listed',
      'reloaded',
      'kept',
      'removed',
      'registered-again',
      'removed-again',
      'development',
      1,
      5,
      createHash('sha256')
        .update(JSON.stringify([challenge, first, second]))
        .digest('hex'),
    ];
    return {
      ...lifecycle,
      records: lifecycle.records.map((row) =>
        row.id === 'clean.project' ? { ...row, outcome: 'menu-only' } : row,
      ),
      registration,
    };
  }

  const marker = 'de'.repeat(32);
  function agentsResult() {
    const base = registrationResult();
    const digest = createHash('sha256')
      .update(JSON.stringify([challenge, 'agents', marker, 4, 4, 8]))
      .digest('hex');
    return {
      ...base,
      records: base.records.map((row) =>
        row.id === 'clean.agents' ? { ...row, outcome: 'cli-and-key' } : row,
      ),
      agents: ['claude_code', 'codex', 4, 4, 8, digest],
    };
  }
  function environmentResult() {
    const base = agentsResult();
    const digest = createHash('sha256')
      .update(JSON.stringify([challenge, 'environment', marker, 6, 6, 1]))
      .digest('hex');
    return {
      ...base,
      records: base.records.map((row) =>
        row.id === 'clean.environment' ? { ...row, outcome: 'editable' } : row,
      ),
      environment: [1, 6, 6, 1, 1, digest],
    };
  }
  function integrationsResult() {
    const base = environmentResult();
    const digest = createHash('sha256')
      .update(JSON.stringify([challenge, 'integrations', marker, 5, 5, 2, 2]))
      .digest('hex');
    return {
      ...base,
      records: base.records.map((row) =>
        row.id === 'clean.integrations' ? { ...row, outcome: 'managed' } : row,
      ),
      integrations: [1, 5, 5, 2, 2, digest],
    };
  }
  it('binds managed to the immutable original batch once without granting isolated comparison credit', () => {
    const full = integrationsResult();
    const receive = start();
    const original = receive(JSON.stringify(full));
    receive(JSON.stringify({ fixture, challenge, phase: 'closed' }));
    expect(original).toEqual(full.records);
    expect(Object.isFrozen(original)).toBe(true);
    expect(original.every(Object.isFrozen)).toBe(true);
    for (const copy of [[...original], structuredClone(original)])
      expect(integrationsMatch(copy, challenge, marker)).toBe(false);
    expect(integrationsMatch(original, challenge, marker)).toBe(true);
    expect(integrationsMatch(original, challenge, marker)).toBe(false);
    expect(environmentMatches(original, challenge, marker)).toBe(true);
    expect(agentsMatch(original, challenge, marker)).toBe(true);
    expect(registrationMatches(original, challenge, firstId, secondId)).toBe(
      true,
    );
    expect(consumeIntegrationsEvidence(original)).toBe(false);
    const all = [...original, ...records];
    const unpaired = compare(all, all, null);
    expect(unpaired.exitCode).toBe(2);
    for (const i of [5, 7, 12, 13, 14, 16])
      expect(unpaired.rows[i].delta).toBe('boundary-failure');
  });
  it('spends Integrations on the first challenge, marker or domain mismatch', () => {
    const full = integrationsResult();
    for (const [nonce, launch, digest] of [
      [marker, marker, full.integrations[5]],
      [challenge, challenge, full.integrations[5]],
      [challenge, marker, full.environment[5]],
      [challenge, marker, full.agents[5]],
    ]) {
      const integrations = [...full.integrations.slice(0, 5), digest];
      const batch = start()(JSON.stringify({ ...full, integrations }));
      expect(integrationsMatch(batch, nonce, launch)).toBe(false);
      expect(integrationsMatch(batch, challenge, marker)).toBe(false);
      expect(consumeIntegrationsEvidence(batch)).toBe(false);
    }
  });
  it('seals the receiver on a misplaced, stale, surplus or malformed Integrations receipt', () => {
    const full = integrationsResult();
    const { integrations } = full;
    const line = JSON.stringify(full);
    for (const bad of [
      { ...environmentResult(), integrations },
      { ...full, integrations: undefined },
      { ...full, integrations: [...integrations, 0] },
      { ...full, integrations: integrations.slice(1) },
      { ...full, integrations: full.environment },
      { ...full, environment: integrations },
      { ...full, extra: integrations },
      { ...full, integrations: [1, 5, 0, 0, 0, integrations[5]] },
      ...[2, 4, 6, 1, 1, 'A'.repeat(64)].map((fault, i) => ({
        ...full,
        integrations: integrations.map((v, j) => (j === i ? fault : v)),
      })),
      ...[
        { feed: 1 },
        { id: 'clean.environment' },
        { outcome: 'editable' },
      ].map((patch) => ({
        ...full,
        records: full.records.map((row, i) =>
          i === 14 ? { ...row, ...patch } : row,
        ),
      })),
    ]) {
      const receive = start();
      expect(() => receive(JSON.stringify(bad))).toThrow(
        'tauri-comparison-evidence',
      );
      expect(() => receive(line)).toThrow();
    }
    expect(() =>
      start()(
        line.replace('"integrations":', '"integrations":[],"integrations":'),
      ),
    ).toThrow();
    const changed = receiver();
    changed(ready);
    expect(() =>
      changed(JSON.stringify({ ...result, integrations })),
    ).toThrow();
    const open = createReceiver(fixture, challenge);
    expect(() =>
      open(
        JSON.stringify({ fixture, challenge, phase: 'ready', integrations }),
      ),
    ).toThrow();
    const close = start();
    close(line);
    expect(() =>
      close(
        JSON.stringify({ fixture, challenge, phase: 'closed', integrations }),
      ),
    ).toThrow();
  });
  it('checks Environment once on the exact clean array, independently of Agents and the paired grant', () => {
    const full = environmentResult();
    const line = JSON.stringify(full);
    const receive = start();
    const original = receive(line);
    receive(JSON.stringify({ fixture, challenge, phase: 'closed' }));
    expect(original).toEqual(full.records);
    for (const copy of [[...original], structuredClone(original)])
      expect(environmentMatches(copy, challenge, marker)).toBe(false);
    expect(environmentMatches(original, challenge, marker)).toBe(true);
    expect(environmentMatches(original, challenge, marker)).toBe(false);
    expect(agentsMatch(original, challenge, marker)).toBe(true);
    expect(registrationMatches(original, challenge, firstId, secondId)).toBe(
      true,
    );
    expect(consumeEnvironmentEvidence(original)).toBe(false);
    const all = [...original, ...records];
    const unpaired = compare(all, all, null);
    expect(unpaired.exitCode).toBe(2);
    for (const i of [5, 7, 12, 13, 16])
      expect(unpaired.rows[i].delta).toBe('boundary-failure');
    for (const [nonce, launch, digest] of [
      [marker, marker, full.environment[5]],
      [challenge, challenge, full.environment[5]],
      [challenge, marker, full.agents[5]],
    ]) {
      const environment = [...full.environment.slice(0, 5), digest];
      const batch = start()(JSON.stringify({ ...full, environment }));
      expect(environmentMatches(batch, nonce, launch)).toBe(false);
      expect(environmentMatches(batch, challenge, marker)).toBe(false);
    }
  });
  it('retires the handshake on missing, extra, misplaced or incomplete Environment proof', () => {
    const full = environmentResult();
    const { environment } = full;
    const line = JSON.stringify(full);
    for (const bad of [
      { ...agentsResult(), environment },
      { ...full, environment: undefined },
      { ...full, environment: [...environment, 0] },
      { ...full, environment: environment.slice(1) },
      { ...full, environment: full.agents },
      { ...full, agents: environment },
      { ...full, extra: environment },
      { ...full, environment: [1, 6, 0, 0, 0, environment[5]] },
      ...[2, 5, 7, 0, false, 'A'.repeat(64)].map((fault, i) => ({
        ...full,
        environment: environment.map((v, j) => (j === i ? fault : v)),
      })),
      ...['managed', 'editable'].map((outcome) => ({
        ...full,
        records: full.records.map((row, i) =>
          i === 14 ? { ...row, outcome } : row,
        ),
      })),
      {
        ...full,
        records: full.records.map((row, i) =>
          i === 13 ? { ...row, feed: 1 } : row,
        ),
      },
    ]) {
      const receive = start();
      expect(() => receive(JSON.stringify(bad))).toThrow(
        'tauri-comparison-evidence',
      );
      expect(() => receive(line)).toThrow();
    }
    const duplicate = line.replace(
      '"environment":',
      '"environment":[],"environment":',
    );
    expect(() => start()(duplicate)).toThrow('tauri-comparison-evidence');
    const changed = receiver();
    changed(ready);
    expect(() => changed(JSON.stringify({ ...result, environment }))).toThrow(
      'tauri-comparison-evidence',
    );
  });
  it('spends the Agents binding on the first attempt and never grants paired credit from a serialized result', () => {
    const line = JSON.stringify(agentsResult());
    const original = start()(line);
    for (const copy of [[...original], structuredClone(original)])
      expect(agentsMatch(copy, challenge, marker)).toBe(false);
    expect(agentsMatch(original, challenge, marker)).toBe(true);
    expect(agentsMatch(original, challenge, marker)).toBe(false);
    expect(consumeAgentsEvidence(original)).toBe(false);
    expect(registrationMatches(original, challenge, firstId, secondId)).toBe(
      true,
    );
    for (const [nonce, digest] of [
      [marker, marker],
      [challenge, challenge],
    ]) {
      const batch = start()(line);
      expect(agentsMatch(batch, nonce, digest)).toBe(false);
      expect(agentsMatch(batch, challenge, marker)).toBe(false);
    }
    const all = [...original, ...records];
    const paired = compare(all, all, null);
    expect(paired.exitCode).toBe(2);
    for (const i of [5, 7, 12, 16])
      expect(paired.rows[i].delta).toBe('boundary-failure');
  });
  it('rejects omitted, corrupted, misplaced, mixed and duplicate Agents receipts and retires the exchange', () => {
    const full = agentsResult();
    const { agents } = full;
    const line = JSON.stringify(full);
    for (const bad of [
      { ...registrationResult(), agents },
      { ...full, agents: undefined },
      { ...full, agents: [...agents, 0] },
      { ...full, agents: agents.slice(1) },
      { ...full, agents: full.registration },
      { ...full, location: agents },
      { ...full, challenge: marker },
      ...['codex', 'claude_code', 3, 5, 7, 'A'.repeat(64)].map((fault, i) => ({
        ...full,
        agents: agents.map((v, j) => (i === j ? fault : v)),
      })),
      ...[13, 14].map((i) => ({
        ...full,
        records: full.records.map((row, j) =>
          i === j
            ? { ...row, outcome: i === 13 ? 'editable' : 'managed' }
            : row,
        ),
      })),
      {
        ...full,
        records: full.records.map((row) =>
          row.id === 'clean.agents' ? { ...row, extra: 'private-canary' } : row,
        ),
      },
    ]) {
      const receive = start();
      expect(() => receive(JSON.stringify(bad))).toThrow(
        'tauri-comparison-evidence',
      );
      expect(() => receive(line)).toThrow();
    }
    const duplicate = line.replace('"agents":', '"agents":[],"agents":');
    expect(() => start()(duplicate)).toThrow('tauri-comparison-evidence');
    const changed = receiver();
    changed(ready);
    expect(() => changed(JSON.stringify({ ...result, agents }))).toThrow(
      'tauri-comparison-evidence',
    );
  });
  it('binds the project receipt once to the original result array, challenge and ordered SQLite identities', () => {
    const serialized = JSON.stringify(registrationResult());
    const original = start()(serialized);
    const matches = (rows: unknown[]) =>
      registrationMatches(rows, challenge, firstId, secondId);
    expect(matches([...original])).toBe(false);
    expect(matches(structuredClone(original))).toBe(false);
    expect(matches(original)).toBe(true);
    expect(matches(original)).toBe(false);
    expect(matches(start()(JSON.stringify(lifecycle)))).toBe(false);
    for (const [nonce, first, second] of [
      ['fa'.repeat(32), firstId, secondId],
      [challenge, secondId, firstId],
      [challenge, otherId, secondId],
      [challenge, firstId, otherId],
      [challenge, firstId, firstId],
    ]) {
      const batch = start()(serialized);
      expect(registrationMatches(batch, nonce, first, second)).toBe(false);
      expect(matches(batch)).toBe(false);
    }
  });
  it('rejects a repeated registration identity even if the receipt hashes that same ID twice', () => {
    const repeated = start()(
      JSON.stringify(registrationResult(firstId, firstId)),
    );
    expect(registrationMatches(repeated, challenge, firstId, firstId)).toBe(
      false,
    );
  });
  it('requires the complete project lifecycle independently of the location and chat proofs', () => {
    const complete = registrationResult();
    const { registration } = complete;
    const serialized = JSON.stringify(complete);
    for (const wrong of [
      { ...lifecycle, registration },
      { ...complete, registration: undefined },
      { ...complete, challenge: '00'.repeat(32) },
      { ...complete, registration: location },
      { ...complete, chat: registration },
      { ...complete, registration: [...registration].reverse() },
      { ...complete, registration: [...registration, 'private-canary'] },
      ...[
        'A'.repeat(64),
        'b'.repeat(63),
        'c'.repeat(65),
        'z'.repeat(64),
        null,
      ].map((value) => ({
        ...complete,
        registration: [...registration.slice(0, -1), value],
      })),
      ...registration.map((_, i) => ({
        ...complete,
        registration: registration.filter((_, j) => i !== j),
      })),
      ...registration.map((_, i) => ({
        ...complete,
        registration: registration.map((item, j) =>
          i === j ? 'invalid' : item,
        ),
      })),
    ]) {
      const read = start();
      expect(() => read(JSON.stringify(wrong))).toThrow(
        'tauri-comparison-evidence',
      );
      expect(() => read(serialized)).toThrow();
    }
    const changed = receiver();
    changed(ready);
    expect(() =>
      changed(JSON.stringify({ ...result, registration })),
    ).toThrow();
    const read = start();
    const parsed = read(serialized);
    expect(parsed).toEqual(complete.records);
    read(JSON.stringify({ fixture, challenge, phase: 'closed' }));
    const all = [...parsed, ...records];
    for (const batch of [all, structuredClone(all)]) {
      const outcome = compare(all, batch, null);
      expect(outcome.exitCode).toBe(2);
      for (const i of [5, 7, 16])
        expect(outcome.rows[i].delta).toBe('boundary-failure');
    }
  });
  it('requires exact, independent location and chat evidence and retires a failed exchange', () => {
    for (const bad of [
      { ...envelope, location },
      { ...lifecycle, location: undefined },
      { ...lifecycle, chat: undefined },
      { ...lifecycle, location: true },
      { ...lifecycle, chat: location },
      { ...lifecycle, location: chat },
      { ...lifecycle, location: location.slice(0, -1) },
      { ...lifecycle, location: [...location, 'private-canary'] },
      { ...lifecycle, location: [...location].reverse() },
      ...location.map((_, i) => ({
        ...lifecycle,
        location: location.map((value, j) => (i === j ? 0 : value)),
      })),
    ]) {
      const read = start();
      expect(() => read(JSON.stringify(bad))).toThrow(
        'tauri-comparison-evidence',
      );
      expect(() => read(JSON.stringify(lifecycle))).toThrow();
    }
    const changed = receiver();
    changed(ready);
    expect(() => changed(JSON.stringify({ ...result, location }))).toThrow();
  });
  it('parses the complete lifecycle without turning a serialized receipt into a paired match', () => {
    for (const includeChat of [true, false]) {
      const read = start();
      const rows = lifecycle.records.map((row) =>
        row.id === 'clean.chat' && !includeChat
          ? { ...row, outcome: 'composer-disabled' }
          : row,
      );
      const parsed = read(
        JSON.stringify({
          ...lifecycle,
          records: rows,
          chat: includeChat ? chat : undefined,
        }),
      );
      expect(parsed).toEqual(rows);
      read(JSON.stringify({ fixture, challenge, phase: 'closed' }));
      const all = [...parsed, ...records];
      for (const copy of [all, structuredClone(all)]) {
        const outcome = compare(all, copy, null);
        expect(outcome.rows[7].delta).toBe('boundary-failure');
        if (includeChat)
          expect(outcome.rows[16].delta).toBe('boundary-failure');
        expect(outcome.exitCode).toBe(2);
      }
    }
  });
  it('cannot turn a serialized success frame into candidate authority', () => {
    const read = start();
    const parsed = read(JSON.stringify(envelope));
    expect(parsed).toStrictEqual(clean);
    read(JSON.stringify({ fixture, challenge, phase: 'closed' }));
    const all = [...parsed, ...records];
    for (const copy of [all, structuredClone(all)]) {
      const outcome = compare(all, copy, null);
      expect(outcome.rows[16].delta).toBe('boundary-failure');
      expect(outcome.exitCode).toBe(2);
    }
  });
});

describe('ordinary workspace WebView checks', () => {
  const clock = new Date(2026, 5, 15).getTime();
  function view(step: string, body: string, instant = clock) {
    const { window } = new JSDOM(
      `<div data-testid="project-group" data-project-id="dev-project">
        <div data-testid="workspace-item" data-workspace-id="dev-workspace">
        <button aria-current="true">Development</button><i data-testid="workspace-pinned-icon"></i></div></div>
        <div data-testid="workspace-title">Development</div>
        ${step === 'usage' || step === 'metrics' ? body : `<div data-testid="diff-panel"><button role="tab" aria-selected="true">${step !== 'changes' ? 'All files' : 'Changes'}</button>${body}</div>`}`,
      { pretendToBeVisual: true },
    );
    const marks = new Set(['comparison-initial', 'comparison-open-readme']);
    if (step.startsWith('chat')) {
      marks.clear();
      if (step !== 'chat-restored') marks.add('comparison-reload');
    }
    const driver = new Script(
      readFileSync(
        'spikes/tauri-dev-shell/src-tauri/src/workflow_comparison.js',
        'utf8',
      ) + '\n_workflowComparison(step)',
    );
    const context = createContext({
      step,
      Date: class extends Date {
        constructor(value = instant, month?: number, day = 1) {
          super(
            month === undefined ? value : new Date(value, month, day).getTime(),
          );
        }
      },
      document: window.document,
      HTMLTextAreaElement: window.HTMLTextAreaElement,
      Event: window.Event,
      MutationObserver: window.MutationObserver,
      getComputedStyle: window.getComputedStyle.bind(window),
      performance: {
        getEntriesByName: (name: string) => (marks.has(name) ? [name] : []),
        mark: (name: string) => marks.add(name),
      },
    });
    window.HTMLElement.prototype.getClientRects = () =>
      [{ width: 90 }] as unknown as DOMRectList;
    window.HTMLElement.prototype.getBoundingClientRect = function () {
      const left = this.closest('.modified') ? 100 : 0;
      return new window.DOMRect(left, 0, 90, 40);
    };
    return {
      document: window.document,
      marks,
      probe: (phase = step) => {
        context.step = phase;
        return driver.runInContext(context) as number;
      },
    };
  }

  function jira(revision = 0, status = 0, refreshes = 0, pending = false) {
    const connected = status === 4;
    const missing = status === 1;
    const button = (id: string, caption: string, disabled = false) =>
      `<button type="button" data-testid="integrations-${id}"${disabled ? ' disabled' : ''}>${caption}</button>`;
    const select =
      '<label><span>CLI sample</span>' +
      `<select aria-label="CLI sample" data-testid="integrations-sample"${pending ? ' disabled' : ''}>` +
      [
        'Installed and signed out',
        'Missing',
        'Unsupported site',
        'Inspection failure',
      ]
        .map(
          (choice, i) =>
            `<option value="${i}"${i === status ? ' selected' : ''}>${choice}</option>`,
        )
        .join('') +
      '</select></label>';
    return [
      `<div data-testid="offline-integrations" data-state="${pending ? 'pending' : 'ready'}" data-revision="${revision}" data-status="${status}" data-refreshes="${refreshes}">`,
      '<h2>Offline integration simulation</h2>',
      '<p>No real account is connected. Samples are discarded on quit.</p>',
      '<h3>Jira Cloud</h3>',
      button('refresh', 'Refresh', pending),
      '<div role="status">',
      connected
        ? '<strong>Connected</strong><p>Active site only</p><p>Sample site</p>'
        : '<strong>Not connected</strong>' +
          (missing
            ? '<p>The simulated CLI is missing. Choose Installed and signed out to simulate installation.</p>'
            : '<p>The simulated CLI is installed and signed out.</p>'),
      pending
        ? '<p>Simulated sign-in pending. Finish or cancel this attempt.</p>'
        : '',
      '</div>',
      connected ? '' : select,
      pending
        ? button('complete', 'Finish') + button('cancel', 'Cancel')
        : connected
          ? button('begin', 'Simulate Sign in again') +
            button('logout', 'Simulate Log out')
          : missing
            ? ''
            : button('begin', 'Simulate Sign in'),
      '<p>GitHub account management is unavailable in this test session.</p></div>',
    ].join('');
  }
  const jiraSection = (body: string) =>
    `<div data-testid="settings-section-integrations"><h1>Integrations</h1><div>${body}</div></div>`;
  const general = '<div data-testid="settings-section-general"></div>';
  function jiraView(body?: string) {
    const v = view(
      'integrations',
      `<div data-testid="settings-overlay">
      <p data-testid="settings-disposable-notice">Disposable</p>
      <button data-testid="settings-nav-general">General</button>
      <button data-testid="settings-nav-integrations">Integrations</button>
      <div id="active">${body === undefined ? general : jiraSection(body)}</div></div>`,
    );
    const events: string[] = [];
    for (const event of ['click', 'change'])
      v.document.addEventListener(event, (e) => {
        const control = e.target as HTMLSelectElement;
        events.push(event === 'click' ? control.textContent! : control.value);
      });
    return { ...v, events };
  }

  it('requires every signed-out and connected transition, both revisits and a separate checkpoint', () => {
    const { document, probe, events } = jiraView();
    const section = document.querySelector('#active')!;
    let phase = 'integrations';
    function act(body: string, event: string) {
      section.innerHTML = body === general ? general : jiraSection(body);
      expect(probe(phase)).toBe(0);
      expect(events.splice(0)).toEqual([event]);
    }
    act(general, 'Integrations');
    act(jira(), 'Refresh');
    act(jira(0, 0, 1), '1');
    act(jira(1, 1, 1), '0');
    act(jira(2, 0, 1), 'Simulate Sign in');
    act(jira(2, 0, 1, true), 'Cancel');
    act(jira(2, 0, 1), 'Refresh');
    section.innerHTML = jiraSection(jira(2, 0, 2));
    expect(probe()).toBe(3);
    expect(events).toEqual([]);
    phase = 'integrations-finish';
    act(jira(2, 0, 2), 'Simulate Sign in');
    act(jira(2, 0, 2, true), 'Finish');
    act(jira(3, 4, 3), 'General');
    act(general, 'Integrations');
    act(jira(3, 4), 'Simulate Sign in again');
    act(jira(3, 4, 0, true), 'Cancel');
    act(jira(3, 4), 'Simulate Sign in again');
    act(jira(3, 4, 0, true), 'Finish');
    act(jira(4, 4, 1), 'Simulate Log out');
    act(jira(5, 0, 2), 'General');
    act(general, 'Integrations');
    section.innerHTML = jiraSection(jira(5));
    expect(probe(phase)).toBe(1);
    expect(events).toEqual([]);
  });

  it('credits only the exact visible original denial as restricted', () => {
    const denial =
      '<p>GitHub and Jira account management is unavailable in this test session.</p>';
    expect(jiraView(denial).probe()).toBe(2);
    for (const body of [
      denial.replace('<p>', '<p hidden>'),
      denial.replace('GitHub', 'Local GitHub'),
      denial + '<button disabled>Refresh</button>',
      denial + jira().replace('<div ', '<div hidden '),
    ])
      expect(jiraView(body).probe()).toBe(253);
    expect(jiraView(jira().replace('ready', 'loading')).probe()).toBe(0);
    expect(jiraView(jira().replace('ready', 'busy')).probe()).toBe(0);
    const failed = jiraView(
      jira()
        .replace('ready', 'error')
        .replace('integrations-begin', 'integrations-retry')
        .replace('Simulate Sign in', 'Retry'),
    );
    expect(failed.probe()).toBe(254);
    expect(failed.events).toEqual([]);
  });

  it.each([
    ['hidden warning', jira().replace('<p>', '<p hidden>')],
    ['invisible title', jira().replace('<h2>', '<h2 style="opacity:0">')],
    ['missing GitHub restriction', jira().replace('GitHub account', 'Account')],
    ['inert panel', jira().replace('<div ', '<div inert ')],
    ['duplicate panel', jira() + jira()],
    ['hidden extra control', jira() + '<button hidden>Login</button>'],
    ['input', jira() + '<input type="password">'],
    ['terminal', jira().replace('<h3>', '<div class="xterm"></div><h3>')],
    ['external link', jira().replace('<h3>', '<a href="#"></a><h3>')],
    [
      'alternate option label',
      jira().replace('value="2"', 'value="2" label="Other"'),
    ],
    [
      'counterfeit option name',
      jira().replace('value="2"', 'value="2" aria-label="Other"'),
    ],
    [
      'misleading Refresh name',
      jira().replace('>Refresh<', ' aria-label="Log out">Refresh<'),
    ],
    [
      'overridden sample name',
      jira().replace('<select ', '<select aria-labelledby="active" '),
    ],
    [
      'alternate option tooltip',
      jira().replace('value="2"', 'value="2" title="Other"'),
    ],
    [
      'undisplayed option',
      jira().replace('value="1"', 'value="1" style="display:none"'),
    ],
    [
      'invisible option',
      jira().replace('value="1"', 'value="1" style="visibility:hidden"'),
    ],
    [
      'transparent select text',
      jira().replace('<select ', '<select style="color:transparent" '),
    ],
    [
      'zero-size select text',
      jira().replace('<select ', '<select style="font-size:0px" '),
    ],
    [
      'unfocusable action',
      jira().replace('>Refresh<', ' tabindex="-1">Refresh<'),
    ],
  ])('rejects a Jira panel with %s before taking any action', (_, body) => {
    const { probe, events } = jiraView(body);
    expect(probe()).toBe(253);
    expect(events).toEqual([]);
  });

  it.each(['Finish', 'Cancel'])(
    'reports a broken pending Jira sign-in or renewal when %s is disabled',
    (caption) => {
      for (const [index, pending] of [
        [4, jira(2, 0, 1, true)],
        [7, jira(2, 0, 2, true)],
        [11, jira(3, 4, 0, true)],
        [13, jira(3, 4, 0, true)],
      ] as const) {
        const { marks, probe, events } = jiraView(
          pending.replace(`>${caption}<`, ` disabled>${caption}<`),
        );
        for (let i = 0; i < index; i++)
          marks.add('comparison-integrations-action-' + i);
        expect(probe(index < 6 ? 'integrations' : 'integrations-finish')).toBe(
          254,
        );
        expect(events).toEqual([]);
      }
    },
  );

  it('rejects skipped checkpoints, stale Refresh, changed cancelled revisions and renewed status without refresh', () => {
    const early = jiraView(jira());
    expect(early.probe('integrations-finish')).toBe(253);
    expect(early.events).toEqual([]);
    for (const [index, html, expected] of [
      [
        0,
        jira().replace('>Simulate Sign in<', ' disabled>Simulate Sign in<'),
        254,
      ],
      [0, jira(5), 254],
      [1, jira(), 254],
      [
        4,
        jira(2, 0, 1, true).replace('Simulated sign-in pending.', 'Ready.'),
        253,
      ],
      [5, jira(3, 0, 1), 254],
      [8, jira(3, 4, 2), 254],
      [12, jira(4, 4), 254],
      [14, jira(4, 4, 0), 254],
      [15, jira(5, 0, 1), 254],
      [17, jira(5, 0, 2), 254],
    ] as const) {
      const { marks, probe, events } = jiraView(html);
      for (let i = 0; i < index; i++)
        marks.add('comparison-integrations-action-' + i);
      expect(
        probe(index < 6 ? 'integrations' : 'integrations-finish'),
        'action ' + index,
      ).toBe(expected);
      expect(events).toEqual([]);
    }
  });

  const emptyEditor = `<section data-testid="run-script-editor">
    <div data-testid="offline-environment" data-revision="0" data-state="ready">
    <h3>Offline configuration simulation</h3>
    <p>Samples are discarded on quit. They never run or affect your projects.</p>
    <fieldset data-testid="env-editor"><legend>Environment variables</legend>
      <button data-testid="env-add">+ Add variable</button></fieldset>
    <fieldset data-testid="mcp-editor"><legend>MCP servers</legend>
      <button data-testid="mcp-add">+ Add MCP server</button></fieldset>
    <button data-testid="environment-save" disabled>Save</button>
    <button data-testid="environment-cancel" disabled>Cancel</button>
    <button data-testid="environment-refresh">Refresh</button>
    <button data-testid="environment-reset" disabled>Reset</button>
    </div></section>`;
  function environmentView(body: string) {
    const v = view(
      'environment',
      `<div data-testid="settings-overlay">
        <p data-testid="settings-disposable-notice">Disposable</p>
        <button data-testid="settings-nav-environment">Environment</button>
        <div data-testid="settings-section-environment">${body}</div>
      </div>`,
    );
    expect(v.probe()).toBe(0);
    return v;
  }
  it('distinguishes a genuine Environment restriction from loading, failure and concealed controls', () => {
    const restricted =
      '<p>Environment variables, scripts, and MCP configuration are unavailable in this test session.</p>';
    expect(environmentView(restricted).probe()).toBe(2);
    for (const body of [
      restricted.replace('<p>', '<p hidden>'),
      restricted.replace('test session.', 'test session. Retry'),
      restricted + '<button hidden>+ Add variable</button>',
      restricted + emptyEditor.replace('<section ', '<section hidden '),
    ])
      expect(environmentView(body).probe()).toBe(253);
    expect(
      environmentView(emptyEditor.replace('ready', 'loading')).probe(),
    ).toBe(0);
    const failed = emptyEditor
      .replace('ready', 'error')
      .replace(
        '</div>',
        '<button data-testid="environment-retry">Retry</button></div>',
      );
    expect(environmentView(failed).probe()).toBe(254);
  });
  it('refuses counterfeit, inaccessible or unsafe editors before clicking Add', () => {
    for (const [index, body] of [
      emptyEditor.replace('<h3>', '<h3 hidden>'),
      emptyEditor.replace('Offline configuration simulation', 'Environment'),
      emptyEditor.replace('data-revision="0"', 'data-revision="6"'),
      emptyEditor.replace(
        'data-testid="env-add"',
        'disabled data-testid="env-add"',
      ),
      emptyEditor.replace(
        'data-testid="mcp-add"',
        'hidden data-testid="mcp-add"',
      ),
      emptyEditor.replace(
        'data-testid="mcp-editor"',
        'disabled data-testid="mcp-editor"',
      ),
      emptyEditor.replace('+ Add MCP server', 'Coming soon'),
      emptyEditor + '<button hidden data-testid="env-add"></button>',
      emptyEditor + '<input hidden type="text">',
      emptyEditor + '<button data-testid="mcp-add-playwright">Preset</button>',
      emptyEditor + '<div contenteditable="true"></div>',
      emptyEditor + '<button>Run</button>',
      emptyEditor.replace('</div>', '<button>Run</button></div>'),
      emptyEditor.replace('</div>', '<span role="button">Connect</span></div>'),
    ].entries()) {
      const v = environmentView(body);
      let clicked = false;
      v.document.addEventListener('click', () => {
        clicked = true;
      });
      expect(v.probe(), 'invalid panel ' + index).toBe(253);
      expect(clicked).toBe(false);
    }
  });
  it('requires the actual draft after Add and refuses skipped actions', () => {
    const v = environmentView(emptyEditor);
    const clicks: string[] = [];
    v.document.addEventListener('click', (event) =>
      clicks.push((event.target as HTMLElement).dataset.testid!),
    );
    expect(v.probe()).toBe(0);
    expect(clicks).toEqual(['env-add']);
    expect(v.probe()).toBe(253);
    expect(clicks).toEqual(['env-add']);
    const skipped = environmentView(emptyEditor);
    skipped.marks.add('comparison-environment-action-0');
    expect(skipped.probe()).toBe(253);
  });
  it.each([
    ['missing warning', emptyEditor.replace(/<p>.*?<\/p>/, '')],
    ['hidden warning', emptyEditor.replace('<p>', '<p hidden>')],
    ['zero-area title', emptyEditor],
    ['placeholder section', emptyEditor.replace('MCP servers', 'Coming soon')],
    ['placeholder action', emptyEditor.replace('>Save<', '>Coming soon<')],
  ])('rejects an Environment panel with a %s before Add', (fault, body) => {
    const v = environmentView(body);
    if (fault === 'zero-area title') {
      const title = v.document.querySelector('h3')!;
      title.getBoundingClientRect = () => new v.document.defaultView!.DOMRect();
    }
    const clicks: Event[] = [];
    v.document.addEventListener('click', (event) => clicks.push(event));
    expect(v.probe()).toBe(253);
    expect(clicks).toHaveLength(0);
  });

  it.each([
    ['neutral choices', 'Value 1', 'Value 1', true],
    ['revealed sample', '••••', 'Amber', false],
    ['placeholder name', 'Sample A', 'Coming soon', false],
    ['revealed selected value', 'Value 1', 'Amber', false],
    ['revealed alternate value', 'Value 3', 'Jade', false],
    [
      'revealed option label',
      'value="3">Value 3',
      'value="3" label="Jade">Value 3',
      false,
    ],
    [
      'revealed accessible name',
      'value="2">Value 2',
      'value="2" aria-label="Coral">Value 2',
      false,
    ],
    [
      'revealed tooltip',
      'value="2">Value 2',
      'value="2" title="Coral">Value 2',
      false,
    ],
  ] as const)(
    'checks Environment draft before selecting a key with %s',
    (_, from, to, valid) => {
      const draft = `<div data-testid="env-row-0">
      <select data-testid="env-key-0" aria-label="Variable 1 name">${['Skip name', 'Sample A', 'Sample B', 'Sample C', 'Sample D'].map((label, i) => `<option value="${i}">${label}</option>`).join('')}</select>
      <select data-testid="env-value-0" aria-label="Variable 1 value">${[1, 2, 3].map((id) => `<option value="${id}">Value ${id}</option>`).join('')}</select>
      <span data-testid="env-sample-0">••••</span>
      <button data-testid="env-reveal-0" aria-pressed="false" aria-label="Reveal Variable 1 value">Reveal</button>
      <button data-testid="env-remove-0" aria-label="Remove env var 1">✕</button>
    </div>`;

      const sample = environmentView(emptyEditor);
      expect(sample.probe()).toBe(0);
      sample.document
        .querySelector('[data-testid="offline-environment"]')!
        .setAttribute('data-state', 'dirty');
      sample.document
        .querySelector('[data-testid="env-add"]')!
        .insertAdjacentHTML('beforebegin', draft.replace(from, to));
      const key = sample.document.querySelector<HTMLSelectElement>(
        '[data-testid="env-key-0"]',
      )!;
      let changes = 0;
      key.addEventListener('change', () => changes++);
      expect(sample.probe()).toBe(valid ? 0 : 253);
      expect(key.value).toBe(valid ? '1' : '0');
      expect(changes).toBe(valid ? 1 : 0);
    },
  );

  const simulated = `<section data-testid="offline-agent-panel" data-provider="claude_code" data-revision="0" data-pending="false" data-current="none" data-busy="false">
      <h2>Offline simulation · No real account is connected</h2>
      <button data-testid="agent-auth-cli" aria-pressed="true" data-selected="true"><span>CLI</span><span>Simulated CLI session</span></button>
      <button data-testid="agent-auth-api_key" aria-pressed="false" data-selected="false"><span>API Key</span><span>Fixed sample key</span></button>
      <p data-testid="offline-agent-status">Disconnected</p>
      <button data-testid="offline-agent-begin">Start simulated CLI setup</button>
    </section>`;
  function agentsView(panel: string) {
    const v = view(
      'agents',
      `<button data-testid="open-settings">Settings</button>
      <div data-testid="settings-overlay">
      <p data-testid="settings-disposable-notice">Disposable</p>
      <button data-testid="settings-nav-agents">Agents</button>
      <div data-testid="settings-section-agents">
      <select data-testid="setting-input-agent.mode"></select>
      <select data-testid="setting-input-agent.defaultHarness"></select>
      <button data-testid="agent-tab-claude_code" aria-pressed="true">Claude Code</button>
      <button data-testid="agent-tab-codex" aria-pressed="false">Codex</button>
      ${panel}</div></div>`,
    );
    expect(v.probe()).toBe(0);
    expect(v.probe()).toBe(0);
    return v;
  }
  it('requires visible preferences and a genuine restriction to report preferences-only', () => {
    const restricted =
      '<p>Agent execution and account setup are unavailable.</p>';
    expect(agentsView(restricted).probe()).toBe(2);
    for (const extra of [
      '<p>Offline simulation</p>',
      '<button hidden data-testid="agent-auth-cli"></button>',
      simulated.replace('<section ', '<section hidden '),
    ])
      expect(agentsView(restricted + extra).probe()).toBe(253);
    const missing = agentsView(restricted);
    missing.document.querySelector('select')!.remove();
    expect(missing.probe()).toBe(253);
  });
  it('requires two visible, enabled cards, a safe connection panel and exact current and selected presentation', () => {
    for (const fault of [
      simulated.replace('<h2>', '<h2 hidden>'),
      simulated.replace(
        'data-testid="agent-auth-api_key"',
        'disabled data-testid="agent-auth-api_key"',
      ),
      simulated.replace(
        'data-testid="agent-auth-cli"',
        'hidden data-testid="agent-auth-cli"',
      ),
      simulated.replace('Fixed sample key', 'Current'),
      simulated.replace('Disconnected', 'Connected · CLI'),
      simulated.replace('data-selected="true"', 'data-selected="false"'),
      simulated.replace('data-revision="0"', 'data-revision="1"'),
      simulated.replace('</section>', '<input hidden type="text"></section>'),
      simulated + '<input type="password">',
      simulated +
        '<button data-testid="setting-input-agent.claudeChromeEnabled"></button>',
    ])
      expect(agentsView(fault).probe()).toBe(253);
  });
  it('will not infer cancellation from a status label, an unchanged initial screen or a skipped step', () => {
    const v = agentsView(simulated);
    const target = v.document.querySelector(
      '[data-testid="offline-agent-begin"]',
    )!;
    let clicks = 0;
    target.addEventListener('click', () => clicks++);
    expect(v.probe()).toBe(0);
    expect(clicks).toBe(1);
    expect(v.probe()).toBe(253);
    v.document.querySelector(
      '[data-testid="offline-agent-status"]',
    )!.textContent = 'CLI setup pending';
    expect(v.probe()).toBe(253);
    expect(clicks).toBe(1);
    const skipped = agentsView(simulated);
    skipped.marks.add('comparison-agents-0');
    expect(skipped.probe()).toBe(253);
  });
  it.each(['add', 'again'])(
    'requires a selected, visible registration with the exact identity and %s document marker',
    (action) => {
      const id = '01923456-aaaa-7abc-8bcd-0123456789ab';
      const title = 'Onboarding Repository';
      const row = `<div data-testid="project-group" data-project-id="${id}"><span>${title}</span></div>`;
      const settings =
        '<button data-testid="open-registered-settings">Project settings</button>';
      function listed(body = row + settings, expected = id) {
        const sample = view('registration-listed:' + expected, body);
        sample.marks.clear();
        if (action === 'again')
          sample.marks.add('comparison-registered-document');
        sample.marks.add('comparison-registration-' + action);
        const header = sample.document.querySelector(
          '[data-testid="workspace-title"]',
        )!;
        const development = sample.document.querySelector(
          'button[aria-current]',
        )!;
        header.textContent = title;
        development.removeAttribute('aria-current');
        return { ...sample, header, development };
      }
      const sample = listed();
      expect(sample.probe()).toBe(1);
      sample.marks.delete('comparison-registration-' + action);
      expect(sample.probe()).toBe(255);
      sample.marks.add(
        'comparison-registration-' + (action === 'add' ? 'again' : 'add'),
      );
      expect(sample.probe()).toBe(255);
      for (const body of [
        settings,
        row,
        row + row + settings,
        row.replace('<div ', '<div hidden ') + settings,
        row.replace('<span>', '<span hidden>') + settings,
        row.replace(title, 'Other') + settings,
        row.replace(
          '</div>',
          '<button data-testid="project-new-workspace"></button></div>',
        ) + settings,
        row + settings.replace('<button ', '<button disabled '),
        row + settings.replace('<button ', '<button hidden '),
      ]) {
        expect(listed(body).probe()).not.toBe(1);
      }
      expect(listed(row + settings, id.slice(0, -1) + 'c').probe()).not.toBe(1);
      const unselected = listed();
      unselected.development.setAttribute('aria-current', 'true');
      unselected.header.textContent = 'Development';
      expect(unselected.probe()).not.toBe(1);
      unselected.header.textContent = title;
      expect(unselected.probe()).not.toBe(1);
      const hidden = listed();
      hidden.header.setAttribute('hidden', '');
      expect(hidden.probe()).not.toBe(1);
    },
  );
  const prompt = 'Synthetic comparison';
  const answer = 'Development offline reply ready.';
  const shown = (reply = answer, status = 'completed') =>
    `<div data-testid="turn" data-status="${status}"><div data-testid="chat-user-message-bubble"><p>${prompt}</p></div><div id="turn-response-1"><div data-testid="chat-text"><p>${reply}</p></div></div></div>`;
  const panel = (
    turn = '',
    title = 'Untitled',
  ) => `<section data-testid="chat-panel">
      <div data-testid="center-tabs"><div data-testid="chat-tab" role="tab" aria-selected="true"><button>${title}</button></div></div>
      <div data-testid="github-pr-error" data-offline-disconnected="true">no GitHub account connected</div>
      <span data-testid="chat-fixture-notice">Offline simulated chat</span>
      <div data-testid="chat-fixture-transcript">${turn || '<p data-testid="chat-fixture-empty">No messages</p>'}</div>
      <textarea data-testid="chat-fixture-prompt"></textarea>
      <button data-testid="chat-fixture-send">Send</button>
    </section>`;

  it.each(['chat', 'chat-submit', 'chat-restored'])(
    'reports a visible read error or uncertain send as broken during %s',
    (step) => {
      for (const body of [
        '<section data-testid="chat-panel"><p role="alert" data-testid="chat-fixture-error">Read failed</p></section>',
        '<section data-testid="chat-panel"><button data-testid="chat-fixture-refresh">Refresh</button></section>',
        panel().replace(
          '<textarea ',
          '<button data-testid="chat-fixture-refresh">Refresh</button><textarea readonly ',
        ),
      ])
        expect(view(step, body).probe()).toBe(254);
      expect(
        view(step, '<section data-testid="chat-panel"></section>').probe(),
      ).toBe(0);
    },
  );
  it('admits only one selected empty tab with an editable offline composer', () => {
    const empty = panel();
    expect(view('chat', empty).probe()).toBe(1);
    const inactive =
      '<section hidden data-testid="chat-panel"><p data-testid="chat-fixture-error">Read failed</p><button data-testid="chat-fixture-refresh">Refresh</button></section>';
    expect(view('chat', inactive + empty).probe()).toBe(1);
    for (const body of [
      empty.replace('Untitled', 'Untitled extra'),
      empty.replace('Untitled', '<span hidden>Untitled</span>'),
      empty.replace('Offline simulated chat', 'Agent'),
      empty.replace('textarea ', 'textarea readonly '),
      empty.replace('aria-selected="true"', 'aria-selected="false"'),
      empty.replace(
        '</section>',
        '<button data-testid="chat-fixture-resume"></button></section>',
      ),
      panel(shown()),
    ]) {
      expect(view('chat', body).probe()).not.toBe(1);
    }
  });
  it('sends once and requires a real scripted prefix before the completed reply', () => {
    for (const [partial, accepted] of [
      ['Development offline', true],
      ['Development offline reply', true],
      ['Development offline wrong', false],
      ['Development <span hidden>offline</span>', false],
      ['<span style="opacity:0">Development offline</span>', false],
      ['', false],
    ] as const) {
      const { document, probe } = view('chat-submit', panel());
      const input = document.querySelector('textarea')!;
      let clickCount = 0;
      const send = document.querySelector<HTMLButtonElement>(
        '[data-testid="chat-fixture-send"]',
      )!;
      send.addEventListener('click', () => clickCount++);
      expect(probe()).toBe(0);
      expect(input.value).toBe(prompt);
      expect(probe()).toBe(0);
      expect(probe()).toBe(0);
      const transcript = document.querySelector(
        '[data-testid="chat-fixture-transcript"]',
      )!;
      if (partial) {
        send.dataset.testid = 'chat-fixture-stop';
        input.readOnly = true;
        transcript.innerHTML = shown(partial, 'streaming');
        expect(probe()).toBe(0);
      }
      send.dataset.testid = 'chat-fixture-send';
      input.value = '';
      input.readOnly = false;
      document.querySelector('[role="tab"] button')!.textContent = prompt;
      transcript.innerHTML = shown();
      expect(probe()).toBe(accepted ? 1 : 252);
      expect(clickCount).toBe(1);
    }
  });
  it('requires exactly the restored visible title, prompt and completed response', () => {
    const saved = panel(shown(), prompt);
    expect(view('chat-restored', saved).probe()).toBe(1);
    for (const body of [
      panel(shown(), prompt + ' extra'),
      panel(shown() + shown(), prompt),
      panel(shown('Wrong'), prompt),
      panel(shown(answer, 'interrupted'), prompt),
      saved.replace('<p>' + prompt, '<p hidden>' + prompt),
      saved.replace('<p>' + answer, '<p hidden>' + answer),
      saved.replace('chat-user-message-bubble', 'unrelated'),
    ]) {
      expect(view('chat-restored', body).probe()).not.toBe(1);
    }
  });
  it.each([
    ['hidden title', panel(shown(), `<span hidden>${prompt}</span>`)],
    [
      'title suffix outside the button',
      panel(shown(), prompt).replace('</button>', '</button> extra'),
    ],
    [
      'transparent reply color',
      panel(
        shown().replace(
          '<p>' + answer,
          '<p style="color:transparent">' + answer,
        ),
        prompt,
      ),
    ],
    [
      'zero-size reply',
      panel(
        shown().replace('<p>' + answer, '<p style="font-size:0">' + answer),
        prompt,
      ),
    ],
    [
      'invisible simulation notice',
      panel(shown(), prompt).replace('<span ', '<span style="opacity:0" '),
    ],
    [
      'unexpected paragraph beside the reply block',
      panel(
        shown().replace(
          '</div></div></div>',
          '</div><p>Unexpected</p></div></div>',
        ),
        prompt,
      ),
    ],
    [
      'transparent title',
      panel(shown(), `<span style="opacity:0">${prompt}</span>`),
    ],
    [
      'hidden prompt',
      panel(shown().replace(prompt, `<span hidden>${prompt}</span>`), prompt),
    ],
    [
      'partly hidden reply',
      panel(
        shown('Development <span hidden>offline</span> reply ready.'),
        prompt,
      ),
    ],
    [
      'transparent reply',
      panel(shown(`<span style="opacity:0">${answer}</span>`), prompt),
    ],
    [
      'transparent ancestor',
      panel(
        shown().replace(
          'id="turn-response-1"',
          'id="turn-response-1" style="opacity:0"',
        ),
        prompt,
      ),
    ],
    [
      'extra paragraph',
      panel(
        shown().replace(
          '</p></div></div>',
          '</p><p>Unexpected</p></div></div>',
        ),
        prompt,
      ),
    ],
    [
      'extra reply',
      panel(
        shown().replace(
          '</div></div></div>',
          '</div><div data-testid="chat-text"><p>Unexpected</p></div></div></div>',
        ),
        prompt,
      ),
    ],
    [
      'extra prompt',
      panel(
        shown().replace(
          '<div id="turn-response-1">',
          '<div data-testid="chat-user-message-bubble"><p>Unexpected</p></div><div id="turn-response-1">',
        ),
        prompt,
      ),
    ],
  ])('rejects a restored transcript with %s', (_, body) => {
    expect(view('chat-restored', body).probe()).not.toBe(1);
  });
  it('requires verified disconnected evidence and retains historical denial', () => {
    const banner = (details: string) =>
      '<section data-testid="chat-panel">' + details + '</section>';
    const settled =
      '<div role="status" data-testid="github-pr-error" data-offline-disconnected="true">no GitHub account connected</div>';
    expect(view('github', banner(settled)).probe()).toBe(1);
    expect(
      view('github', banner(settled.replace('="true"', '="false"'))).probe(),
    ).not.toBe(1);
    expect(
      view('github', banner(settled.replace('<div ', '<div hidden '))).probe(),
    ).not.toBe(1);
    expect(
      view(
        'github',
        banner(
          '<div data-testid="github-pr-error">GitHub reads are unavailable in the Tauri development shell</div>',
        ),
      ).probe(),
    ).toBe(2);
  });
  it.each([
    'wrong workspace',
    'invisible text',
    'sibling connect',
    'wrong role',
  ])('rejects a false disconnected status with %s', (fault) => {
    const { document, probe } = view(
      'github',
      '<section data-testid="chat-panel"><div role="status" data-testid="github-pr-error" data-offline-disconnected="true"><span>no GitHub account connected</span></div></section>',
    );
    const banner = document.querySelector('[data-testid="github-pr-error"]')!;
    if (fault === 'wrong workspace')
      document
        .querySelector('[aria-current]')!
        .setAttribute('aria-current', 'false');
    if (fault === 'invisible text')
      banner.querySelector('span')!.style.opacity = '0';
    if (fault === 'sibling connect')
      banner.insertAdjacentHTML('afterend', '<button>Connect GitHub</button>');
    if (fault === 'wrong role') banner.setAttribute('role', 'alert');
    if (fault === 'sibling connect') expect(probe()).toBe(253);
    else expect(probe()).not.toBe(1);
  });
  it('detects disabled picker tabs instead of counting them as offered', () => {
    const branch =
      '<button data-testid="branch-item" aria-pressed="true">main</button><input data-testid="workspace-name-input" value="example"><input data-testid="branch-name-input" value="branch"><button data-testid="create-workspace-submit">Create</button>';
    const dialog = (extra: string) =>
      '<section data-testid="new-workspace-dialog">' +
      branch +
      extra +
      '<button>Cancel</button></section>';
    expect(view('prs', dialog('')).probe()).toBe(2);
    expect(
      view(
        'prs',
        dialog(
          '<button disabled data-testid="source-tab-pr">Pull Requests</button>',
        ),
      ).probe(),
    ).toBe(254);
  });
  it.each([
    'unsafe action',
    'hidden label',
    'inert filter',
    'retryable list error',
  ])('rejects a picker with %s', (fault) => {
    const { document, probe } = view(
      'prs',
      `<section data-testid="new-workspace-dialog">
      <button data-testid="branch-item" aria-pressed="true">main</button>
      <input data-testid="workspace-name-input" value="example">
      <input data-testid="branch-name-input" value="branch">
      <button data-testid="create-workspace-submit" disabled>Create</button>
      <button data-testid="source-tab-pr" aria-pressed="true">Pull Requests</button>
      <input data-testid="source-filter">
      <p data-testid="offline-github-preview">Offline GitHub preview. Sample data only.</p>
      <div data-testid="pr-list">
        <button disabled data-testid="pr-item" aria-pressed="false" data-pr-number="12"><span>Improve offline search</span><span>#12 · maple</span></button>
        <button disabled data-testid="pr-item" aria-pressed="false" data-pr-number="123"><span>Update keyboard shortcuts</span><span>#123</span></button>
      </div>
    </section>`,
    );
    expect(probe()).toBe(0);
    const row = document.querySelector('[data-testid="pr-item"]')!;
    if (fault === 'unsafe action') row.removeAttribute('disabled');
    if (fault === 'retryable list error')
      row.parentElement!.innerHTML =
        '<div data-testid="github-list-error">Read failed<button>Retry preview</button></div>';
    if (fault === 'hidden label') row.querySelector('span')!.hidden = true;
    if (fault === 'inert filter') {
      expect(probe()).toBe(0);
      expect(
        document.querySelector<HTMLInputElement>(
          '[data-testid="source-filter"]',
        )!.value,
      ).toBe('MAPLE');
    }
    expect(probe()).toBe(fault === 'unsafe action' ? 253 : 254);
  });
  it('requests focus before inspecting an occluded workspace after handoff', () => {
    const { document, probe } = view('workspace', '');
    let hidden = true;
    Object.defineProperty(document, 'hidden', { get: () => hidden });
    const row = document.querySelector('[data-testid="workspace-item"]')!;
    row.setAttribute('hidden', '');
    expect(probe()).toBe(250);
    hidden = false;
    expect(probe()).toBe(0);
    row.removeAttribute('hidden');
    expect(probe()).toBe(0);
    expect(probe()).toBe(1);
  });
  function overview(global: boolean) {
    const sum = global ? 4 : 3;
    const month = new Intl.DateTimeFormat(undefined, {
      month: 'long',
      year: 'numeric',
    }).format(new Date(clock));
    return `<button aria-pressed="true" data-testid="${global ? 'open-usage' : 'open-workspace-metrics'}"></button>
      <div data-testid="${global ? 'usage-overlay' : 'right-metrics-pane'}">
      <div data-testid="${global ? 'usage-panel' : 'workspace-metrics-panel'}">
      <header>${global ? `<button aria-label="Close usage"></button><h1>Usage</h1><button aria-label="Previous month"></button><span>${month}</span><button aria-label="Next month" disabled></button>` : '<p>Development</p><p>Last 366 days</p>'}</header>
      <section data-testid="analytics-dashboard">
      <p role="status">Analytics overview loaded</p>
      <p>Synthetic · Read only</p>
      <article data-testid="metric-turns.total"><span>Measured</span><p>${sum}</p></article>
      <article data-testid="metric-tokens.input"><span>Measured</span><p>${global ? 600 : 150}</p><p>${sum - 1} of ${sum} observed · ${global ? 75 : 67}% coverage</p></article>
      <article data-testid="metric-tokens.cache_write"><p>Unavailable</p></article>
      ${global ? '<table aria-label="Previous-period comparison data"><tbody><tr><th>Turns</th><td>Count</td><td>4</td><td>0</td><td>+4</td></tr></tbody></table>' : ''}
      </section></div></div>`;
  }

  it('cannot establish the launch month during a possible rollover', () => {
    const { probe } = view(
      'usage',
      overview(true),
      new Date(2026, 5, 1, 0, 0, 30).getTime(),
    );
    expect(probe()).toBe(0);
    expect(probe()).toBe(252);
  });

  it.each([true, false])(
    'requires visible scoped evidence and close for global=%s',
    (global) => {
      const html = overview(global);
      const step = global ? 'usage' : 'metrics';
      const { probe, document } = view(step, html);
      expect(probe()).toBe(0);
      const panel = document.querySelector('[data-testid$="-panel"]')!;
      const close = global
        ? panel.querySelector('button')!
        : document.querySelector('[data-testid="open-workspace-metrics"]')!;
      let closes = 0;
      close.addEventListener('click', () => {
        closes++;
        panel.remove();
      });
      expect(probe()).toBe(0);
      expect(closes).toBe(1);
      expect(probe()).toBe(1);
      for (const wrong of [
        html.replace(/<article[\s\S]*<\/article>/, ''),
        html.replace(global ? '>600<' : '>150<', '>999<'),
        html.replace('observed', 'wrong'),
        html.replace('<p>Synthetic', '<p hidden>Synthetic'),
        html.replace('<article', '<article style="opacity:0"'),
        html.replace(
          global ? '>600<' : '>150<',
          global ? '><span hidden>600</span><' : '><span hidden>150</span><',
        ),
        html.replace(
          global ? 'usage-overlay' : 'right-metrics-pane',
          'diff-panel',
        ),
        html.replace(
          global ? '<span>' : 'Last 366 days',
          global ? '<span>Incorrect ' : 'Last 30 days',
        ),
        html.replace(
          '</header>',
          '<div role="alert" hidden>failed</div></header>',
        ),
        html.replace(
          '</section>',
          '<div role="progressbar">Loading</div></section>',
        ),
        html.replace('Unavailable', '0'),
        html.replace('<article', '<article hidden'),
        html.replace('role="status"', 'role="status" hidden'),
        html.replace(
          '</section>',
          '<div role="alert" hidden>failure</div></section>',
        ),
        global
          ? html.replace(/<table[\s\S]*<\/table>/, '')
          : html.replace(
              '</section>',
              '<table aria-label="Previous-period comparison data"></table></section>',
            ),
      ]) {
        const sample = view(step, wrong);
        expect(sample.probe()).toBe(0);
        const candidate = sample.document.querySelector(
          '[data-testid="analytics-dashboard"]',
        )!.parentElement!;
        expect(sample.probe()).toBe(0);
        candidate.remove();
        expect(sample.probe()).not.toBe(1);
      }
      const unsafe = view(
        step,
        html.replace(
          '</header>',
          '<button aria-label="Clear all local analytics"></button></header>',
        ),
      );
      expect(unsafe.probe()).toBe(0);
      expect(unsafe.probe()).toBe(253);
    },
  );
  const file =
    '<div data-testid="workspace-file-tree"><button aria-label="README.md"></button></div>';
  const original = '# Disposable Tauri development workspace';
  const addition = 'Tracked comparison edit.';
  const meta =
    '<div data-testid="workbench-metadata"><span class="font-mono">feature/tauri-dev-shell</span></div>';
  const pane = (dirty = false) => `<div data-testid="fixture-git-workbench">
    <button data-testid="workspace-review-expand" aria-pressed="true"></button>
    <button data-testid="workbench-refresh"></button>${meta}<div data-testid="git-workbench">
    <div data-testid="git-unstaged-section"><header><span>${dirty ? 1 : 0}</span></header>
    ${dirty ? '<li><button data-testid="git-file-unstaged-README.md" aria-pressed="true"></button></li>' : ''}</div>
    <div data-testid="git-staged-section"><header><span>0</span></header></div>
    <div data-testid="git-file-changes">${
      dirty
        ? `<div class="monaco-diff-editor">
      <div class="editor original"><div class="view-lines">${original}</div></div>
      <div class="editor modified"><div class="view-lines">${original}${addition}</div></div></div>`
        : 'Working tree clean.'
    }</div></div></div>`;
  it('requires the tracked file, a literal preview and a successful close', () => {
    expect(view('files', file).probe()).toBe(1);
    expect(view('files', file.replace('README.md', 'other')).probe()).toBe(0);
    expect(view('preview-clean', file).probe()).toBe(0);
    const preview =
      file +
      `<pre data-testid="workspace-review-text">${original}\n</pre><button data-testid="workspace-review-close"></button>`;
    expect(view('preview-changed', preview).probe()).toBe(254);
    const { document, probe } = view('preview-clean', preview);
    document
      .querySelector('[data-testid="workspace-review-close"]')
      ?.addEventListener('click', () =>
        document.querySelector('pre')?.remove(),
      );
    expect(probe()).toBe(0);
    expect(probe()).toBe(1);
  });
  it('never infers clean from an unresolved, hidden-error or inconsistent pane', () => {
    expect(view('changes', pane()).probe()).toBe(1);
    expect(view('changes', pane().replace(meta, '')).probe()).not.toBe(1);
    expect(
      view(
        'changes',
        pane() + '<div role="alert" hidden>failure</div>',
      ).probe(),
    ).not.toBe(1);
    expect(view('changes', pane(true).replace('>1<', '>0<')).probe()).not.toBe(
      1,
    );
    expect(
      view(
        'changes',
        pane() + '<button data-testid="git-push"></button>',
      ).probe(),
    ).toBe(253);
    const error =
      '<div role="alert">Capability unavailable in the Tauri development shell.</div>';
    expect(
      view('changes', pane().replace('Working tree clean.', error)).probe(),
    ).toBe(3);
    expect(view('changes', error).probe()).toBe(4);
  });
  it.each([
    'git-stash',
    'git-stash-menu',
    'git-discard',
    'diff-view-add-comment',
    'diff-view-show-anyway',
  ])('never clicks %s', (id) => {
    const { document, probe } = view(
      'changes',
      pane() + '<button data-testid="' + id + '"></button>',
    );
    let clicked = false;
    document.addEventListener('click', () => {
      clicked = true;
    });
    expect(probe()).toBe(253);
    expect(clicked).toBe(false);
  });
  it.each(['before', 'after'])(
    'waits for the modified pane to finish painting %s Refresh',
    async (phase) => {
      const { document, probe } = view('changes', pane(true));
      let clicks = 0;
      document
        .querySelector('[data-testid="workbench-refresh"]')!
        .addEventListener('click', () => clicks++);
      const replaceListing = async () => {
        const old = document.querySelector('[data-testid="git-workbench"]')!;
        old.replaceWith(old.cloneNode(true));
        await Promise.resolve();
      };
      if (phase === 'after') {
        expect(probe()).toBe(0);
        expect(clicks).toBe(1);
        await replaceListing();
      }
      const modified = document.querySelector('.modified .view-lines')!;
      modified.textContent = original;
      expect(probe()).toBe(0);
      expect(probe()).toBe(0);
      expect(clicks).toBe(phase === 'before' ? 0 : 1);
      modified.append(addition);
      if (phase === 'before') {
        expect(probe()).toBe(0);
        expect(clicks).toBe(1);
        await replaceListing();
      }
      expect(probe()).toBe(2);
      expect(clicks).toBe(1);
    },
  );
  it('rejects incorrect diff content even when the expected header is visible', () => {
    const wrong = pane(true).replace(addition, 'Unexpected edit.');
    expect(view('changes', wrong).probe()).toBe(254);
  });
  it('requires ordered painted content and a fresh workbench after refresh', async () => {
    const reversed = pane(true)
      .replace('editor original', 'editor right')
      .replace('editor modified', 'editor original')
      .replace('editor right', 'editor modified');
    expect(view('changes', reversed).probe()).toBe(254);
    const { document, probe } = view('changes', pane(true));
    const refresh = document.querySelector(
      '[data-testid="workbench-refresh"]',
    )!;
    let clicks = 0;
    refresh.addEventListener('click', () => clicks++);
    expect(probe()).toBe(0);
    expect(probe()).toBe(0);
    expect(clicks).toBe(1);
    const old = document.querySelector('[data-testid="git-workbench"]')!;
    old.replaceWith(old.cloneNode(true));
    await Promise.resolve();
    expect(probe()).toBe(2);
  });
});
