import assert from 'node:assert/strict';

// Run the actual manager with a new in-memory repository mock per case.
// It only sees a local project, no setup, no remote and no real paths.
export async function verifyManager(
  { WorkspaceManager, allocate },
  input,
  actual,
) {
  const {
    action,
    name,
    branch,
    location,
    deleteOnArchive,
    occupied,
    liveNames,
  } = input;
  const checkout = 'fixture';
  const project = {
    id: 'project',
    originUrl: '',
    defaultBranch: 'main',
    repoPath: checkout,
  };
  let target =
    action === 'create'
      ? null
      : {
          id: 'target',
          projectId: project.id,
          location,
          branch: branch ?? 'saved',
          name,
          status: action === 'restore' ? 'archived' : 'idle',
          worktreePath: checkout,
        };
  const events = [];
  const siblings = [
    ...liveNames.map((name) => ({
      name,
      status: 'idle',
      location: 'worktree',
    })),
    { name: name ?? 'current', status: 'archived', location: 'project' },
  ];
  if (occupied)
    siblings.push({ name: 'other', status: 'idle', location: 'project' });
  const manager = new WorkspaceManager({
    repos: {
      projects: { getById: async () => project },
      workspaces: {
        getById: async () => target,
        listByProject: async () => (target ? [...siblings, target] : siblings),
        create: async (row) => (target = { id: 'target', ...row }),
        update: async (id, patch) => Object.assign(target, patch),
        setStatus: async (id, status) => {
          target.status = status;
        },
      },
    },
    settings: {
      get: () => ({
        git: { deleteWorktreeOnArchive: deleteOnArchive },
        agent: { defaultHarness: 'codex' },
        scripts: {},
      }),
    },
    git: { currentBranch: async () => branch ?? 'HEAD' },
    naming: { allocate },
    ports: { allocate: async () => 3010 },
    emit: (event) => events.push(event),
    stopWorkspaceProcesses: async () => {},
  });
  let result;
  try {
    if (action === 'create') {
      await manager.create({
        projectId: project.id,
        location,
        name,
        sourceKind: 'branch',
      });
      assert.equal(target.baseBranch, 'main');
      assert.equal(target.worktreePath, checkout);
      assert.deepEqual(events, ['workspace:created']);
    } else if (action === 'archive') {
      const preview = await manager.archivePreview(target.id);
      await manager.archive(target.id);
      assert.equal(target.status, 'archived');
      assert.equal(
        target.worktreePath,
        preview.willDeleteWorktree ? null : checkout,
      );
      assert.deepEqual(events, ['workspace:archived']);
      assert.equal(actual.willDeleteWorktree, preview.willDeleteWorktree);
      if (location === 'worktree') return;
    } else {
      await manager.restore(target.id);
      assert.equal(target.status, 'idle');
      assert.deepEqual(events, ['workspace:status']);
      // The retained-path shortcut skips these two checks in Electron.
      if (occupied || branch === null) {
        assert.deepEqual(actual, { ok: false, code: 'conflict' });
        return;
      }
    }
    result = {
      ok: true,
      name: target.name,
      branch: target.branch,
      location: target.location,
      willDeleteWorktree: false,
    };
  } catch (error) {
    if (!['conflict', 'invalid_input'].includes(error.code)) throw error;
    assert.deepEqual(events, []);
    result = { ok: false, code: error.code };
  }
  assert.deepEqual(actual, result);
}

export function compareIndependent(oracle, native) {
  const base = {
    action: 'restore',
    name: 'Active',
    branch: 'main',
    location: 'project',
    liveNames: [],
    occupied: false,
    deleteOnArchive: false,
  };
  const cases = [
    [
      { branch: 'feature/review' },
      {
        ok: true,
        branch: 'feature/review',
        name: 'Active',
        location: 'project',
        willDeleteWorktree: false,
      },
    ],
    [{ branch: 'other.lock' }, { ok: false, code: 'conflict' }],
    [{ branch: 'topic/../main' }, { ok: false, code: 'conflict' }],
    [{ branch: '-x' }, { ok: false, code: 'conflict' }],
    [{ name: 'é'.repeat(65) }, { ok: false, code: 'invalid_input' }],
    [{ name: 'A\u2060B' }, { ok: false, code: 'invalid_input' }],
    [
      { action: 'create', name: undefined, liveNames: ['current', 'paris'] },
      {
        ok: true,
        branch: 'main',
        name: 'tokyo',
        location: 'project',
        willDeleteWorktree: false,
      },
    ],
    [
      { action: 'archive', location: 'worktree' },
      { location: 'worktree', willDeleteWorktree: false },
    ],
  ];
  for (const [patch, expected] of cases) {
    const encoded = JSON.stringify({ ...base, ...patch });
    assert.deepEqual(JSON.parse(oracle(encoded)), expected);
    assert.equal(native(encoded), oracle(encoded));
  }
  const invalid = [
    '',
    'null',
    '[]',
    '{}',
    '{',
    ' '.repeat(4097),
    ...[
      { path: 'outside' },
      { name: null },
      { location: 'worktree' },
      { action: 'rename' },
      { branch: 12 },
      { occupied: 'true' },
      { liveNames: [null] },
      { deleteOnArchive: 1 },
    ].map((patch) => JSON.stringify({ ...base, ...patch })),
  ];
  for (const raw of invalid) {
    assert.equal(oracle(raw), '');
    assert.equal(native(raw), '');
  }
  return { independent: cases.length, rejected: invalid.length };
}
