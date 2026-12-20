import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const digest = (text) => createHash('sha256').update(text).digest('hex');
const client = read('../../../src/main/integrations/github/client.ts');
const picker = read('../../../src/renderer/features/sidebar/githubPicker.ts');
if (
  digest(client) !==
    '49165209af53fd73836616161231057b8b8a397139abcdc6ddf371df2f3868a9' ||
  digest(picker) !==
    '50213c5f653ed0a4d897f4d2520f34bab1a531c888df7d8d7587784ea81593ac'
)
  throw new Error('Unexpected picker reference digest');

// Only the return expressions are synchronous. The runner checks them against
// both unmodified async client methods on every recording with a fake transport.
function projection(method) {
  const start = client.indexOf('  async ' + method + '()');
  const body = client.indexOf('    return data', start);
  const end = client.indexOf('\n  }', start);
  if (start < 0 || body <= start || body >= end)
    throw new Error('Invalid client projection');
  return client.slice(body, end);
}

export function replaySource() {
  const adapter = read('replay.ts');
  const declarations = adapter.slice(
    adapter.indexOf('declare function project'),
    adapter.indexOf('function validRow'),
  );
  const body = picker
    .slice(picker.indexOf('export function matchesFilter'))
    .replaceAll('export function', 'function');
  const implementation =
    body +
    '\nfunction project(prs:boolean,data:Row[]){\nif(prs){\n' +
    projection('listPrs') +
    '\n}\n' +
    projection('listIssues') +
    '\n}\n';
  return adapter.replace(declarations, () => implementation);
}

const compile = (source) =>
  transformSync(source, { loader: 'ts', format: 'esm', logLevel: 'silent' })
    .code;
export const replayModule = () => compile(replaySource());
export async function loadReplay() {
  const module = await import(
    /* @vite-ignore */ 'data:text/javascript;base64,' +
      Buffer.from(replayModule()).toString('base64')
  );
  return module.replay;
}

// The logger and error class depend on Electron. The offline oracle imports
// neither. Only successful mock calls are admissible, so exceptions fail it.
export function clientModule() {
  const code = compile(
    client
      .replace(
        "import { AppError } from '../../error';",
        'const AppError = Error;',
      )
      .replace(
        "import { logger } from '../../logging';",
        'const logger = { debug: () => { throw Error() } };',
      ),
  );
  if (/^import /m.test(code)) throw new Error('Unexpected client dependency');
  return code;
}
