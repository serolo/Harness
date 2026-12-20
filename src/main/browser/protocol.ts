// Keep browser payloads out of provider transcript projections. The prefix also
// identifies results when a provider drops or reorders tool call correlations.
export const BROWSER_SERVER = 'harness-browser';
export const BROWSER_RESULT_PREFIX = '[Harness browser] ';

export function isBrowserTool(name: string): boolean {
  return (
    name.startsWith(`mcp__${BROWSER_SERVER}__`) ||
    name.startsWith(`${BROWSER_SERVER}.`) ||
    name.startsWith('mcp__claude-in-chrome__') ||
    name.startsWith('claude-in-chrome.')
  );
}
