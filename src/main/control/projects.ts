import { basename, dirname, isAbsolute, join, normalize } from 'node:path';
import { realpath, mkdir, lstat } from 'node:fs/promises';
import type { AppContext } from '../context';
import { ProjectsRepo } from '../db/repos/projects';
import { rootDirectory } from '../paths';
import type { Project } from '@shared/models';

const summary = ({ id, name }: Project) => ({ projectId: id, name });
export function controlProjects(
  ctx: AppContext,
  remove: (id: string, check: () => void) => Promise<void>,
  allocate: (repo: ProjectsRepo, name: string) => Promise<string>,
  changed: () => void,
) {
  const repo = new ProjectsRepo(ctx.db);
  let writing = false;
  return async (
    method: string,
    params: Record<string, string>,
    ids: string[],
    check: () => void,
  ) => {
    if (method === 'project.list')
      return {
        projects: (await repo.list())
          .filter((p) => ids.includes(p.id))
          .map(summary),
      };
    if (method === 'project.get' || method === 'project.remove') {
      const id = params.projectId!;
      const found = ids.includes(id) ? await repo.getById(id) : null;
      if (!found) throw new Error('not_found');
      if (method === 'project.remove') {
        check();
        await remove(id, check);
        changed();
      }
      return summary(found);
    }
    if (writing || !(method === 'project.add' || method === 'project.clone'))
      throw new Error('conflict');
    writing = true;
    try {
      const path = params.path!;
      if (!isAbsolute(path) || normalize(path) !== path || !basename(path))
        throw new Error('invalid_input');
      if (method === 'project.clone') {
        const url = params.url!;
        const parent = join(rootDirectory(), 'projects');
        if (
          !/^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/.test(url) ||
          dirname(path) !== parent ||
          !/^\w[\w.-]*$/.test(basename(path))
        )
          throw new Error('invalid_input');
        check();
        await mkdir(parent, { recursive: true });
        if ((await realpath(parent)) !== parent)
          throw new Error('invalid_input');
        check();
        await mkdir(path, { mode: 0o700 });
        check();
        await ctx.git.clone(url, path, undefined, {
          httpsOnly: true,
          signal: AbortSignal.timeout(10 * 60_000),
        });
        check();
      }
      if (
        (await realpath(path)) !== path ||
        !(await lstat(join(path, '.git'))).isDirectory()
      )
        throw new Error('invalid_input');
      for (const project of await repo.list()) {
        if (
          (await realpath(project.repoPath).catch(() => project.repoPath)) ===
          path
        ) {
          // Registration may expand access to new projects only.
          if (!ids.includes(project.id)) throw new Error('not_found');
          return summary(project);
        }
      }
      const info = await ctx.git.open(path, { localOnly: true });
      const name = basename(path);
      const directoryName = await allocate(repo, name);
      check();
      const project = await repo.create({
        name,
        repoPath: path,
        directoryName,
        originUrl: info.originUrl,
        defaultBranch: info.defaultBranch,
      });
      changed();
      return summary(project);
    } finally {
      writing = false;
    }
  };
}
