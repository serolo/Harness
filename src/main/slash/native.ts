import { homedir } from 'node:os';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { parseDocument } from 'yaml';
import type { HarnessId } from '@shared/harness';
import type { SlashCommand } from '@shared/slash';

interface DiscoverOpts {
  harness?: HarnessId;
  workspaceDir?: string | null;
  homeDir?: string;
  adminDir?: string | null;
  /** Test/embedding override for locally readable Claude managed settings. */
  claudeManagedSettingsPaths?: readonly string[];
}

const MAX_FILES = 300;
const MAX_ARGUMENT_HINT_LENGTH = 200;
const MAX_PLUGIN_REGISTRY_BYTES = 1_000_000;
const MAX_PLUGIN_RECORDS = 300;
const MAX_PLUGIN_PATH_LENGTH = 4_096;
const MAX_PLUGIN_MANIFEST_BYTES = 100_000;
const MAX_SETTINGS_BYTES = 1_000_000;
const MAX_GIT_POINTER_BYTES = 4_096;

type NativeProvider = Extract<HarnessId, 'claude_code' | 'codex'>;
type NativeProvenance = NonNullable<SlashCommand['provenance']>;

interface NativeRoot {
  path: string;
  kind: 'command' | 'skill';
  provider: NativeProvider;
  provenance: NativeProvenance;
  /** Claude plugin component prefix (for example `qa` in `/qa:verify`). */
  namespace?: string;
}

export async function discoverNativeSlashCommands(
  opts: DiscoverOpts = {},
): Promise<SlashCommand[]> {
  const home = opts.homeDir ?? homedir();
  const bundled = bundledNativeSkills(opts.harness);
  const roots = await nativeRoots(
    home,
    opts.workspaceDir ?? undefined,
    opts.harness,
    opts.adminDir === undefined ? '/etc/codex' : opts.adminDir,
    opts.claudeManagedSettingsPaths,
  );
  const commands: SlashCommand[] = [];
  const identities = new Set<string>();

  for (const root of roots) {
    const files = await collectFiles(root.path, root.kind);
    for (const file of files) {
      const cmd =
        root.kind === 'command'
          ? await commandFromMarkdown(
              file,
              root.provider,
              root.provenance,
              root.namespace,
            )
          : await skillFromMarkdown(
              file,
              root.provider,
              root.provenance,
              root.namespace,
            );
      if (cmd !== null) {
        const identity = nativeCommandIdentity(cmd);
        if (!identities.has(identity)) {
          identities.add(identity);
          commands.push(cmd);
        }
      }
      if (commands.length >= MAX_FILES - bundled.length) {
        return appendUnshadowedBundledSkills(commands, bundled);
      }
    }
  }

  return appendUnshadowedBundledSkills(commands, bundled);
}

function appendUnshadowedBundledSkills(
  commands: SlashCommand[],
  bundled: SlashCommand[],
): SlashCommand[] {
  const overrides = new Set(
    commands
      .filter((command) => command.source === 'native_skill')
      .map((command) => `${command.provider ?? ''}\u0000${command.name}`),
  );
  return [
    ...commands,
    ...bundled.filter(
      (command) =>
        !overrides.has(`${command.provider ?? ''}\u0000${command.name}`),
    ),
  ];
}

/**
 * Provider-bundled skills have no SKILL.md to discover. Keep this small catalogue
 * to canonical, broadly available entries that Harness can safely pass through to
 * a non-interactive provider turn; conditional interactive commands stay native-only.
 */
function bundledNativeSkills(harness: HarnessId | undefined): SlashCommand[] {
  if (harness !== undefined && harness !== 'claude_code') return [];
  return [
    {
      name: 'code-review',
      template: '/code-review $ARGS',
      description:
        'Review the current diff, pull request, branch, path, or revision range for correctness bugs',
      source: 'native_skill',
      provider: 'claude_code',
      provenance: 'app',
      invocation: 'slash',
      argumentHint: '[effort] [flags] [PR, branch, path, or revision range]',
    },
  ];
}

async function nativeRoots(
  home: string,
  workspaceDir: string | undefined,
  harness: HarnessId | undefined,
  adminDir: string | null,
  claudeManagedSettingsPaths: readonly string[] | undefined,
): Promise<NativeRoot[]> {
  const roots: NativeRoot[] = [];

  if (harness === undefined || harness === 'claude_code') {
    const claudeProjectDir =
      workspaceDir === undefined
        ? undefined
        : await claudeProjectDirectory(workspaceDir);
    const pluginRoots = await claudePluginRoots(
      home,
      claudeProjectDir,
      claudeManagedSettingsPaths,
    );
    if (claudeProjectDir !== undefined) {
      roots.push(
        {
          path: join(claudeProjectDir, '.claude', 'commands'),
          kind: 'command',
          provider: 'claude_code',
          provenance: 'workspace',
        },
        {
          path: join(claudeProjectDir, '.claude', 'skills'),
          kind: 'skill',
          provider: 'claude_code',
          provenance: 'workspace',
        },
        ...pluginRoots.filter((root) => root.provenance === 'workspace'),
      );
    }
    roots.push(
      {
        path: join(home, '.claude', 'commands'),
        kind: 'command',
        provider: 'claude_code',
        provenance: 'user',
      },
      {
        path: join(home, '.claude', 'skills'),
        kind: 'skill',
        provider: 'claude_code',
        provenance: 'user',
      },
      ...pluginRoots.filter((root) => root.provenance === 'user'),
      ...pluginRoots.filter((root) => root.provenance === 'admin'),
    );
  }

  if (harness === undefined || harness === 'codex') {
    if (workspaceDir !== undefined) {
      const directories = await codexRepositoryDirectories(workspaceDir);
      directories.forEach((directory, index) => {
        roots.push({
          path: join(directory, '.agents', 'skills'),
          kind: 'skill',
          provider: 'codex',
          provenance: index === 0 ? 'workspace' : 'repository',
        });
      });
    }
    roots.push({
      path: join(home, '.agents', 'skills'),
      kind: 'skill',
      provider: 'codex',
      provenance: 'user',
    });
    if (adminDir !== null) {
      roots.push({
        path: join(adminDir, 'skills'),
        kind: 'skill',
        provider: 'codex',
        provenance: 'admin',
      });
    }
  }

  return roots;
}

/**
 * Claude Desktop shares project configuration from the main checkout with linked
 * worktrees. Resolve only Git's bounded `.git`/`commondir` pointers; fall back to
 * the supplied workspace for ordinary repositories or malformed metadata.
 */
async function claudeProjectDirectory(workspaceDir: string): Promise<string> {
  const workspace = resolve(workspaceDir);
  const dotGit = join(workspace, '.git');
  try {
    const metadata = await stat(dotGit);
    if (metadata.isDirectory()) return workspace;
    if (!metadata.isFile() || metadata.size > MAX_GIT_POINTER_BYTES) {
      return workspace;
    }
    const pointer = await readFile(dotGit, 'utf8');
    if (pointer.length > MAX_GIT_POINTER_BYTES) return workspace;
    const match = /^gitdir:\s*(.+?)\s*$/m.exec(pointer);
    if (match?.[1] === undefined || match[1].includes('\u0000')) {
      return workspace;
    }
    const gitDir = await realpath(resolve(workspace, match[1]));
    const commonPointerPath = join(gitDir, 'commondir');
    const commonMetadata = await stat(commonPointerPath);
    if (
      !commonMetadata.isFile() ||
      commonMetadata.size > MAX_GIT_POINTER_BYTES
    ) {
      return workspace;
    }
    const commonPointer = (await readFile(commonPointerPath, 'utf8')).trim();
    if (
      commonPointer === '' ||
      commonPointer.length > MAX_GIT_POINTER_BYTES ||
      commonPointer.includes('\u0000')
    ) {
      return workspace;
    }
    const commonDir = await realpath(resolve(gitDir, commonPointer));
    if (
      basename(commonDir) !== '.git' ||
      !isWithinDirectory(join(commonDir, 'worktrees'), gitDir)
    ) {
      return workspace;
    }
    const mainCheckout = dirname(commonDir);
    return (await stat(mainCheckout)).isDirectory() ? mainCheckout : workspace;
  } catch {
    return workspace;
  }
}

async function claudePluginRoots(
  home: string,
  workspaceDir: string | undefined,
  managedSettingsPaths: readonly string[] | undefined,
): Promise<NativeRoot[]> {
  const registry = join(home, '.claude', 'plugins', 'installed_plugins.json');
  let raw: string;
  try {
    const metadata = await stat(registry);
    if (!metadata.isFile() || metadata.size > MAX_PLUGIN_REGISTRY_BYTES) {
      return [];
    }
    raw = await readFile(registry, 'utf8');
  } catch {
    return [];
  }
  if (raw.length > MAX_PLUGIN_REGISTRY_BYTES) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isRecord(parsed) || !isRecord(parsed.plugins)) return [];

  const enabledPlugins = await effectiveEnabledPlugins(
    home,
    workspaceDir,
    managedSettingsPaths,
  );
  const pluginStorage = join(home, '.claude', 'plugins');
  const roots: NativeRoot[] = [];
  const identities = new Set<string>();
  let records = 0;
  for (const [pluginId, entries] of Object.entries(parsed.plugins)) {
    if (!Array.isArray(entries)) continue;
    if (enabledPlugins.get(pluginId) !== true) continue;
    const fallbackNamespace = pluginNamespaceFromId(pluginId);
    if (fallbackNamespace === null) continue;
    for (const entry of entries) {
      records += 1;
      if (records > MAX_PLUGIN_RECORDS) return roots;
      if (!isRecord(entry)) continue;
      const installPath = await confinedPluginInstallPath(
        entry.installPath,
        pluginStorage,
      );
      const provenance = await pluginProvenance(entry, workspaceDir);
      if (installPath === null || provenance === null) continue;
      const namespace = await pluginNamespace(installPath, fallbackNamespace);
      if (namespace === null) continue;
      const identity = `${pluginId}\u0000${provenance}\u0000${installPath}`;
      if (identities.has(identity)) continue;
      identities.add(identity);
      roots.push(
        {
          path: installPath,
          kind: 'command',
          provider: 'claude_code',
          provenance,
          namespace,
        },
        {
          path: installPath,
          kind: 'skill',
          provider: 'claude_code',
          provenance,
          namespace,
        },
      );
    }
  }
  return roots;
}

async function effectiveEnabledPlugins(
  home: string,
  workspaceDir: string | undefined,
  managedSettingsPaths: readonly string[] | undefined,
): Promise<Map<string, boolean>> {
  // Claude resolves enabledPlugins per plugin id, with each higher-precedence
  // source overriding only the ids it explicitly mentions.
  const paths = [join(home, '.claude', 'settings.json')];
  if (workspaceDir !== undefined) {
    paths.push(
      join(workspaceDir, '.claude', 'settings.json'),
      join(workspaceDir, '.claude', 'settings.local.json'),
    );
  }
  paths.push(...(managedSettingsPaths ?? defaultClaudeManagedSettingsPaths()));

  const effective = new Map<string, boolean>();
  for (const path of paths) {
    const settings = await readBoundedJson(path, MAX_SETTINGS_BYTES);
    if (!isRecord(settings) || !isRecord(settings.enabledPlugins)) continue;
    for (const [pluginId, enabled] of Object.entries(settings.enabledPlugins)) {
      if (typeof enabled === 'boolean') effective.set(pluginId, enabled);
    }
  }
  return effective;
}

function defaultClaudeManagedSettingsPaths(): string[] {
  if (process.platform === 'darwin') {
    return ['/Library/Application Support/ClaudeCode/managed-settings.json'];
  }
  if (process.platform === 'win32') {
    const programData = process.env.ProgramData;
    return programData
      ? [join(programData, 'ClaudeCode', 'managed-settings.json')]
      : [];
  }
  return ['/etc/claude-code/managed-settings.json'];
}

async function readBoundedJson(
  path: string,
  maxBytes: number,
): Promise<unknown> {
  try {
    const metadata = await stat(path);
    if (!metadata.isFile() || metadata.size > maxBytes) return null;
    const raw = await readFile(path, 'utf8');
    if (raw.length > maxBytes) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function pluginNamespaceFromId(pluginId: string): string | null {
  const separator = pluginId.indexOf('@');
  if (separator <= 0 || separator === pluginId.length - 1) return null;
  return pluginNamespaceName(pluginId.slice(0, separator));
}

async function pluginNamespace(
  installPath: string,
  fallback: string,
): Promise<string | null> {
  const manifestPath = join(installPath, '.claude-plugin', 'plugin.json');
  try {
    const metadata = await stat(manifestPath);
    if (!metadata.isFile() || metadata.size > MAX_PLUGIN_MANIFEST_BYTES) {
      return null;
    }
  } catch {
    return fallback;
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch {
    return null;
  }
  if (!isRecord(manifest) || typeof manifest.name !== 'string') return null;
  return pluginNamespaceName(manifest.name);
}

function pluginNamespaceName(value: string): string | null {
  const name = value.trim();
  return /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name) ? name : null;
}

async function confinedPluginInstallPath(
  value: unknown,
  pluginStorage: string,
): Promise<string | null> {
  const candidate = validPluginPath(value);
  if (candidate === null) return null;
  try {
    const [canonicalCandidate, canonicalStorage] = await Promise.all([
      realpath(candidate),
      realpath(pluginStorage),
    ]);
    const metadata = await stat(canonicalCandidate);
    if (
      !metadata.isDirectory() ||
      !isWithinDirectory(canonicalStorage, canonicalCandidate)
    ) {
      return null;
    }
    return canonicalCandidate;
  } catch {
    return null;
  }
}

async function pluginProvenance(
  entry: Record<string, unknown>,
  workspaceDir: string | undefined,
): Promise<NativeProvenance | null> {
  if (entry.scope === 'user') return 'user';
  if (entry.scope === 'managed') return 'admin';
  if (entry.scope !== 'project' && entry.scope !== 'local') return null;
  if (workspaceDir === undefined) return null;
  const projectPath = validPluginPath(entry.projectPath);
  if (projectPath === null) return null;
  let canonicalProjectPath: string;
  try {
    canonicalProjectPath = await realpath(projectPath);
  } catch {
    return null;
  }
  if (!isWithinDirectory(canonicalProjectPath, workspaceDir)) {
    return null;
  }
  return 'workspace';
}

function validPluginPath(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_PLUGIN_PATH_LENGTH ||
    value.includes('\u0000') ||
    !isAbsolute(value)
  ) {
    return null;
  }
  return resolve(value);
}

function isWithinDirectory(directory: string, candidate: string): boolean {
  const path = relative(resolve(directory), resolve(candidate));
  return (
    path === '' ||
    (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function codexRepositoryDirectories(
  workspaceDir: string,
): Promise<string[]> {
  const start = resolve(workspaceDir);
  let current = start;
  let repositoryRoot: string | undefined;
  for (;;) {
    try {
      await stat(join(current, '.git'));
      repositoryRoot = current;
      break;
    } catch {
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  if (repositoryRoot === undefined) return [start];
  const directories: string[] = [];
  current = start;
  for (;;) {
    directories.push(current);
    if (current === repositoryRoot) break;
    current = dirname(current);
  }
  return directories;
}

async function collectFiles(
  root: string,
  kind: 'command' | 'skill',
): Promise<string[]> {
  const files: string[] = [];
  const visited = new Set<string>();
  const commandRoot = kind === 'command' && basename(root) === 'commands';
  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(root);
  } catch {
    return files;
  }

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 9 || files.length >= MAX_FILES) return;
    try {
      const actual = await realpath(dir);
      if (!isWithinDirectory(canonicalRoot, actual)) return;
      if (visited.has(actual)) return;
      visited.add(actual);
    } catch {
      return;
    }
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (files.length >= MAX_FILES) return;
      const path = join(dir, entry.name);
      let isDirectory = entry.isDirectory();
      if (entry.isSymbolicLink()) {
        try {
          isDirectory = (await stat(path)).isDirectory();
        } catch {
          continue;
        }
      }
      if (isDirectory) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        await walk(path, depth + 1);
      } else if (entry.isFile()) {
        const parts = relative(root, path).split(/[\\/]/);
        if (
          kind === 'command' &&
          entry.name.endsWith('.md') &&
          (commandRoot || parts.includes('commands'))
        ) {
          files.push(path);
        } else if (kind === 'skill' && entry.name === 'SKILL.md') {
          files.push(path);
        }
      }
    }
  }

  await walk(root, 0);
  return files.sort((a, b) => a.localeCompare(b));
}

async function commandFromMarkdown(
  path: string,
  provider: NativeProvider,
  provenance: NativeProvenance,
  namespace?: string,
): Promise<SlashCommand | null> {
  const raw = await readMarkdown(path);
  if (raw === null) return null;
  const parsed = parseMarkdownMeta(raw);
  const leafName = slashNameFromFile(path);
  if (leafName === null) return null;
  const name = qualifiedNativeName(leafName, namespace);
  return {
    name,
    template:
      parsed.body.trim() === '' ? `Run /${name}.\n\n$ARGS` : parsed.body,
    description:
      parsed.description ??
      `${provider === 'codex' ? 'Codex' : 'Claude'} command`,
    source: 'native_command',
    provider,
    provenance,
    invocation: 'slash',
  };
}

async function skillFromMarkdown(
  path: string,
  provider: NativeProvider,
  provenance: NativeProvenance,
  namespace?: string,
): Promise<SlashCommand | null> {
  const raw = await readMarkdown(path);
  if (raw === null) return null;
  const parsed = parseMarkdownMeta(raw);
  if (provider === 'codex' && parsed.name === undefined) return null;
  const leafName =
    parsed.name === undefined
      ? slashNameFromFile(dirname(path))
      : nativeSkillName(parsed.name);
  if (leafName === null) return null;
  const name = qualifiedNativeName(leafName, namespace);
  return {
    name,
    template: `${provider === 'codex' ? '$' : '/'}${name} $ARGS`,
    description:
      parsed.description ??
      firstSentence(parsed.body) ??
      `${provider === 'codex' ? 'Codex' : 'Claude'} skill`,
    source: 'native_skill',
    provider,
    provenance,
    invocation: provider === 'codex' ? 'dollar' : 'slash',
    argumentHint: parsed.argumentHint,
  };
}

function qualifiedNativeName(leafName: string, namespace?: string): string {
  return namespace === undefined ? leafName : `${namespace}:${leafName}`;
}

async function readMarkdown(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

function parseMarkdownMeta(raw: string): {
  body: string;
  description?: string;
  name?: string;
  argumentHint?: string;
} {
  if (!raw.startsWith('---\n')) return { body: raw };
  const end = raw.indexOf('\n---', 4);
  if (end === -1) return { body: raw };
  const frontmatter = raw.slice(4, end);
  const body = raw.slice(end + 4).trimStart();
  try {
    const document = parseDocument(frontmatter);
    if (document.errors.length > 0) return { body };
    const rawDescription = document.get('description');
    const rawName = document.get('name');
    const rawArgumentHint = document.get('argument-hint');
    const description =
      typeof rawDescription === 'string' ? rawDescription.trim() : undefined;
    const name = typeof rawName === 'string' ? rawName.trim() : undefined;
    const normalizedArgumentHint =
      typeof rawArgumentHint === 'string' ? rawArgumentHint.trim() : '';
    const argumentHint =
      normalizedArgumentHint === ''
        ? undefined
        : normalizedArgumentHint.slice(0, MAX_ARGUMENT_HINT_LENGTH);
    return { body, description, name, argumentHint };
  } catch {
    return { body };
  }
}

/** Collapse cache/marketplace copies without hiding real source or scope collisions. */
function nativeCommandIdentity(command: SlashCommand): string {
  return [
    command.name,
    command.source ?? '',
    command.provider ?? '',
    command.provenance ?? '',
  ].join('\u0000');
}

function slashNameFromFile(path: string): string | null {
  return slashName(basename(path, '.md'));
}

function slashName(value: string): string | null {
  const raw = value.replace(/\s+/g, '-').toLowerCase();
  const cleaned = raw.replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-');
  return /^[a-z0-9][\w-]*$/.test(cleaned) ? cleaned : null;
}

function nativeSkillName(value: string): string | null {
  const name = value.trim();
  return /^[a-z0-9][a-z0-9_-]*$/.test(name) ? name : null;
}

function firstSentence(markdown: string): string | undefined {
  const text = markdown
    .split('\n')
    .map((line) => line.replace(/^#+\s*/, '').trim())
    .find((line) => line !== '' && !line.startsWith('---'));
  if (text === undefined) return undefined;
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}
