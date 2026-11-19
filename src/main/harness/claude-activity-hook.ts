// Passive Claude lifecycle hook. This process never emits a decision and always exits zero: the
// activity observer must not authorize, deny, delay, or otherwise alter provider execution.

import { forwardClaudeHookInput } from './claudeActivityObserver';

const MAX_STDIN_BYTES = 64 * 1024;
const authFile = process.argv[2];
let bytes = 0;
const chunks: Buffer[] = [];

process.stdin.on('data', (chunk: Buffer) => {
  bytes += chunk.length;
  if (bytes > MAX_STDIN_BYTES) {
    chunks.length = 0;
    process.stdin.destroy();
    return;
  }
  chunks.push(chunk);
});

process.stdin.on('end', () => {
  if (!authFile || bytes > MAX_STDIN_BYTES) return;
  void forwardClaudeHookInput(
    authFile,
    Buffer.concat(chunks).toString('utf8'),
  ).catch(() => undefined);
});
