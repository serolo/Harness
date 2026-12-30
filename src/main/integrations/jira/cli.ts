// Official Atlassian CLI boundary for Jira Cloud. Every invocation uses a fixed
// executable plus argument array (never a shell), bounded runtime/output, and
// content-free errors so work-item data and credentials do not enter logs.

import { execa } from 'execa';

import { AppError } from '@shared/errors';
import type {
  JiraCliStatus,
  JiraComment,
  JiraCommentPage,
  JiraDetailField,
  JiraFieldValue,
  JiraIssueDetails,
  JiraIssueSummary,
  JiraRichTextDocument,
  JiraRichTextMark,
  JiraRichTextNode,
} from '@shared/jira';
import type { JiraCustomFieldRule } from '@shared/settings';
import { resolveExecutable } from '../../process/executable';

const TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 30_000;
const MAX_BUFFER_BYTES = 1_048_576;
const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,19}$/;
const ISSUE_KEY = /^[A-Z][A-Z0-9]{1,19}-[1-9][0-9]{0,9}$/;
const CUSTOM_FIELD_ID = /^customfield_[1-9][0-9]{0,9}$/;
const DETAIL_FIELDS = [
  'key',
  'issuetype',
  'summary',
  'status',
  'priority',
  'assignee',
  'reporter',
  'labels',
  'parent',
  'created',
  'updated',
  'description',
  'environment',
  'comment',
] as const;
const MAX_CUSTOM_FIELDS = 40;
const MAX_COMMENTS = 50;
const MAX_ADF_DEPTH = 20;
const MAX_ADF_NODES = 2_000;
const MAX_ADF_TEXT = 100_000;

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
  assignedOnly = false,
): Promise<JiraIssueSummary[]> {
  const keys = assertJiraProjectKeys(projectKeys);
  if (keys.length === 0 && !assignedOnly) return [];
  const status = await requireAuthenticatedStatus();
  const conditions = [
    ...(keys.length ? [`project in (${keys.join(', ')})`] : []),
    ...(assignedOnly ? ['assignee = currentUser()'] : []),
    'resolution = Unresolved',
  ];
  const jql = `${conditions.join(' AND ')} ORDER BY updated DESC`;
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

/** Load bounded, non-persisted issue details and the latest comments. */
export async function getJiraIssueDetails(
  key: string,
  customFields: readonly JiraCustomFieldRule[],
  expectedSite: string,
): Promise<JiraIssueDetails> {
  const issueKey = assertJiraIssueKey(key);
  const mappings = assertJiraCustomFields(customFields);
  const status = await requireAuthenticatedStatus();
  const normalizedExpectedSite = normalizeJiraCloudSite(expectedSite);
  if (!normalizedExpectedSite || status.site !== normalizedExpectedSite) {
    throw new AppError(
      'integration',
      'Switch Atlassian CLI back to the Jira site attached to this workspace',
    );
  }
  const fields = [...DETAIL_FIELDS, ...mappings.map((rule) => rule.fieldId)];
  const [issueOutput, commentOutput] = await Promise.all([
    runJson(
      [
        'jira',
        'workitem',
        'view',
        issueKey,
        '--fields',
        fields.join(','),
        '--json',
      ],
      'load Jira work item details',
    ),
    runJson(
      [
        'jira',
        'workitem',
        'comment',
        'list',
        '--key',
        issueKey,
        '--limit',
        String(MAX_COMMENTS),
        '--order=-created',
        '--json',
      ],
      'load Jira work item comments',
    ),
  ]);
  return parseIssueDetails(issueOutput, commentOutput, status.site!, mappings);
}

export function assertJiraCustomFields(
  value: readonly JiraCustomFieldRule[],
): JiraCustomFieldRule[] {
  if (!Array.isArray(value) || value.length > MAX_CUSTOM_FIELDS) {
    throw new AppError(
      'invalid_input',
      `Jira custom fields must contain at most ${MAX_CUSTOM_FIELDS} entries`,
    );
  }
  const ids = new Set<string>();
  const labels = new Set<string>();
  return value.map((rule) => {
    if (
      !isRecord(rule) ||
      typeof rule['fieldId'] !== 'string' ||
      !CUSTOM_FIELD_ID.test(rule['fieldId']) ||
      typeof rule['label'] !== 'string' ||
      rule['label'].trim() === '' ||
      rule['label'].length > 80 ||
      /[\p{Cc}\p{Cf}]/u.test(rule['label']) ||
      (rule['section'] !== 'key-details' && rule['section'] !== 'details')
    ) {
      throw new AppError('invalid_input', 'invalid Jira custom field mapping');
    }
    const fieldId = rule['fieldId'];
    const label = rule['label'].trim();
    const normalizedLabel = label.toLocaleLowerCase();
    if (ids.has(fieldId) || labels.has(normalizedLabel)) {
      throw new AppError(
        'invalid_input',
        'Jira custom field mappings must be unique',
      );
    }
    ids.add(fieldId);
    labels.add(normalizedLabel);
    return { fieldId, label, section: rule['section'] };
  });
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
    throw new AppError('integration', 'Atlassian CLI is not installed', {
      reason: 'jira_cli_missing',
    });
  }
  if (!status.authenticated || !status.site) {
    throw new AppError(
      'integration',
      'Atlassian CLI is not authenticated with Jira',
      { reason: 'jira_auth_required' },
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
      throw new AppError('integration', 'Atlassian CLI is not installed', {
        reason: 'jira_cli_missing',
      });
    }
    return { exitCode: result.exitCode ?? 1, stdout: result.stdout };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (isNotFound(error)) {
      throw new AppError('integration', 'Atlassian CLI is not installed', {
        reason: 'jira_cli_missing',
      });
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

function parseIssueDetails(
  value: unknown,
  commentValue: unknown,
  site: string,
  mappings: readonly JiraCustomFieldRule[],
): JiraIssueDetails {
  const summary = parseIssue(value, site);
  if (!isRecord(value) || !isRecord(value['fields'])) throw invalidOutput();
  const fields = value['fields'];
  const issueType = namedValue(fields['issuetype'], 120);
  const priority = optionalNamedValue(fields['priority'], 120);
  const assignee = optionalPerson(fields['assignee']);
  const reporter = optionalPerson(fields['reporter']);
  const labels = optionalTextArray(fields['labels'], 100, 120);
  const parent = optionalIssueReference(fields['parent']);
  const createdAt = boundedText(fields['created'], 100);
  const updatedAt = boundedText(fields['updated'], 100);
  const description = optionalRichText(fields['description']);
  const environment = optionalRichText(fields['environment']);
  const customFields: JiraDetailField[] = [];
  for (const mapping of mappings) {
    const customValue = normalizeFieldValue(fields[mapping.fieldId]);
    if (customValue) customFields.push({ ...mapping, value: customValue });
  }
  return {
    ...summary,
    issueType,
    ...(priority ? { priority } : {}),
    ...(assignee ? { assignee } : {}),
    ...(reporter ? { reporter } : {}),
    labels,
    ...(parent ? { parent } : {}),
    createdAt,
    updatedAt,
    ...(description ? { description } : {}),
    ...(environment ? { environment } : {}),
    customFields,
    comments: parseCommentPage(
      commentValue,
      embeddedCommentMetadata(fields['comment']),
    ),
  };
}

function embeddedCommentMetadata(
  value: unknown,
): ReadonlyMap<string, Record<string, unknown>> {
  const metadata = new Map<string, Record<string, unknown>>();
  if (value === null || value === undefined) return metadata;
  if (!isRecord(value) || !Array.isArray(value['comments'])) {
    throw invalidOutput();
  }
  for (const comment of value['comments'].slice(0, MAX_COMMENTS)) {
    if (!isRecord(comment)) continue;
    const rawId = comment['id'];
    const id =
      typeof rawId === 'number' && Number.isSafeInteger(rawId)
        ? String(rawId)
        : optionalText(rawId, 120);
    if (id) metadata.set(id, comment);
  }
  return metadata;
}

function parseCommentPage(
  value: unknown,
  embedded: ReadonlyMap<string, Record<string, unknown>>,
): JiraCommentPage {
  if (!isRecord(value) || !Array.isArray(value['comments'])) {
    throw invalidOutput();
  }
  if (value['comments'].length > MAX_COMMENTS) throw invalidOutput();
  const parsed = value['comments'].map((comment) => {
    const record = isRecord(comment) ? comment : undefined;
    const rawId = record?.['id'];
    const id =
      typeof rawId === 'number' && Number.isSafeInteger(rawId)
        ? String(rawId)
        : optionalText(rawId, 120);
    return parseComment(comment, id ? embedded.get(id) : undefined);
  });
  const comments = parsed.filter(
    (comment): comment is JiraComment => comment !== undefined,
  );
  const total = boundedNonNegativeInteger(
    value['total'],
    value['comments'].length,
  );
  return {
    comments,
    total,
    truncated:
      value['isLast'] === false ||
      total > comments.length ||
      comments.length < value['comments'].length,
  };
}

function parseComment(
  value: unknown,
  embedded?: Record<string, unknown>,
): JiraComment | undefined {
  if (!isRecord(value)) throw invalidOutput();
  const rawId = value['id'];
  const id =
    typeof rawId === 'number' && Number.isSafeInteger(rawId)
      ? String(rawId)
      : boundedText(rawId, 120);
  const createdAt =
    optionalText(value['created'] ?? embedded?.['created'], 100) ?? '';
  // ACLI comment-list versions that omit timestamps cannot support the activity
  // ordering/edited contract. Omit those rows and make the page explicitly partial.
  if (createdAt === '') return undefined;
  // Older ACLI comment-list output flattens the author and body to strings.
  // Prefer the matching embedded issue metadata when it retains the structured
  // Jira user/ADF shapes, then fall back to the compact list representation.
  const embeddedAuthor = embedded?.['author'];
  const listAuthor = value['author'];
  const author = isRecord(embeddedAuthor)
    ? optionalPerson(embeddedAuthor)
    : isRecord(listAuthor)
      ? optionalPerson(listAuthor)
      : typeof listAuthor === 'string'
        ? { displayName: 'Jira user' }
        : optionalPerson(embeddedAuthor);
  if (!author) throw invalidOutput();
  const embeddedBody = embedded?.['body'];
  const body = optionalRichText(
    isRecord(embeddedBody) && embeddedBody['type'] === 'doc'
      ? embeddedBody
      : (value['body'] ?? embeddedBody),
  );
  if (!body) throw invalidOutput();
  const updatedAt =
    optionalText(value['updated'] ?? embedded?.['updated'], 100) ?? createdAt;
  const visibility = optionalVisibility(
    value['visibility'] ?? embedded?.['visibility'],
  );
  return {
    id,
    author,
    body,
    createdAt,
    updatedAt,
    edited: createdAt !== '' && updatedAt !== '' && createdAt !== updatedAt,
    ...(visibility ? { visibility } : {}),
  };
}

function optionalVisibility(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') return optionalText(value, 120);
  if (!isRecord(value)) return undefined;
  return (
    optionalText(value['value'], 120) ??
    optionalText(value['name'], 120) ??
    optionalText(value['type'], 120)
  );
}

function optionalIssueReference(
  value: unknown,
): JiraIssueDetails['parent'] | undefined {
  if (value === null || value === undefined) return undefined;
  if (!isRecord(value)) throw invalidOutput();
  const key = assertJiraIssueKey(value['key']);
  const nestedFields = isRecord(value['fields']) ? value['fields'] : undefined;
  const title = nestedFields
    ? optionalText(nestedFields['summary'], 500)
    : optionalText(value['summary'], 500);
  return { key, ...(title ? { title } : {}) };
}

function optionalPerson(value: unknown): { displayName: string } | undefined {
  if (value === null || value === undefined) return undefined;
  if (!isRecord(value)) throw invalidOutput();
  return { displayName: boundedText(value['displayName'], 200) };
}

function namedValue(value: unknown, max: number): string {
  if (typeof value === 'string') return boundedText(value, max);
  if (!isRecord(value)) throw invalidOutput();
  return boundedText(value['name'], max);
}

function optionalNamedValue(value: unknown, max: number): string | undefined {
  if (value === null || value === undefined) return undefined;
  return namedValue(value, max);
}

function optionalText(value: unknown, max: number): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  return boundedText(value, max);
}

function optionalTextArray(
  value: unknown,
  maxItems: number,
  maxText: number,
): string[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems) throw invalidOutput();
  return value.map((item) => boundedText(item, maxText));
}

function boundedNonNegativeInteger(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw invalidOutput();
  }
  return value as number;
}

function normalizeFieldValue(value: unknown): JiraFieldValue | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'string') {
    const text = boundedText(value, 20_000);
    const href = safeHttpUrl(text);
    if (href) return { type: 'url', label: text, href };
    if (/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(text)) {
      return { type: 'date', value: text };
    }
    return { type: 'text', text };
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { type: 'number', value };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return undefined;
    if (value.length > 100)
      return { type: 'unavailable', label: 'Unavailable' };
    if (value.every((item) => isRecord(item) && 'displayName' in item)) {
      const people = value
        .map(optionalPerson)
        .filter((person): person is { displayName: string } => Boolean(person));
      return { type: 'people', people };
    }
    const tags = value.map((item) => optionLabel(item)).filter(Boolean);
    if (tags.length === value.length) return { type: 'tags', values: tags };
    return { type: 'unavailable', label: 'Unavailable' };
  }
  if (!isRecord(value)) return { type: 'unavailable', label: 'Unavailable' };
  if (value['type'] === 'doc') {
    const document = optionalRichText(value);
    return document ? { type: 'richText', document } : undefined;
  }
  const person = optionalPersonIfPresent(value);
  if (person) return { type: 'person', person };
  const label = optionLabel(value);
  if (label) return { type: 'option', label };
  return { type: 'unavailable', label: 'Unavailable' };
}

function optionalPersonIfPresent(
  value: Record<string, unknown>,
): { displayName: string } | undefined {
  return typeof value['displayName'] === 'string'
    ? { displayName: boundedText(value['displayName'], 200) }
    : undefined;
}

function optionLabel(value: unknown): string {
  if (typeof value === 'string') return boundedText(value, 500);
  if (!isRecord(value)) return '';
  return (
    optionalText(value['name'], 500) ??
    optionalText(value['value'], 500) ??
    optionalText(value['label'], 500) ??
    ''
  );
}

function optionalRichText(value: unknown): JiraRichTextDocument | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'string') {
    const text = boundedText(value, MAX_ADF_TEXT);
    return {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    };
  }
  if (!isRecord(value) || value['type'] !== 'doc') throw invalidOutput();
  const state = { nodes: 0, text: 0 };
  const node = normalizeRichNode(value, 0, state);
  if (node.type !== 'doc') throw invalidOutput();
  return { type: 'doc', content: node.content };
}

function normalizeRichNode(
  value: unknown,
  depth: number,
  state: { nodes: number; text: number },
): JiraRichTextNode {
  if (!isRecord(value) || depth > MAX_ADF_DEPTH) throw invalidOutput();
  state.nodes += 1;
  if (state.nodes > MAX_ADF_NODES) throw invalidOutput();
  const type = value['type'];
  if (typeof type !== 'string') throw invalidOutput();

  if (type === 'text') {
    const text = boundedTextAllowEmpty(value['text'], MAX_ADF_TEXT);
    state.text += text.length;
    if (state.text > MAX_ADF_TEXT) throw invalidOutput();
    const marks = normalizeMarks(value['marks']);
    return { type: 'text', text, ...(marks.length > 0 ? { marks } : {}) };
  }
  if (type === 'hardBreak' || type === 'rule') return { type };
  if (type === 'codeBlock') {
    const text = rawNodeText(value, 0).slice(0, MAX_ADF_TEXT);
    state.text += text.length;
    if (state.text > MAX_ADF_TEXT) throw invalidOutput();
    return { type: 'codeBlock', text };
  }
  if (type === 'status') {
    const attrs = isRecord(value['attrs']) ? value['attrs'] : {};
    return { type: 'status', text: boundedText(attrs['text'], 500) };
  }
  if (type === 'inlineCard') {
    const attrs = isRecord(value['attrs']) ? value['attrs'] : {};
    const rawHref = optionalText(attrs['url'], 2_048);
    const href = rawHref ? safeHttpUrl(rawHref) : undefined;
    return {
      type: 'inlineCard',
      text: href ?? 'Linked content',
      ...(href ? { href } : {}),
    };
  }

  const content = normalizeRichContent(value['content'], depth, state);
  if (
    type === 'doc' ||
    type === 'paragraph' ||
    type === 'blockquote' ||
    type === 'bulletList' ||
    type === 'listItem' ||
    type === 'table' ||
    type === 'tableRow' ||
    type === 'tableCell' ||
    type === 'tableHeader'
  ) {
    return { type, content };
  }
  if (type === 'orderedList') {
    const attrs = isRecord(value['attrs']) ? value['attrs'] : {};
    const order = attrs['order'];
    return {
      type: 'orderedList',
      content,
      ...(Number.isInteger(order) && (order as number) > 0
        ? { order: order as number }
        : {}),
    };
  }
  if (type === 'heading') {
    const attrs = isRecord(value['attrs']) ? value['attrs'] : {};
    const rawLevel = attrs['level'];
    const level =
      Number.isInteger(rawLevel) &&
      (rawLevel as number) >= 1 &&
      (rawLevel as number) <= 6
        ? (rawLevel as 1 | 2 | 3 | 4 | 5 | 6)
        : 3;
    return { type: 'heading', level, content };
  }
  const text = rawNodeText(value, 0).slice(0, 2_000).trim();
  return { type: 'unsupported', ...(text ? { text } : {}) };
}

function normalizeRichContent(
  value: unknown,
  depth: number,
  state: { nodes: number; text: number },
): JiraRichTextNode[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ADF_NODES) {
    throw invalidOutput();
  }
  return value.map((child) => normalizeRichNode(child, depth + 1, state));
}

function normalizeMarks(value: unknown): JiraRichTextMark[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 10) throw invalidOutput();
  const marks: JiraRichTextMark[] = [];
  for (const mark of value) {
    if (!isRecord(mark) || typeof mark['type'] !== 'string') continue;
    if (
      mark['type'] === 'strong' ||
      mark['type'] === 'em' ||
      mark['type'] === 'strike' ||
      mark['type'] === 'underline' ||
      mark['type'] === 'code'
    ) {
      marks.push({ type: mark['type'] });
    } else if (mark['type'] === 'link' && isRecord(mark['attrs'])) {
      const rawHref = optionalText(mark['attrs']['href'], 2_048);
      const href = rawHref ? safeHttpUrl(rawHref) : undefined;
      if (href) marks.push({ type: 'link', href });
    }
  }
  return marks;
}

function rawNodeText(value: unknown, depth: number): string {
  if (depth > MAX_ADF_DEPTH || !isRecord(value)) return '';
  if (typeof value['text'] === 'string') return value['text'];
  if (!Array.isArray(value['content'])) return '';
  return value['content']
    .slice(0, MAX_ADF_NODES)
    .map((child) => rawNodeText(child, depth + 1))
    .join('');
}

function safeHttpUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

function boundedTextAllowEmpty(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length > max) throw invalidOutput();
  return Array.from(value, (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return ((codePoint <= 31 || codePoint === 127) &&
      character !== '\n' &&
      character !== '\t') ||
      /\p{Cf}/u.test(character)
      ? ' '
      : character;
  }).join('');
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
