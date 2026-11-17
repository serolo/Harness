import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverNativeSlashCommands } from './native';

const tempDirs: string[] = [];

async function tempHome(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'harness-native-slash-'));
  tempDirs.push(dir);
  return dir;
}

async function markdown(path: string, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents, 'utf8');
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true })),
  );
});

describe('discoverNativeSlashCommands', () => {
  it('includes Claude bundled skills that have no SKILL.md on disk', async () => {
    const home = await tempHome();

    const commands = await discoverNativeSlashCommands({
      harness: 'claude_code',
      homeDir: home,
      adminDir: null,
    });

    expect(commands).toContainEqual({
      name: 'code-review',
      template: '/code-review $ARGS',
      description:
        'Review the current diff, pull request, branch, path, or revision range for correctness bugs',
      source: 'native_skill',
      provider: 'claude_code',
      provenance: 'app',
      invocation: 'slash',
      argumentHint: '[effort] [flags] [PR, branch, path, or revision range]',
    });
    expect(
      await discoverNativeSlashCommands({
        harness: 'codex',
        homeDir: home,
        adminDir: null,
      }),
    ).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'code-review' }),
      ]),
    );
  });

  it('lets a project skill shadow the matching Claude bundled skill', async () => {
    const home = await tempHome();
    const workspace = join(home, 'workspace');
    await markdown(
      join(workspace, '.claude', 'skills', 'code-review', 'SKILL.md'),
      '---\nname: code-review\ndescription: Project review rules\n---\nReview this project.',
    );

    const commands = await discoverNativeSlashCommands({
      harness: 'claude_code',
      homeDir: home,
      workspaceDir: workspace,
      adminDir: null,
    });

    expect(
      commands.filter((command) => command.name === 'code-review'),
    ).toEqual([
      expect.objectContaining({
        source: 'native_skill',
        provenance: 'workspace',
        description: 'Project review rules',
      }),
    ]);
  });

  it('discovers Claude commands and skills with their descriptions', async () => {
    const home = await tempHome();
    await markdown(
      join(home, '.claude', 'commands', 'review.md'),
      '---\ndescription: Review changes\n---\nReview this diff.\n\n$ARGS',
    );
    await markdown(
      join(home, '.claude', 'skills', 'frontend', 'SKILL.md'),
      '---\nname: frontend\ndescription: Build polished interfaces\nargument-hint: "<design-url>"\n---\n# Frontend',
    );

    const commands = await discoverNativeSlashCommands({
      harness: 'claude_code',
      homeDir: home,
      adminDir: null,
    });

    expect(commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'review',
          description: 'Review changes',
          template: 'Review this diff.\n\n$ARGS',
          source: 'native_command',
          provider: 'claude_code',
          provenance: 'user',
        }),
        expect.objectContaining({
          name: 'frontend',
          description: 'Build polished interfaces',
          template: '/frontend $ARGS',
          source: 'native_skill',
          invocation: 'slash',
          argumentHint: '<design-url>',
        }),
      ]),
    );
  });

  it('uses the active installed Claude plugin while preserving a workspace override', async () => {
    const home = await tempHome();
    const workspace = join(home, 'workspace');
    const oldInstall = join(home, '.claude', 'plugins', 'cache', 'qa', '1.0.1');
    const activeInstall = join(
      home,
      '.claude',
      'plugins',
      'cache',
      'qa',
      '1.0.2',
    );
    const marketplace = join(
      home,
      '.claude',
      'plugins',
      'marketplaces',
      'w2-skills',
      'plugins',
      'qa',
    );
    const skill = (description: string, argumentHint: string) =>
      `---\nname: ticket-verification\ndescription: ${description}\nargument-hint: "${argumentHint}"\n---\nVerify the ticket.`;
    const command = (description: string, template: string) =>
      `---\ndescription: ${description}\n---\n${template}`;

    await markdown(
      join(oldInstall, 'skills', 'ticket-verification', 'SKILL.md'),
      skill('Old cached skill', '<OLD-TICKET>'),
    );
    await markdown(
      join(oldInstall, 'commands', 'verify-ticket.md'),
      command('Old cached command', 'Run OLD cached command.\n\n$ARGS'),
    );
    await markdown(
      join(activeInstall, 'skills', 'ticket-verification', 'SKILL.md'),
      skill('Active installed skill', '<ACTIVE-TICKET> on <ACTIVE-ENV>'),
    );
    await markdown(
      join(activeInstall, 'commands', 'verify-ticket.md'),
      command(
        'Active installed command',
        'Run ACTIVE plugin command.\n\n$ARGS',
      ),
    );
    await markdown(
      join(activeInstall, '.claude-plugin', 'plugin.json'),
      JSON.stringify({ name: 'qa' }),
    );
    await markdown(
      join(marketplace, 'skills', 'ticket-verification', 'SKILL.md'),
      skill('Marketplace skill', '<MARKETPLACE-TICKET>'),
    );
    await markdown(
      join(marketplace, 'commands', 'verify-ticket.md'),
      command('Marketplace command', 'Run MARKETPLACE command.\n\n$ARGS'),
    );
    await markdown(
      join(home, '.claude', 'plugins', 'installed_plugins.json'),
      JSON.stringify({
        version: 2,
        plugins: {
          'qa@w2-skills': [
            {
              scope: 'user',
              installPath: activeInstall,
              version: '1.0.2',
            },
          ],
        },
      }),
    );
    await markdown(
      join(home, '.claude', 'settings.json'),
      JSON.stringify({ enabledPlugins: { 'qa@w2-skills': true } }),
    );
    await markdown(
      join(home, '.claude', 'skills', 'ticket-verification', 'SKILL.md'),
      skill('User direct skill', '<USER-TICKET>'),
    );
    await markdown(
      join(workspace, '.claude', 'skills', 'ticket-verification', 'SKILL.md'),
      skill('Workspace override', '<WORKSPACE-TICKET>'),
    );

    const commands = await discoverNativeSlashCommands({
      harness: 'claude_code',
      homeDir: home,
      workspaceDir: workspace,
      adminDir: null,
    });
    const matches = commands.filter(
      (command) => command.name === 'ticket-verification',
    );

    expect(matches).toHaveLength(2);
    expect(matches.map((command) => command.provenance)).toEqual([
      'workspace',
      'user',
    ]);
    expect(matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provenance: 'workspace',
          description: 'Workspace override',
          argumentHint: '<WORKSPACE-TICKET>',
        }),
        expect.objectContaining({
          provenance: 'user',
          description: 'User direct skill',
          argumentHint: '<USER-TICKET>',
        }),
      ]),
    );
    expect(commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'qa:ticket-verification',
          provenance: 'user',
          source: 'native_skill',
          description: 'Active installed skill',
          template: '/qa:ticket-verification $ARGS',
          argumentHint: '<ACTIVE-TICKET> on <ACTIVE-ENV>',
        }),
        expect.objectContaining({
          name: 'qa:verify-ticket',
          provenance: 'user',
          source: 'native_command',
          description: 'Active installed command',
          template: 'Run ACTIVE plugin command.\n\n$ARGS',
        }),
      ]),
    );
    const serialized = JSON.stringify(commands);
    expect(serialized).not.toContain('Old cached');
    expect(serialized).not.toContain('Marketplace');
  });

  it('keeps same-leaf Claude plugin skills selectable through their plugin namespaces', async () => {
    const home = await tempHome();
    const qaInstall = join(
      home,
      '.claude',
      'plugins',
      'cache',
      'w2-skills',
      'qa',
      '1.0.0',
    );
    const securityInstall = join(
      home,
      '.claude',
      'plugins',
      'cache',
      'w2-skills',
      'security',
      '1.0.0',
    );
    await markdown(
      join(qaInstall, 'skills', 'ticket-verification', 'SKILL.md'),
      '---\nname: ticket-verification\ndescription: QA verification\n---\nQA.',
    );
    await markdown(
      join(qaInstall, '.claude-plugin', 'plugin.json'),
      JSON.stringify({ name: 'qa' }),
    );
    await markdown(
      join(securityInstall, 'skills', 'ticket-verification', 'SKILL.md'),
      '---\nname: ticket-verification\ndescription: Security verification\n---\nSecurity.',
    );
    await markdown(
      join(securityInstall, '.claude-plugin', 'plugin.json'),
      JSON.stringify({ name: 'security' }),
    );
    await markdown(
      join(home, '.claude', 'plugins', 'installed_plugins.json'),
      JSON.stringify({
        version: 2,
        plugins: {
          'qa@w2-skills': [
            { scope: 'user', installPath: qaInstall, version: '1.0.0' },
          ],
          'security@w2-skills': [
            {
              scope: 'user',
              installPath: securityInstall,
              version: '1.0.0',
            },
          ],
        },
      }),
    );
    await markdown(
      join(home, '.claude', 'settings.json'),
      JSON.stringify({
        enabledPlugins: {
          'qa@w2-skills': true,
          'security@w2-skills': true,
        },
      }),
    );

    const commands = await discoverNativeSlashCommands({
      harness: 'claude_code',
      homeDir: home,
      adminDir: null,
    });

    expect(commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'qa:ticket-verification',
          template: '/qa:ticket-verification $ARGS',
          description: 'QA verification',
        }),
        expect.objectContaining({
          name: 'security:ticket-verification',
          template: '/security:ticket-verification $ARGS',
          description: 'Security verification',
        }),
      ]),
    );
  });

  it('excludes an installed Claude plugin disabled by user settings', async () => {
    const home = await tempHome();
    const installPath = join(
      home,
      '.claude',
      'plugins',
      'cache',
      'w2-skills',
      'qa',
      '1.0.0',
    );
    await markdown(
      join(installPath, 'skills', 'disabled-skill', 'SKILL.md'),
      '---\nname: disabled-skill\ndescription: Must stay hidden\n---\nHidden.',
    );
    await markdown(
      join(home, '.claude', 'plugins', 'installed_plugins.json'),
      JSON.stringify({
        version: 2,
        plugins: {
          'qa@w2-skills': [{ scope: 'user', installPath, version: '1.0.0' }],
        },
      }),
    );
    await markdown(
      join(home, '.claude', 'settings.json'),
      JSON.stringify({ enabledPlugins: { 'qa@w2-skills': false } }),
    );

    const commands = await discoverNativeSlashCommands({
      harness: 'claude_code',
      homeDir: home,
      adminDir: null,
    });

    expect(commands).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ description: 'Must stay hidden' }),
      ]),
    );
  });

  it.each([
    ['project', 'settings.json'],
    ['local', 'settings.local.json'],
  ] as const)(
    'discovers a %s Claude plugin enabled from the main checkout while running in a linked worktree',
    async (scope, settingsFile) => {
      const home = await tempHome();
      const mainCheckout = join(home, 'repos', 'main');
      const linkedWorktree = join(home, 'worktrees', 'feature');
      const linkedGitDir = join(mainCheckout, '.git', 'worktrees', 'feature');
      const installPath = join(
        home,
        '.claude',
        'plugins',
        'cache',
        'w2-skills',
        'qa',
        '1.0.0',
      );

      // Model Git's linked-worktree metadata: the worktree points at its
      // administrative gitdir, whose commondir resolves to the main checkout.
      await markdown(join(linkedWorktree, '.git'), `gitdir: ${linkedGitDir}\n`);
      await markdown(join(linkedGitDir, 'commondir'), '../..\n');
      await markdown(
        join(mainCheckout, '.claude', settingsFile),
        JSON.stringify({ enabledPlugins: { 'qa@w2-skills': true } }),
      );
      await markdown(
        join(installPath, '.claude-plugin', 'plugin.json'),
        JSON.stringify({ name: 'qa' }),
      );
      await markdown(
        join(installPath, 'skills', 'ticket-verification', 'SKILL.md'),
        '---\nname: ticket-verification\ndescription: Linked worktree verification\nargument-hint: "<TICKET-KEY>"\n---\nVerify.',
      );
      await markdown(
        join(home, '.claude', 'plugins', 'installed_plugins.json'),
        JSON.stringify({
          version: 2,
          plugins: {
            'qa@w2-skills': [
              {
                scope,
                projectPath: mainCheckout,
                installPath,
                version: '1.0.0',
              },
            ],
          },
        }),
      );

      const commands = await discoverNativeSlashCommands({
        harness: 'claude_code',
        homeDir: home,
        workspaceDir: linkedWorktree,
        adminDir: null,
      });

      expect(commands).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'qa:ticket-verification',
            template: '/qa:ticket-verification $ARGS',
            description: 'Linked worktree verification',
            argumentHint: '<TICKET-KEY>',
            source: 'native_skill',
            provider: 'claude_code',
            provenance: 'workspace',
          }),
        ]),
      );
    },
  );

  it.skipIf(process.platform === 'win32')(
    'confines untrusted plugin installs and symlinks to Claude plugin storage',
    async () => {
      const home = await tempHome();
      const trustedInstall = join(
        home,
        '.claude',
        'plugins',
        'cache',
        'trusted',
        '1.0.0',
      );
      const outsideInstall = join(home, 'outside-plugin');
      const escapeTarget = join(home, 'escape-target');
      const escapeLink = join(
        home,
        '.claude',
        'plugins',
        'cache',
        'escape',
        '1.0.0',
      );
      await markdown(
        join(trustedInstall, 'skills', 'trusted-skill', 'SKILL.md'),
        '---\nname: trusted-skill\ndescription: Trusted plugin skill\n---\nTrusted.',
      );
      await markdown(
        join(outsideInstall, 'skills', 'outside-skill', 'SKILL.md'),
        '---\nname: outside-skill\ndescription: Outside plugin skill\n---\nOutside.',
      );
      await markdown(
        join(escapeTarget, 'skills', 'escaped-skill', 'SKILL.md'),
        '---\nname: escaped-skill\ndescription: Escaped plugin skill\n---\nEscaped.',
      );
      await mkdir(dirname(escapeLink), { recursive: true });
      await symlink(escapeTarget, escapeLink, 'dir');
      await markdown(
        join(home, '.claude', 'plugins', 'installed_plugins.json'),
        JSON.stringify({
          version: 2,
          plugins: {
            'trusted@market': [
              {
                scope: 'user',
                installPath: trustedInstall,
                version: '1.0.0',
              },
            ],
            'outside@market': [
              {
                scope: 'user',
                installPath: outsideInstall,
                version: '1.0.0',
              },
            ],
            'escape@market': [
              {
                scope: 'user',
                installPath: escapeLink,
                version: '1.0.0',
              },
            ],
          },
        }),
      );
      await markdown(
        join(home, '.claude', 'settings.json'),
        JSON.stringify({
          enabledPlugins: {
            'trusted@market': true,
            'outside@market': true,
            'escape@market': true,
          },
        }),
      );

      const commands = await discoverNativeSlashCommands({
        harness: 'claude_code',
        homeDir: home,
        adminDir: null,
      });
      const serialized = JSON.stringify(commands);

      expect(commands).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'trusted:trusted-skill',
            description: 'Trusted plugin skill',
          }),
        ]),
      );
      expect(serialized).not.toContain('Outside plugin skill');
      expect(serialized).not.toContain('Escaped plugin skill');
    },
  );

  it('uses Codex .agents roots, $ invocation, and preserves duplicate provenance', async () => {
    const home = await tempHome();
    const workspace = join(home, 'workspace');
    await markdown(
      join(home, '.agents', 'skills', 'deploy', 'SKILL.md'),
      '---\nname: deploy\ndescription: Home deployment skill\n---\nDeploy.',
    );
    await markdown(
      join(home, '.codex', 'skills', 'legacy', 'SKILL.md'),
      '---\nname: legacy\ndescription: Legacy root\n---\nLegacy.',
    );
    await markdown(
      join(home, '.claude', 'skills', 'claude-only', 'SKILL.md'),
      '---\ndescription: Claude only\n---\nClaude.',
    );
    await markdown(
      join(workspace, '.agents', 'skills', 'deploy-folder', 'SKILL.md'),
      '---\nname: deploy\ndescription: >\n  Workspace deployment\n  skill\n---\nDeploy locally.',
    );

    const commands = await discoverNativeSlashCommands({
      harness: 'codex',
      homeDir: home,
      workspaceDir: workspace,
      adminDir: null,
    });

    expect(commands.map((command) => command.name)).toEqual([
      'deploy',
      'deploy',
    ]);
    expect(commands[0]?.description).toBe('Workspace deployment skill');
    expect(commands[0]).toMatchObject({
      template: '$deploy $ARGS',
      source: 'native_skill',
      provider: 'codex',
      provenance: 'workspace',
      invocation: 'dollar',
    });
    expect(commands[1]).toMatchObject({
      description: 'Home deployment skill',
      provenance: 'user',
    });
  });

  it('scans Codex skills from the working directory through repo root and admin scope', async () => {
    const home = await tempHome();
    const repo = join(home, 'repo');
    const workspace = join(repo, 'packages', 'app');
    const admin = join(home, 'etc-codex');
    await mkdir(join(repo, '.git'), { recursive: true });
    await markdown(
      join(workspace, '.agents', 'skills', 'local', 'SKILL.md'),
      '---\nname: local\ndescription: Local\n---\nLocal.',
    );
    await markdown(
      join(repo, 'packages', '.agents', 'skills', 'package', 'SKILL.md'),
      '---\nname: package\ndescription: Package\n---\nPackage.',
    );
    await markdown(
      join(repo, '.agents', 'skills', 'root', 'SKILL.md'),
      '---\nname: root\ndescription: Root\n---\nRoot.',
    );
    await markdown(
      join(admin, 'skills', 'admin', 'SKILL.md'),
      '---\nname: admin\ndescription: Admin\n---\nAdmin.',
    );

    const commands = await discoverNativeSlashCommands({
      harness: 'codex',
      homeDir: join(home, 'empty-home'),
      workspaceDir: workspace,
      adminDir: admin,
    });

    expect(commands.map(({ name, provenance }) => [name, provenance])).toEqual([
      ['local', 'workspace'],
      ['package', 'repository'],
      ['root', 'repository'],
      ['admin', 'admin'],
    ]);
  });

  it.skipIf(process.platform === 'win32')(
    'keeps the duplicated repository workflow skill catalogue in provider parity',
    async () => {
      const home = await tempHome();
      const workspaceDir = fileURLToPath(new URL('../../../', import.meta.url));
      const [codex, claude] = await Promise.all([
        discoverNativeSlashCommands({
          harness: 'codex',
          workspaceDir,
          homeDir: home,
          adminDir: null,
        }),
        discoverNativeSlashCommands({
          harness: 'claude_code',
          workspaceDir,
          homeDir: home,
          adminDir: null,
        }),
      ]);
      const workflowNames = (commands: typeof codex) =>
        commands
          .filter(
            (command) =>
              command.source === 'native_skill' &&
              command.name.startsWith('harness-'),
          )
          .map((command) => command.name)
          .sort();

      expect(workflowNames(codex)).toEqual(workflowNames(claude));
      expect(workflowNames(codex)).toEqual([
        'harness-implement',
        'harness-improve',
        'harness-plan',
        'harness-review',
      ]);
      expect(
        codex.find((command) => command.name === 'harness-plan'),
      ).toMatchObject({
        template: '$harness-plan $ARGS',
        invocation: 'dollar',
      });
      expect(
        claude.find((command) => command.name === 'harness-plan'),
      ).toMatchObject({ template: '/harness-plan $ARGS', invocation: 'slash' });
    },
  );
});
