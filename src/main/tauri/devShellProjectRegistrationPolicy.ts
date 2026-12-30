import type { Project } from '@shared/models';

export const ONBOARDING_DIRECTORY = 'onboarding-repository';
export const ONBOARDING_NAME = 'Onboarding Repository';
export const ONBOARDING_PATH = 'synthetic://dev-shell/project-registration';
export const FIXTURE_BRANCH = 'main';

const PROJECT_REGISTRATION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function isRegistrationProjectId(value: unknown): value is string {
  return typeof value === 'string' && PROJECT_REGISTRATION_ID.test(value);
}

export function registrationEligible(
  project: Project,
  repository: string,
): boolean {
  return (
    isRegistrationProjectId(project.id) &&
    project.repoPath === repository &&
    project.name === ONBOARDING_NAME &&
    project.defaultBranch === FIXTURE_BRANCH &&
    project.originUrl === '' &&
    Number.isSafeInteger(project.createdAt) &&
    project.createdAt > 0
  );
}

// The caller supplies only active rows. Unknown or ambiguous registrations
// cannot be repaired by another insert, even after a lost acknowledgement.
export function registrationDecision(
  active: readonly Project[],
  repository: string,
): 'create' | 'reuse' | 'reject' {
  let found = false;
  for (const project of active) {
    if (project.repoPath !== repository && project.name !== ONBOARDING_NAME) {
      if (project.id === 'dev-project') continue;
    }
    if (found || !registrationEligible(project, repository)) return 'reject';
    found = true;
  }
  return found ? 'reuse' : 'create';
}

export function removalDecision(statuses: readonly string[]): boolean {
  return statuses.every((status) => status === 'archived');
}

export function registrationProjection({ id, createdAt }: Project): Project {
  return {
    id,
    createdAt,
    name: ONBOARDING_NAME,
    defaultBranch: FIXTURE_BRANCH,
    originUrl: '',
    repoPath: ONBOARDING_PATH,
  };
}
