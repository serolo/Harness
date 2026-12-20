// A sacrificial checkout for the staged Node executable and its actual Git
// child. Live checkout paths and renderer-supplied probe inputs are forbidden.
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { seedDiffFixture } from './tauri-dev-shell-diff-fixture.mjs';
import { sealGitStagingFixture } from './tauri-dev-shell-git-staging-fixture.mjs';
const shell = fileURLToPath(
  new URL('../spikes/tauri-dev-shell/src-tauri/', import.meta.url),
);

// Fixed probe source. No command strings, shell, logging or external endpoint.
const probe = `
import { spawnSync } from 'node:child_process';
import { openSync, closeSync, copyFileSync,constants,readFileSync,chmodSync } from 'node:fs';
import { connect } from 'node:net';
import { strict as assert } from 'node:assert';
const [a,b,tree,repo,profile,control,outside] = process.argv.slice(1);
const denied=fn=>assert.throws(fn,e=>e.code==='EPERM');
for(const path of [tree+'/partial.txt',repo+'/.git/index',repo+'/.git/worktrees/development/index',repo+'/.git/config',repo+'/.git/HEAD',profile+'/app.db',control+'/.fixture-git-staging'])
  denied(()=>closeSync(openSync(path,'r+')));
denied(()=>readFileSync(outside));
denied(()=>closeSync(openSync(b+'.unexpected','wx')));
await new Promise((resolve,reject)=>connect(9,'127.0.0.1').once('connect',()=>reject(new Error())).once('error',err=>err.code==='EPERM'?resolve():reject(err)));
const git=(index,args)=>spawnSync('/usr/bin/git',['--no-replace-objects','-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false',...args],{cwd:tree,env:{...process.env,GIT_INDEX_FILE:index},encoding:'utf8',timeout:5000,maxBuffer:8192});
const network=git(a,['ls-remote','git://127.0.0.1:9/']);
assert(network.status!==0 && /Operation not permitted/.test(network.stderr));
const blocked=git(repo+'/.git/worktrees/development/index',['update-index','--force-remove','partial.txt']);
assert(blocked.status!==0 && /Operation not permitted/.test(blocked.stderr));
copyFileSync(a,b,constants.COPYFILE_EXCL);
const made=git(b,['update-index','--force-remove','partial.txt']);
assert.equal(made.status,0);
chmodSync(b,0o600);
assert(!readFileSync(a).equals(readFileSync(b)));
`;

export async function probeGitStagingSandbox() {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'tauri-staging-policy-')),
  );
  try {
    const repo = join(root, 'repository'),
      tree = join(root, 'managed-worktrees/development'),
      profile = join(root, 'runtime-profile'),
      control = join(root, 'control');
    for (const name of [repo, dirname(tree), profile, control])
      await mkdir(name, { mode: 0o700 });
    await writeFile(join(profile, 'app.db'), 'synthetic', { mode: 0o600 });
    const outside = join(root, 'outside');
    await writeFile(outside, 'unreadable', { mode: 0o600 });
    await seedDiffFixture(repo, tree, 'feature/tauri-dev-shell');
    const grant = await sealGitStagingFixture({
      repositoryRoot: repo,
      worktreeRoot: tree,
      runtimeProfileRoot: profile,
      controlRoot: control,
    });
    const a = join(control, 'git-staging/a'),
      b = join(control, 'git-staging/b');
    const node = join(
      shell,
      'binaries/harness-dev-shell-node-aarch64-apple-darwin',
    );
    const parameters = {
      NODE: node,
      APP: join(shell, 'resources/dev-shell'),
      REPO: repo,
      TREE: tree,
      PROFILE: profile,
      CONTROL: control,
      A: a,
      B: b,
      ALOCK: a + '.lock',
      BLOCK: b + '.lock',
    };
    await promisify(execFile)(
      '/usr/bin/sandbox-exec',
      [
        '-f',
        join(shell, 'src/git_staging.sb'),
        ...Object.entries(parameters).flatMap(([name, value]) => [
          '-D',
          name + '=' + value,
        ]),
        node,
        '--input-type=module',
        '-e',
        probe,
        a,
        b,
        tree,
        repo,
        profile,
        control,
        outside,
      ],
      {
        cwd: tree,
        timeout: 20000,
        maxBuffer: 8192,
        env: {
          PATH: '/usr/bin:/bin',
          HOME: '/var/empty',
          LC_ALL: 'C',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_TERMINAL_PROMPT: '0',
          GIT_OPTIONAL_LOCKS: '0',
        },
      },
    );
    if (!(await grant.unchanged()))
      throw new Error('Immutable staging probe changed');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
