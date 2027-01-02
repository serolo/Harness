# HAR-11 local review

## Scope and verdict

Separate post-implementation review against `62aa869a0727f409824f9bbae47daa0b544d96e5`. No blocking acceptance, security or data-integrity regression found. The implementer performed this pass under the single-agent constraint. Independent human review remains outstanding.

## Acceptance and integrity checks

- Traced omitted Setup and the MCP default alias through the same request fingerprint, scope checks, pinned settings and approval. An array containing `default` still selects a saved step. Invalid scalar commands and a readiness port without a named step fail before dispatch.
- Checked the reservation, saved identity, live observer state, terminal result and restart paths. A checkpoint without a confirmed result remains unknown. A client requesting outcome metadata can replay a legacy request without executing it again. Older clients receive their existing fields.
- Compared actual exit, signal, named startup and readiness failures with progress and durable results. The project runner must explicitly confirm success, and all requested steps must pass before reporting readiness. The fixed codes and guidance contain no raw errors or script data.
- Checked that operation access still binds to the originating client, observe scope and current project membership. No new renderer capability, storage migration, remote stop or provider access was introduced.

## Named security gate

**Process execution and Git/filesystem on user workspaces** require named human security review under the repository’s two-reviewer rule. Review the lifecycle callback and signal handling in `src/main/workspace/index.ts` and `setup.ts`, the control adapter, and the grant-bound outcome and replay paths. No human approval is claimed.

## Nonblocking suggestions

None.
