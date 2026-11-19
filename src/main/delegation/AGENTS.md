# Worker delegation security boundary

- Electron main is the only authority allowed to read workspace files, spawn Gemini/Kimi, write a
  generated target, persist evidence, or cancel work. `delegation-mcp.ts` is transport-only.
- Every broker capability is run-scoped, authenticated by a random token, stored outside the
  workspace with mode `0600`, revoked on every terminal path, and serialized to one invocation at a
  time per turn. Never persist or render tokens, prompts, source bodies, generated code, or stderr.
- Provider subprocesses use discrete argument arrays with `shell: false` and private temporary
  working directories. Gemini receives content over stdin; Kimi receives it only as an ACP embedded
  resource and must never be offered filesystem or terminal capabilities. Kimi runs with private
  HOME/XDG/config directories and only the documented in-memory `KIMI_MODEL_*` provider channel;
  ambient profile-only authentication is intentionally unavailable.
- Workspace reads are no-follow, bounded, UTF-8 regular files confined by realpath. Keep the secret,
  `.git`, symlink, binary, per-file, combined-payload, and private-key checks together; a hook decision
  is never a substitute for broker validation.
- Generated writes affect exactly one validated new target. V1 rejects every existing target. Final
  publication runs in a short-lived process whose current directory pins the validated
  parent inode; it creates a same-directory exclusive temporary file and publishes with an atomic
  no-replace link. A separately pinned cleanup guard survives forced writer termination. Do not move
  this back to main-process path operations. Windows rejects `code_write` before provider egress
  until the same namespace guarantee has platform-specific evidence.
- Claude enforcement is a temporary per-turn `PreToolUse` overlay. Hook errors and broker failures
  deliberately restore the direct coordinator path and must emit visible fallback evidence. Codex
  routing remains instruction-driven until its adapter has an equivalent synchronous hook.
- Worker OTEL spans inherit their parent explicitly from the active durable turn ID across the local
  socket callback. Only the content-free evidence fields and normalized fallback category may reach
  the span; worker input/output, paths, source, generated code, stderr, and free-form fallback text
  remain excluded. Span failures must never change invocation or fallback behavior.
- Worker activity uses the broker-owned invocation id from acceptance through completed, failed, or
  cancelled evidence. Emit only the fixed Agents lifecycle label plus provider/model identity;
  prompts, source, generated output, paths, targets, stderr, and fallback detail remain excluded.
  Activity delivery is best-effort and may never change worker execution or fallback behavior.
