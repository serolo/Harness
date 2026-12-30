import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../error';
import activity from './devShellKnowledgeActivity.json';
import { DevShellKnowledge, parseKnowledgeActivity } from './devShellKnowledge';
import { openKnowledgeRejections } from './devShellKnowledgeRejections';

const project = { projectId: 'dev-project' };
const ids = activity.proposals.map((p) => p.id);
const roots: string[] = [];
const stores = new Set<ReturnType<typeof openKnowledgeRejections>>();

afterEach(() => {
  vi.restoreAllMocks();
  for (const store of stores) store.close();
  stores.clear();
  for (const root of roots.splice(0))
    fs.rmSync(root, { recursive: true, force: true });
});

function identity(path: string) {
  const { dev, ino } = fs.lstatSync(path, { bigint: true });
  return { dev: String(dev), ino: String(ino) };
}

function fixture(approval = false) {
  const base = fs.realpathSync(
    fs.mkdtempSync(join(tmpdir(), 'harness-rejection-')),
  );
  roots.push(base);
  const root = join(base, 'profile');
  fs.mkdirSync(root, { mode: 0o700 });
  const files = ids.map((id, i) => {
    const file = join(root, '.knowledge-rejection-' + i);
    const slot = Buffer.alloc(2048);
    slot.write((approval ? 'v2' : 'v1') + ':dev-project:' + id + '\n');
    fs.writeFileSync(file, slot, { mode: 0o600, flag: 'wx' });
    return file;
  });
  const pins = {
    root: identity(root),
    slots: [identity(files[0]), identity(files[1])] as [
      ReturnType<typeof identity>,
      ReturnType<typeof identity>,
    ],
  };
  const open = (grant = approval) => {
    const store = openKnowledgeRejections(root, pins, grant);
    stores.add(store);
    const emitChanged = vi.fn();
    const native = vi.fn(() => '[]');
    const service = new DevShellKnowledge(
      {
        async withKnowledgeSettings(read) {
          return read({
            enabled: true,
            search: { enabled: false, provider: 'none', max_results: 12 },
          });
        },
      },
      native,
      { rejections: store, emitChanged },
    );
    return {
      emitChanged,
      native,
      approve: () =>
        service.invoke(
          'knowledge:acceptProposal',
          { ...project, proposalId: ids[0] },
          'main',
        ),
      page: () =>
        service.invoke(
          'knowledge:getPage',
          { ...project, path: 'guides/queue.md' },
          'main',
        ),
      history: () => service.invoke('knowledge:history', project, 'main'),
      reject: (index = 0, reason?: string) =>
        service.invoke(
          'knowledge:rejectProposal',
          {
            ...project,
            proposalId: ids[index],
            ...(reason === undefined ? {} : { reason }),
          },
          'main',
        ),
      list: () => service.invoke('knowledge:listProposals', project, 'main'),
      close() {
        store.close();
        stores.delete(store);
      },
      store,
    };
  };
  return { base, root, files, open };
}

describe('disposable approval slots', () => {
  const acceptedCommit = 'c23a000000000000000000000000000000000001';
  const newBody = 'Queue jobs refresh expired entries on the next request.';

  it('denies v1/v2 confusion and rejects a stale base without publishing', async () => {
    expect(() => fixture().open(true)).toThrow(AppError);
    const { open, files } = fixture(true);
    expect(() => open(false)).toThrow(AppError);
    const session = open();
    const before = fs.readFileSync(files[0]);
    const { proposals } = parseKnowledgeActivity(activity);
    proposals[0].baseWikiCommit = activity.history[1].commit;
    expect(() => session.store.accept?.(proposals, ids[0])).toThrow(
      expect.objectContaining({ code: 'conflict' }),
    );
    expect(fs.readFileSync(files[0])).toEqual(before);
    await expect(session.list()).resolves.toStrictEqual({
      revision: { status: 'pending_review' },
      value: activity.proposals,
    });
    expect(session.emitChanged).not.toHaveBeenCalled();
  });

  it.each(['hardlink', 'symlink'])(
    'refuses approval when a %s replaces the independent retry slot',
    async (kind) => {
      const { open, files, base } = fixture(true);
      const session = open();
      const original = fs.readFileSync(files[0]);
      const canary = join(base, 'canary');
      fs.renameSync(files[1], canary);
      if (kind === 'hardlink') fs.linkSync(canary, files[1]);
      else fs.symlinkSync(canary, files[1]);
      await expect(session.approve()).rejects.toBeInstanceOf(AppError);
      expect(session.emitChanged).not.toHaveBeenCalled();
      expect(fs.readFileSync(files[0])).toEqual(original);
      session.close();
      expect(() => open()).toThrow(AppError);
    },
  );

  it.each([true, false])(
    'recovers the one synthetic commit with an independent rejection first = %s',
    async (first) => {
      const { open, files } = fixture(true);
      const session = open();
      const rejectMove = () => session.reject(1, ' Test ');
      if (first) await rejectMove();
      const result = await session.approve();
      if (!first) await rejectMove();
      expect(session.emitChanged).toHaveBeenCalledTimes(2);
      expect(session.native).not.toHaveBeenCalled();
      expect(fs.readFileSync(files[0]).toString()).not.toContain(newBody);
      expect(fs.readFileSync(files[0]).toString()).not.toContain('Test');
      session.close();
      const recovered = open();
      const { revision } = result as {
        revision: { status: string; reviewedAt: number };
      };
      expect(revision).toStrictEqual({
        status: 'accepted',
        reviewedAt: expect.any(Number),
      });
      expect(revision.reviewedAt).toBeGreaterThanOrEqual(
        activity.proposals[0].createdAt,
      );
      const accepted = {
        ...activity.proposals[0],
        ...revision,
        acceptedCommit,
      };
      expect(result).toStrictEqual({ revision, value: accepted });
      await expect(recovered.list()).resolves.toStrictEqual({
        revision,
        value: [
          accepted,
          {
            ...activity.proposals[1],
            status: 'rejected',
            reviewedAt: expect.any(Number),
            rejectionReason: 'Test',
          },
        ],
      });
      await expect(recovered.history()).resolves.toStrictEqual({
        revision,
        value: [
          {
            subject: 'Clarify cache lifetime',
            author: 'Sample Reviewer',
            timestamp: revision.reviewedAt,
            commit: acceptedCommit,
          },
          ...activity.history,
        ],
      });
      await expect(recovered.page()).resolves.toMatchObject({
        revision,
        value: { body: newBody, content: newBody },
      });
      await expect(recovered.reject()).rejects.toMatchObject({
        code: 'conflict',
      });
      await expect(recovered.approve()).rejects.toMatchObject({
        code: 'conflict',
      });
      expect(recovered.emitChanged).not.toHaveBeenCalled();
    },
  );

  it.each(['approve', 'reject', 'duplicate'])(
    'publishes once when the first decision is %s',
    async (kind) => {
      const session = fixture(true).open();
      const winner = kind === 'reject' ? session.reject() : session.approve();
      const loser = kind === 'approve' ? session.reject() : session.approve();
      const status = kind === 'reject' ? 'rejected' : 'accepted';
      await Promise.all([
        expect(winner).resolves.toMatchObject({ value: { status } }),
        expect(loser).rejects.toMatchObject({ code: 'conflict' }),
      ]);
      await expect(session.history()).resolves.toMatchObject({
        revision: { status },
        value:
          status === 'accepted'
            ? [{ commit: acceptedCommit }, ...activity.history]
            : activity.history,
      });
      expect(session.emitChanged).toHaveBeenCalledOnce();
    },
  );

  it.each(['stalled write', 'first sync', 'last sync', 'delivery'])(
    'recovers a complete approval view after failure at %s',
    async (fault) => {
      const { open } = fixture(true);
      const session = open();
      const realSync = fs.fsyncSync;
      let syncs = 0;
      vi.spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
        expect(session.emitChanged).not.toHaveBeenCalled();
        syncs++;
        if (
          (syncs === 1 && fault === 'first sync') ||
          (syncs === 2 && fault === 'last sync')
        )
          throw new Error('private');
        realSync(fd);
      });
      if (fault === 'stalled write')
        vi.spyOn(fs, 'writeSync').mockReturnValueOnce(0);
      if (fault === 'delivery')
        session.emitChanged.mockImplementationOnce(() => {
          throw new AppError('internal', 'delivery failed');
        });
      await expect(session.approve()).rejects.toBeInstanceOf(AppError);
      expect(session.emitChanged).toHaveBeenCalledTimes(
        fault === 'delivery' ? 1 : 0,
      );
      vi.restoreAllMocks();
      session.close();
      const restarted = open();
      const committed = fault === 'last sync' || fault === 'delivery';
      const status = committed ? 'accepted' : 'pending_review';
      await expect(restarted.page()).resolves.toMatchObject({
        revision: { status },
        value: { body: committed ? newBody : 'Queue jobs use a local cache.' },
      });
      await expect(restarted.history()).resolves.toMatchObject({
        value: committed
          ? [{ commit: acceptedCommit }, ...activity.history]
          : activity.history,
      });
      await expect(restarted.list()).resolves.toMatchObject({
        value: [{ status }, activity.proposals[1]],
      });
      expect(restarted.emitChanged).not.toHaveBeenCalled();
    },
  );

  it.each([
    'wrong slot',
    'extra field',
    'bad time',
    'padding',
    'checksum',
    'marker',
    'noncanonical',
  ])('refuses %s in a published v2 record even on restart', async (fault) => {
    const { open, files } = fixture(true);
    const session = open();
    await session.approve();
    const target = files[fault === 'wrong slot' ? 1 : 0];
    const data = fs.readFileSync(target);
    const record = {
      status: 'accepted',
      reviewedAt: fault === 'bad time' ? 1 : activity.proposals[0].createdAt,
      ...(fault === 'extra field' ? { rejectionReason: 'forged' } : {}),
    };
    data.fill(0, 64);
    data[63] = fault === 'marker' ? 254 : 255;
    data.write(
      (fault === 'noncanonical' ? ' ' : '') + JSON.stringify(record),
      64,
    );
    if (fault === 'padding') data[2000] = 1;
    if (fault !== 'checksum')
      createHash('sha256')
        .update(data.subarray(0, 63))
        .update(data.subarray(64, 2016))
        .digest()
        .copy(data, 2016);
    fs.writeFileSync(target, data);
    for (const read of [session.page, session.history, session.list])
      await expect(read()).rejects.toBeInstanceOf(AppError);
    session.close();
    expect(() => open()).toThrow(AppError);
    expect(fs.readFileSync(target)).toEqual(data);
  });
});

describe('disposable proposal decisions', () => {
  it('commits each ID once and recovers both independent rows in original order with no replay', async () => {
    const { open, files } = fixture();
    const session = open();
    await expect(session.list()).resolves.toStrictEqual(activity.proposals);
    const before = fs.readFileSync(files[0]);
    const second = await session.reject(1, '   ');
    expect(second).toStrictEqual({
      ...activity.proposals[1],
      status: 'rejected',
      reviewedAt: expect.any(Number),
    });
    expect(fs.readFileSync(files[0])).toEqual(before);
    const first = await session.reject(0, '  Sample reason  ');
    expect(first).toStrictEqual({
      ...activity.proposals[0],
      status: 'rejected',
      reviewedAt: expect.any(Number),
      rejectionReason: 'Sample reason',
    });
    expect(session.emitChanged).toHaveBeenCalledTimes(2);
    expect(session.native).not.toHaveBeenCalled();
    session.close();
    const restarted = open();
    await expect(restarted.list()).resolves.toStrictEqual([first, second]);
    for (const index of [0, 1])
      await expect(restarted.reject(index, 'modified')).rejects.toMatchObject({
        code: 'conflict',
      });
    await expect(restarted.list()).resolves.toStrictEqual([first, second]);
    expect(restarted.emitChanged).not.toHaveBeenCalled();
    expect(restarted.native).not.toHaveBeenCalled();
  });

  it('never publishes a stalled write or writes through a slot swapped during sync', async () => {
    const { open, files, base } = fixture();
    const session = open();
    const initial = fs.readFileSync(files[0]);
    const write = vi.spyOn(fs, 'writeSync').mockReturnValueOnce(0);
    await expect(session.reject()).rejects.toBeInstanceOf(AppError);
    write.mockRestore();
    expect(fs.readFileSync(files[0])).toEqual(initial);
    const moved = join(base, 'displaced');
    const originalSync = fs.fsyncSync;
    vi.spyOn(fs, 'fsyncSync').mockImplementationOnce((fd) => {
      originalSync(fd);
      fs.renameSync(files[0], moved);
      fs.writeFileSync(files[0], initial, { mode: 0o600 });
    });
    await expect(session.reject()).rejects.toBeInstanceOf(AppError);
    expect(fs.readFileSync(files[0])).toEqual(initial);
    expect(fs.readFileSync(moved)[63]).toBe(0);
    expect(session.emitChanged).not.toHaveBeenCalled();
  });

  it.each([1, 2])(
    'recovers without replay after interruption at sync %s',
    async (failure) => {
      const { open } = fixture();
      const session = open();
      const realSync = fs.fsyncSync;
      let syncs = 0;
      const sync = vi.spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
        expect(session.emitChanged).not.toHaveBeenCalled();
        if (++syncs === failure) throw new Error('private test diagnostic');
        realSync(fd);
      });
      await expect(session.reject()).rejects.toBeInstanceOf(AppError);
      sync.mockRestore();
      expect(syncs).toBe(failure);
      expect(session.emitChanged).not.toHaveBeenCalled();
      session.close();
      const recovered = open();
      if (failure === 1) {
        await expect(recovered.list()).resolves.toStrictEqual(
          activity.proposals,
        );
        await expect(recovered.reject()).resolves.toMatchObject({
          status: 'rejected',
        });
      } else {
        await expect(recovered.list()).resolves.toMatchObject([
          { status: 'rejected' },
          activity.proposals[1],
        ]);
        await expect(recovered.reject()).rejects.toMatchObject({
          code: 'conflict',
        });
        expect(recovered.emitChanged).not.toHaveBeenCalled();
      }
    },
  );

  it('recovers a committed decision if the event and response both fail', async () => {
    const { open } = fixture();
    const session = open();
    session.emitChanged.mockImplementationOnce(() => {
      throw new AppError('internal', 'delivery failed');
    });
    await expect(session.reject()).rejects.toBeInstanceOf(AppError);
    session.close();
    const recovered = open();
    await expect(recovered.list()).resolves.toMatchObject([
      { status: 'rejected' },
      activity.proposals[1],
    ]);
    await expect(recovered.reject()).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(recovered.emitChanged).not.toHaveBeenCalled();
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 7])(
    'fails closed on restart after bit %i flips in the published commit marker',
    async (bit) => {
      const { open, files } = fixture();
      const session = open();
      await session.reject();
      session.close();
      const corrupted = fs.readFileSync(files[0]);
      corrupted[63] ^= 1 << bit;
      fs.writeFileSync(files[0], corrupted);
      // A damaged commit must never be interpreted as permission to reject again.
      expect(() => open()).toThrow(AppError);
      expect(fs.readFileSync(files[0])).toEqual(corrupted);
    },
  );

  it.each(['checksum', 'marker', 'binding', 'oversize', 'truncated'] as const)(
    'fails closed on %s corruption of a committed slot',
    async (fault) => {
      const { open, files } = fixture();
      const session = open();
      await session.reject(0, 'Fixture');
      session.close();
      const data = fs.readFileSync(files[0]);
      switch (fault) {
        case 'checksum': {
          const index = data.indexOf('Fixture');
          expect(index).toBeGreaterThan(0);
          data[index] ^= 1;
          break;
        }
        case 'marker':
          data[63] = 2;
          break;
        case 'binding':
          data[0] ^= 1;
          break;
        case 'oversize':
          fs.appendFileSync(files[0], 'x');
          break;
        case 'truncated':
          fs.truncateSync(files[0], 63);
          break;
      }
      if (fault !== 'oversize' && fault !== 'truncated')
        fs.writeFileSync(files[0], data);
      const snapshot = fs.readFileSync(files[0]);
      expect(() =>
        open().store.list(parseKnowledgeActivity(activity).proposals),
      ).toThrow(AppError);
      expect(fs.readFileSync(files[0])).toEqual(snapshot);
    },
  );

  it.each([
    'missing',
    'symlink',
    'hardlink',
    'fresh inode',
    'moved root',
    'unsafe mode',
  ])(
    'refuses %s during use and on restart without writing a substitute',
    async (fault) => {
      const { open, files, root, base } = fixture();
      const session = open();
      const canary = join(base, 'other');
      const original = fs.readFileSync(files[0]);
      fs.writeFileSync(canary, original, { mode: 0o600 });
      if (fault === 'moved root') {
        fs.renameSync(root, join(base, 'moved'));
        fs.mkdirSync(root, { mode: 0o700 });
        for (const file of files)
          fs.writeFileSync(file, original, { mode: 0o600 });
      } else if (fault === 'unsafe mode') fs.chmodSync(files[0], 0o644);
      else {
        fs.unlinkSync(files[0]);
        if (fault === 'symlink') fs.symlinkSync(canary, files[0]);
        if (fault === 'hardlink') fs.linkSync(canary, files[0]);
        if (fault === 'fresh inode')
          fs.writeFileSync(files[0], original, { mode: 0o600 });
      }
      await expect(session.reject()).rejects.toBeInstanceOf(AppError);
      await expect(session.list()).rejects.toBeInstanceOf(AppError);
      expect(session.emitChanged).not.toHaveBeenCalled();
      session.close();
      expect(() => open()).toThrow(AppError);
      expect(fs.readFileSync(canary)).toEqual(original);
      if (fault === 'moved root')
        expect(
          fs.readFileSync(join(base, 'moved', '.knowledge-rejection-0')),
        ).toEqual(original);
    },
  );
});
