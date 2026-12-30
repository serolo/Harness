// Electron-neutral read-model command handlers shared by the current IPC boundary
// and the bounded Tauri copied-profile spike. Keep this allowlist closed: adding a
// route requires a separately reviewed migration phase.

import { AppError } from '@shared/errors';
import type { CommandRes } from '@shared/ipc';
import type { Project, Workspace } from '@shared/models';
import type { ProjectsRepo } from '../db/repos/projects';
import type { WorkspacesRepo } from '../db/repos/workspaces';

export const READ_MODEL_ROUTE_CHANNELS = [
  'app:ping',
  'project:list',
  'workspace:list',
  'workspace:get',
] as const;

export type ReadModelRouteChannel = (typeof READ_MODEL_ROUTE_CHANNELS)[number];

export type ReadModelRoutes = {
  [Channel in ReadModelRouteChannel]: (
    request: unknown,
  ) => Promise<CommandRes<Channel>>;
};

export interface ReadModelRouteDependencies {
  ping: () => 'ok' | Promise<'ok'>;
  projects: Pick<ProjectsRepo, 'list'>;
  workspaces: Pick<WorkspacesRepo, 'getById' | 'listByProject'>;
  project?: (project: Project) => Project;
  workspace?: (workspace: Workspace) => Workspace;
}

const MAX_ID_LENGTH = 128;

function invalidRequest(): never {
  // Keep boundary failures content-free: values can contain paths or other durable
  // profile data and must not be reflected into logs or transport errors.
  throw new AppError('invalid_input', 'invalid read-model request');
}

function assertNoRequest(request: unknown): asserts request is undefined {
  if (request !== undefined) invalidRequest();
}

function assertExactObject(
  request: unknown,
  allowedKeys: readonly string[],
): asserts request is Record<string, unknown> {
  if (
    request === null ||
    typeof request !== 'object' ||
    Array.isArray(request)
  ) {
    invalidRequest();
  }

  const prototype = Object.getPrototypeOf(request);
  if (prototype !== Object.prototype && prototype !== null) invalidRequest();
  if (Object.keys(request).some((key) => !allowedKeys.includes(key))) {
    invalidRequest();
  }
}

function assertId(value: unknown): asserts value is string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_ID_LENGTH ||
    value.trim() !== value ||
    [...value].some((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint <= 31 || codePoint === 127;
    })
  ) {
    invalidRequest();
  }
}

function toPublicProject(
  project: Awaited<ReturnType<ProjectsRepo['list']>>[number],
): Project {
  return {
    id: project.id,
    name: project.name,
    originUrl: project.originUrl,
    defaultBranch: project.defaultBranch,
    repoPath: project.repoPath,
    createdAt: project.createdAt,
  };
}

/** Build the exact four-route, read-only handler table used by both desktop shells. */
export function createReadModelRoutes(
  dependencies: ReadModelRouteDependencies,
): ReadModelRoutes {
  const project = dependencies.project ?? ((value) => value);
  const workspace = dependencies.workspace ?? ((value) => value);
  return {
    'app:ping': async (request) => {
      assertNoRequest(request);
      return dependencies.ping();
    },
    'project:list': async (request) => {
      assertNoRequest(request);
      const projects = await dependencies.projects.list();
      return projects.map((value) => project(toPublicProject(value)));
    },
    'workspace:list': async (request) => {
      assertExactObject(request, ['projectId', 'includeArchived']);
      assertId(request.projectId);
      if (
        Object.hasOwn(request, 'includeArchived') &&
        typeof request.includeArchived !== 'boolean'
      ) {
        invalidRequest();
      }

      const workspaces = await dependencies.workspaces.listByProject(
        request.projectId,
      );
      const visible =
        request.includeArchived === true
          ? workspaces
          : workspaces.filter((workspace) => workspace.status !== 'archived');
      return visible.map(workspace);
    },
    'workspace:get': async (request) => {
      assertExactObject(request, ['id']);
      assertId(request.id);
      const value = await dependencies.workspaces.getById(request.id);
      return value === null ? null : workspace(value);
    },
  };
}
