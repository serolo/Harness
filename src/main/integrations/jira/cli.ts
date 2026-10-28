// Official Atlassian CLI boundary for Jira Cloud. Every invocation uses a fixed
// executable plus argument array (never a shell), bounded runtime/output, and
// content-free errors so work-item data and credentials do not enter logs.

import { execa } from 'execa';

import { AppError } from '@shared/errors';
import type { JiraCliStatus, JiraIssueSummary } from '@shared/jira';
import { resolveExecutable } from '../../process/executable';

const TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 30_000;
const MAX_BUFFER_BYTES = 1_048_576;
const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,19}$/;
const ISSUE_KEY = /^[A-Z][A-Z0-9]{1,19}-[1-9][0-9]{0,9}$/;

export function jiraCliExecutable(): string {
  return resolveExecutable('acli');
}

export function assertJiraProjectKeys(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 20) {
    throw new AppError(
      'invalid_input',
      'Jira projectKeys must be an array with at most 20 entries',
    );
  }
  const keys = value.map((item) => {
    if (typeof item !== 'string' || !PROJECT_KEY.test(item)) {
      throw new AppError(
        'invalid_input',
        'Jira project keys must be 2-20 uppercase letters or numbers and start with a letter',
      );
    }
    return item;
  });
  return [...new Set(keys)];
}

export function assertJiraIssueKey(value: unknown): string {
  if (typeof value !== 'string' || !ISSUE_KEY.test(value)) {
    throw new AppError('invalid_input', 'a valid Jira issue key is required');
  }
  return value;
}

/** Inspect the installed CLI plus its currently active Jira Cloud account. */
export async function jiraCliStatus(): Promise<JiraCliStatus> {
  const executable = jiraCliExecutable();
  let version: string | undefined;
  try {
    const versionResult = await execa(executable, ['--version'], {
      reject: false,
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_BUFFER_BYTES,
      shell: false,
    });
    if (isNotFound(versionResult)) return unavailableStatus();
    if (versionResult.exitCode === 0) {
      version = firstLine(versionResult.stdout)?.slice(0, 120);
    }

    const result = await execa(executable, ['jira', 'auth', 'status'], {
      reject: false,
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_BUFFER_BYTES,
      shell: false,
    });
    if (isNotFound(result)) return unavailableStatus();
    const output = `${result.stdout}\n${result.stderr}`;
    const siteValue = field(output, 'Site');
    const site = siteValue ? normalizeJiraCloudSite(siteValue) : undefined;
    const email = field(output, 'Email')?.slice(0, 254);
    if (
      result.exitCode !== 0 ||
      !/^\s*(?:✓\s*)?Authenticated\s*$/im.test(output)
    ) {
      return {
        available: true,
        authenticated: false,
        version,
        message: 'Atlassian CLI is not authenticated with Jira.',
      };
    }
    if (!site) {
      return {
        available: true,
        authenticated: false,
        version,
        message:
          'The active Atlassian CLI site is not a supported Jira Cloud site.',
      };
    }
    return {
      available: true,
      authenticated: true,
      site,
      email,
      version,
      message: 'Atlassian CLI is authenticated.',
    };
  } catch (error) {
    if (isNotFound(error)) return unavailableStatus();
    return {
      available: true,
      authenticated: false,
      version,
      message: 'Could not inspect Atlassian CLI authentication.',
    };
  }
}

export async function jiraCliLogout(): Promise<void> {
  const result = await run(['jira', 'auth', 'logout'], 'log out of Jira');
  if (result.exitCode !== 0) {
    throw new AppError('integration', 'Atlassian CLI logout failed');
  }
}

export async function listJiraIssues(
  projectKeys: readonly string[],
): Promise<JiraIssueSummary[]> {
  const keys = assertJiraProjectKeys(projectKeys);
  if (keys.length === 0) return [];
  const status = await requireAuthenticatedStatus();
  const jql = `project in (${keys.join(', ')}) AND resolution = Unresolved ORDER BY updated DESC`;
  const output = await runJson(
    [
      'jira',
      'workitem',
      'search',
      '--jql',
      jql,
      '--limit',
      '50',
      '--fields',
      'key,summary,status',
      '--json',
    ],
    'search Jira work items',
  );
  if (!Array.isArray(output) || output.length > 50) {
    throw invalidOutput();
  }
  return output.map((item) => parseIssue(item, status.site!));
}

export async function getJiraIssue(
  issueKeyOrUrl: string,
): Promise<JiraIssueSummary> {
  const status = await requireAuthenticatedStatus();
  const key = jiraIssueKeyFromInput(issueKeyOrUrl, status.site!);
  const output = await runJson(
    [
      'jira',
      'workitem',
      'view',
      key,
      '--fields',
      'key,summary,status',
      '--json',
    ],
    'load Jira work item',
  );
  return parseIssue(output, status.site!);
}

export async function commentOnJiraIssue(
  key: string,
  body: string,
): Promise<void> {
  assertJiraIssueKey(key);
  await requireAuthenticatedStatus();
  await runJson(
    [
      'jira',
      'workitem',
      'comment',
      'create',
      '--key',
      key,
      '--body',
      body,
      '--json',
    ],
    'comment on Jira work item',
    WRITE_TIMEOUT_MS,
  );
}

export async function transitionJiraIssue(
  key: string,
  targetStatus: string,
): Promise<void> {
  assertJiraIssueKey(key);
  await requireAuthenticatedStatus();
  await runJson(
    [
      'jira',
      'workitem',
      'transition',
      '--key',
      key,
      '--status',
      targetStatus,
      '--json',
      '--yes',
    ],
    'transition Jira work item',
    WRITE_TIMEOUT_MS,
  );
}

export function jiraIssueKeyFromInput(
  input: string,
  activeSite: string,
): string {
  const value = input.trim();
  if (ISSUE_KEY.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AppError(
      'invalid_input',
      'enter an uppercase Jira issue key or active-site issue URL',
    );
  }
  const normalizedActiveSite = normalizeJiraCloudSite(activeSite);
  const normalizedInputSite = normalizeJiraCloudSite(url.origin);
  if (!normalizedActiveSite || normalizedInputSite !== normalizedActiveSite) {
    throw new AppError(
      'invalid_input',
      'the Jira issue URL must belong to the active Jira Cloud site',
    );
  }
  const match = /^\/browse\/([^/?#]+)\/?$/.exec(url.pathname);
  return assertJiraIssueKey(match?.[1]);
}

export function normalizeJiraCloudSite(value: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value.includes('://') ? value : `https://${value}`);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== 'https:' ||
    url.port !== '' ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.atlassian\.net$/i.test(url.hostname)
  ) {
    return undefined;
  }
  return `https://${url.hostname.toLowerCase()}`;
}

async function requireAuthenticatedStatus(): Promise<JiraCliStatus> {
  const status = await jiraCliStatus();
  if (!status.available) {
    throw new AppError('integration', 'Atlassian CLI is not installed');
  }
  if (!status.authenticated || !status.site) {
    throw new AppError(
      'integration',
      'Atlassian CLI is not authenticated with Jira',
    );
  }
  return status;
}

async function runJson(
  args: string[],
  action: string,
  timeout = TIMEOUT_MS,
): Promise<unknown> {
  const result = await run(args, action, timeout);
  if (result.exitCode !== 0) {
    throw new AppError('integration', `Could not ${action}`);
  }
  try {
    return JSON.parse(result.stdout) as unknown;
  } catch {
    throw invalidOutput();
  }
}

async function run(
  args: string[],
  action: string,
  timeout = TIMEOUT_MS,
): Promise<{ exitCode: number; stdout: string }> {
  try {
    const result = await execa(jiraCliExecutable(), args, {
      reject: false,
      timeout,
      maxBuffer: MAX_BUFFER_BYTES,
      shell: false,
    });
    if (isNotFound(result)) {
      throw new AppError('integration', 'Atlassian CLI is not installed');
    }
    return { exitCode: result.exitCode ?? 1, stdout: result.stdout };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (isNotFound(error)) {
      throw new AppError('integration', 'Atlassian CLI is not installed');
    }
    throw new AppError('integration', `Could not ${action}`);
  }
}

function parseIssue(value: unknown, site: string): JiraIssueSummary {
  if (!isRecord(value)) throw invalidOutput();
  const key = assertJiraIssueKey(value['key']);
  const fields = value['fields'];
  if (!isRecord(fields)) throw invalidOutput();
  const statusValue = fields['status'];
  const title = boundedText(fields['summary'], 500);
  const issueStatus = isRecord(statusValue)
    ? boundedText(statusValue['name'], 120)
    : boundedText(statusValue, 120);
  return {
    key,
    title,
    status: issueStatus,
    site,
    url: `${site}/browse/${key}`,
  };
}

function boundedText(value: unknown, max: number): string {
  if (typeof value !== 'string') throw invalidOutput();
  const text = Array.from(value, (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 31 || codePoint === 127 ? ' ' : character;
  })
    .join('')
    .trim();
  if (text === '' || text.length > max) throw invalidOutput();
  return text;
}

function invalidOutput(): AppError {
  return new AppError(
    'integration',
    'Atlassian CLI returned invalid Jira data',
  );
}

function unavailableStatus(): JiraCliStatus {
  return {
    available: false,
    authenticated: false,
    message: 'Atlassian CLI is not installed.',
  };
}

function firstLine(value: string): string | undefined {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
}

function field(output: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*${escaped}:\\s*(.+?)\\s*$`, 'im').exec(output)?.[1];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNotFound(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'code' in value &&
    (value as { code?: unknown }).code === 'ENOENT'
  );
}
