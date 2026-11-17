# Native slash catalogue

- Provider-native discovery must mirror each provider rather than inventing one shared convention.
  Claude direct commands/skills remain under `.claude/commands` and `.claude/skills` and use
  `/name`; installed Claude plugins come only from validated active `installPath` entries in
  `.claude/plugins/installed_plugins.json` that are effectively enabled by Claude's settings
  precedence, never by scanning caches or marketplace checkouts. Plugin skills and commands keep
  their manifest namespace (`/plugin:skill`), and canonical install/component paths stay confined
  to Claude's plugin storage. In linked Git worktrees, resolve Claude project settings and
  project/local plugin scope through the main checkout's bounded `.git`/`commondir` metadata.
  Codex skills come from `.agents/skills` along the working-directory-to-repository-root chain,
  `$HOME/.agents/skills`, and `/etc/codex/skills`, and use `$name` for explicit invocation.
- Claude provider-bundled skills have no `SKILL.md` on disk. Maintain a small explicit catalogue for
  canonical bundled skills that work through non-interactive turns, mark them as provider-native,
  and pass their slash invocation through unchanged. Do not list conditional interactive commands
  that Harness cannot execute faithfully.
- Never expose absolute native-skill paths to the renderer. `SlashCommand` carries only bounded
  provider/source/scope provenance labels.
- Preserve same-name entries from different sources and scopes. The composer must show provenance
  and retain the exact selected entry so a configured prompt cannot silently hide or impersonate a
  provider skill.
- Coalesce repeated native catalogue copies only when name, source, provider, and scope all match;
  registry duplicates must not create duplicate composer rows.
- Carry provider-authored `argument-hint` metadata as bounded display guidance. Show it after skill
  selection without inserting it into composer input or sending it to the provider.
- Keep the duplicated `.agents/skills` and `.claude/skills` Harness workflow catalogues in name
  parity; provider-specific instruction and invocation differences are intentional.
