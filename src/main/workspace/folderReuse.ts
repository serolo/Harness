// Opt-in workspace storage. Filesystem/security boundary: only confined, untracked
// directories, exclusive creation, confined dependency links and no shell interpolation.
import { constants } from 'node:fs';
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
  unlink,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { execa } from 'execa';
import type { EffectiveSettings } from '@shared/settings';
import { workspaceReuseFoldersSchema } from '../settings/schema';
import { workspaceReuseDir } from '../paths';
import {
  inspectDependencies,
  type DependencyProfile,
} from './dependencyProfile';

export interface FolderReuseContext {
  repoPath: string;
  worktreePath: string;
  directoryName: string;
  settings: EffectiveSettings;
  onLog?: (message: string) => void;
}

export interface FolderReuseResult {
  reused: string[];
  dependencyKey?: string;
}

const locks = new Map<string, Promise<unknown>>();
async function locked<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(operation);
  locks.set(key, next);
  try {
    return await next;
  } finally {
    if (locks.get(key) === next) locks.delete(key);
  }
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return (
    rel === '' ||
    (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
  );
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Reject links in ancestors, including dangling links; never create parent dirs. */
async function confined(root: string, path: string): Promise<string> {
  const canonicalRoot = await realpath(root);
  const target = resolve(canonicalRoot, path);
  if (!inside(canonicalRoot, target) || target === canonicalRoot)
    throw new Error('unsafe folder');
  let cursor = canonicalRoot;
  for (const part of relative(canonicalRoot, target).split(sep)) {
    cursor = join(cursor, part);
    if (await exists(cursor)) {
      const info = await lstat(cursor);
      if (info.isSymbolicLink() || !info.isDirectory())
        throw new Error('folder contains a symlink or file');
    } else if (cursor !== target) {
      throw new Error('parent directory is missing');
    }
  }
  return target;
}

async function assertUntracked(root: string, path: string): Promise<void> {
  const { stdout } = await execa(
    'git',
    ['--literal-pathspecs', '-C', root, 'ls-files', '--', path],
    { timeout: 10_000 },
  );
  if (stdout !== '') throw new Error('folder contains tracked files');
}

/** Reflinks on supporting filesystems; macOS uses its native APFS clone command. */
interface DependencyLinkScope {
  source: string;
  destination: string;
  profile: DependencyProfile;
}

function dependencyRoots(profile: DependencyProfile): string[] {
  return [
    'node_modules',
    ...profile.workspaces.map((path) => `${path}/node_modules`),
  ];
}

async function assertLinkDestination(
  root: string,
  path: string,
): Promise<void> {
  const target = resolve(root, path);
  if (!inside(root, target)) throw new Error('link destination escaped');
  let cursor = root;
  for (const part of relative(root, target).split(sep).filter(Boolean)) {
    cursor = join(cursor, part);
    if ((await exists(cursor)) && (await lstat(cursor)).isSymbolicLink())
      throw new Error('linked destination ancestor');
  }
}

export async function cloneFolder(
  source: string,
  destination: string,
  scope?: DependencyLinkScope,
): Promise<void> {
  const sourceRoot = await realpath(source);
  const sourceInfo = await lstat(source);
  if (sourceInfo.isSymbolicLink() || !sourceInfo.isDirectory())
    throw new Error('source is not a directory');
  await mkdir(destination); // Exclusive, including empty directories and dangling links.
  const owned = await lstat(destination);
  const nativeClone = process.platform === 'darwin';
  const rebased: { path: string; target: string; directory: boolean }[] = [];
  const visit = async (from: string, to: string): Promise<void> => {
    if (!inside(sourceRoot, await realpath(from)))
      throw new Error('source escaped');
    for (const entry of await readdir(from, { withFileTypes: true })) {
      const src = join(from, entry.name);
      const dst = join(to, entry.name);
      if (entry.isSymbolicLink()) {
        const link = await readlink(src);
        const actual = await realpath(src);
        if (
          isAbsolute(link) ||
          !inside(sourceRoot, resolve(dirname(src), link)) ||
          !inside(sourceRoot, actual)
        ) {
          if (!scope || !inside(scope.source, actual))
            throw new Error('external or absolute symlink');
          const path =
            relative(scope.source, actual).split(sep).join('/') || '.';
          if (
            !scope.profile.linkTargets.some((target) => target.path === path) &&
            !dependencyRoots(scope.profile).some((root) =>
              path.startsWith(`${root}/`),
            )
          )
            throw new Error('link is not a declared workspace target');
          await assertLinkDestination(scope.destination, path);
          const target =
            relative(dirname(dst), resolve(scope.destination, path)) || '.';
          const directory = (await lstat(actual)).isDirectory();
          if (nativeClone) rebased.push({ path: dst, target, directory });
          else await symlink(target, dst, directory ? 'dir' : 'file');
        } else if (!nativeClone) {
          await symlink(link, dst);
        }
      } else if (entry.isDirectory()) {
        if ((await lstat(src)).isSymbolicLink())
          throw new Error('source changed');
        if (!nativeClone) await mkdir(dst);
        await visit(src, dst);
      } else if (entry.isFile()) {
        if (
          (await lstat(src)).isSymbolicLink() ||
          !inside(sourceRoot, await realpath(src))
        )
          throw new Error('source changed');
        if ((await lstat(src)).dev !== sourceInfo.dev)
          throw new Error('nested mount');
        if (!nativeClone) {
          await copyFile(
            src,
            dst,
            constants.COPYFILE_FICLONE_FORCE | constants.COPYFILE_EXCL,
          );
        }
      } else {
        throw new Error('unsupported file type');
      }
    }
  };
  try {
    if (nativeClone) {
      // Node/libuv's FICLONE_FORCE is ENOSYS on macOS. cp -c uses clonefile(2).
      // Its cross-volume fallback copies bytes, so refuse non-APFS/different
      // devices before running it. Validate the entire tree before cp -RP.
      if (owned.dev !== sourceInfo.dev) throw new Error('different volumes');
      const { stdout: filesystem } = await execa(
        '/bin/df',
        ['-P', sourceRoot],
        { timeout: 10_000, maxBuffer: 1024 * 1024 },
      );
      const device = filesystem.trim().split('\n').at(-1)?.split(/\s+/)[0];
      if (!device || !/^\/dev\/disk\d+(s\d+)*$/.test(device))
        throw new Error('unknown filesystem');
      const { stdout } = await execa(
        '/usr/sbin/diskutil',
        ['info', '-plist', device],
        { timeout: 10_000, maxBuffer: 1024 * 1024 },
      );
      if (!/<key>FilesystemType<\/key>\s*<string>apfs<\/string>/.test(stdout))
        throw new Error('not APFS');
    }
    await visit(sourceRoot, destination);
    if (nativeClone) {
      await execa('/bin/cp', ['-cRpP', `${sourceRoot}/.`, destination], {
        timeout: 300_000,
        maxBuffer: 1024 * 1024,
      });
      for (const link of rebased) {
        if (!(await lstat(link.path)).isSymbolicLink())
          throw new Error('link changed during clone');
        await unlink(link.path);
        await symlink(link.target, link.path, link.directory ? 'dir' : 'file');
      }
    }
  } catch (error) {
    const current = await lstat(destination).catch(() => undefined);
    if (
      current?.ino === owned.ino &&
      current?.dev === owned.dev &&
      !current?.isSymbolicLink()
    ) {
      await rm(destination, { recursive: true, force: true });
    }
    throw error;
  }
}

async function optionalFile(
  root: string,
  name: string,
): Promise<string | null> {
  const path = join(root, name);
  if (!(await exists(path))) return null;
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 16 * 1024 * 1024)
    throw new Error('invalid dependency input');
  return readFile(path, 'utf8');
}

/** Compatibility wrapper for callers that only need the snapshot key. */
export async function dependencyKey(
  context: FolderReuseContext,
): Promise<string | undefined> {
  const result = await inspectDependencies(context);
  return 'profile' in result ? result.profile.key : undefined;
}

function log(context: FolderReuseContext, message: string): void {
  context.onLog?.(`[folder reuse] ${message}\n`);
}

async function cacheRoot(context: FolderReuseContext): Promise<string> {
  const path = workspaceReuseDir(context.directoryName);
  if (!(await exists(path))) await mkdir(path, { mode: 0o700 });
  if ((await lstat(path)).isSymbolicLink())
    throw new Error('invalid cache root');
  return realpath(path);
}

export async function prepareFolderReuse(
  context: FolderReuseContext,
): Promise<FolderReuseResult> {
  const result: FolderReuseResult = { reused: [] };
  const folders = workspaceReuseFoldersSchema.parse(
    context.settings.workspace?.reuseFolders ?? [],
  );
  if (
    folders.length === 0 ||
    (await realpath(context.repoPath)) ===
      (await realpath(context.worktreePath))
  )
    return result;
  for (const folder of folders) {
    try {
      const destination = await confined(context.worktreePath, folder.path);
      if (await exists(destination)) {
        log(context, `${folder.path}: kept existing folder.`);
        continue;
      }
      await assertUntracked(context.worktreePath, folder.path);
      if (folder.path === 'node_modules') {
        const inspection = await inspectDependencies(context);
        if ('reason' in inspection) {
          log(
            context,
            `node_modules: ${inspection.reason}; using normal setup.`,
          );
          continue;
        }
        const { profile } = inspection;
        result.dependencyKey = profile.key;
        await locked(context.directoryName, async () => {
          const root = await cacheRoot(context);
          const current = await confined(root, 'current');
          if (
            !(await exists(current)) ||
            (await optionalFile(current, 'key')) !== result.dependencyKey
          ) {
            log(
              context,
              'node_modules: no matching snapshot; using normal setup.',
            );
            return;
          }
          const projectRoot = await realpath(context.worktreePath);
          const roots = dependencyRoots(profile);
          const copies: {
            source: string;
            destination: string;
            path: string;
          }[] = [];
          // Treat a monorepo installation as one unit. Never mix a cached root
          // with existing workspace-local dependencies, even if that root wasn't cached.
          for (const path of roots) {
            const target = await confined(projectRoot, path);
            if (await exists(target)) {
              log(
                context,
                'node_modules: an existing workspace dependency folder was kept; using normal setup.',
              );
              return;
            }
            await assertUntracked(projectRoot, path);
            const source = await confined(current, path);
            if (await exists(source))
              copies.push({ source, destination: target, path });
          }
          if (!copies.some((copy) => copy.path === 'node_modules'))
            throw new Error('incomplete snapshot');
          const owned: { path: string; ino: number; dev: number }[] = [];
          try {
            for (const copy of copies) {
              await cloneFolder(copy.source, copy.destination, {
                source: current,
                destination: projectRoot,
                profile,
              });
              const info = await lstat(copy.destination);
              owned.push({
                path: copy.destination,
                ino: info.ino,
                dev: info.dev,
              });
            }
          } catch (error) {
            for (const copy of owned.reverse()) {
              const info = await lstat(copy.path).catch(() => undefined);
              if (
                info &&
                !info.isSymbolicLink() &&
                info.ino === copy.ino &&
                info.dev === copy.dev
              )
                await rm(copy.path, { recursive: true, force: true });
            }
            throw error;
          }
          result.reused.push(...copies.map((copy) => copy.path));
          log(
            context,
            `node_modules: reused matching ${profile.manager} snapshot (${copies.length} dependency folders).`,
          );
        });
      } else {
        const source = await confined(context.repoPath, folder.path);
        await assertUntracked(context.repoPath, folder.path);
        if (!(await exists(source))) throw new Error('source unavailable');
        if (folder.mode === 'symlink')
          await symlink(
            source,
            destination,
            process.platform === 'win32' ? 'junction' : 'dir',
          );
        else await cloneFolder(source, destination);
        result.reused.push(folder.path);
        log(context, `${folder.path}: reused with ${folder.mode}.`);
      }
    } catch {
      // Paths and subprocess errors may contain private data. Keep fallback logs bounded.
      log(context, `${folder.path}: reuse unavailable; using normal setup.`);
    }
  }
  return result;
}

/** Seed only after successful setup, with unchanged inputs. Never cache failed installs. */
export async function saveDependencySnapshot(
  context: FolderReuseContext,
  key: string | undefined,
): Promise<void> {
  if (!key) return;
  const inspection = await inspectDependencies(context);
  if ('reason' in inspection || inspection.profile.key !== key) return;
  const { profile } = inspection;
  try {
    await locked(context.directoryName, async () => {
      const root = await cacheRoot(context);
      const current = await confined(root, 'current');
      if (
        (await exists(current)) &&
        (await optionalFile(current, 'key')) === key
      )
        return;
      const staging = await confined(root, 'staging');
      // These fixed app-owned children are never links; interrupted snapshots are disposable.
      if (await exists(staging)) await rm(staging, { recursive: true });
      await mkdir(staging);
      try {
        const projectRoot = await realpath(context.worktreePath);
        // Empty placeholders keep declared source links resolvable inside the cache.
        // Only dependency directories are restored; no source files are copied back.
        for (const target of profile.linkTargets) {
          const path = resolve(staging, target.path);
          if (target.kind === 'directory')
            await mkdir(path, { recursive: true });
          else {
            await mkdir(dirname(path), { recursive: true });
            if (!(await exists(path)))
              await writeFile(path, '', { flag: 'wx', mode: 0o600 });
          }
        }
        const rootSource = await confined(projectRoot, 'node_modules');
        if (!(await exists(rootSource)))
          throw new Error('dependencies are missing');
        for (const path of dependencyRoots(profile)) {
          const source = await confined(projectRoot, path);
          if (!(await exists(source))) continue;
          await assertUntracked(projectRoot, path);
          const destination = resolve(staging, path);
          await mkdir(dirname(destination), { recursive: true });
          await cloneFolder(source, destination, {
            source: projectRoot,
            destination: staging,
            profile,
          });
        }
        await writeFile(join(staging, 'key'), key, { flag: 'wx', mode: 0o600 });
        if (await exists(current)) await rm(current, { recursive: true });
        await rename(staging, current);
        log(context, 'Saved dependency snapshot for future workspaces.');
      } finally {
        if (await exists(staging))
          await rm(staging, { recursive: true, force: true });
      }
    });
  } catch {
    log(
      context,
      'Dependency snapshot unavailable; future workspaces will use normal setup.',
    );
  }
}
