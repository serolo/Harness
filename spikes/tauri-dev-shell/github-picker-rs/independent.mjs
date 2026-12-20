import { deepStrictEqual, strictEqual } from 'node:assert';
import { pulls, issues } from './fixtures.mjs';
export async function verifyClient(GithubClient, sample, replay) {
  let calls = 0;
  const { prs, rows } = sample;
  const client = new GithubClient(
    {
      async request(route, params) {
        calls++;
        strictEqual(
          route,
          'GET /repos/{owner}/{repo}/' + (prs ? 'pulls' : 'issues'),
        );
        strictEqual(params.state, 'open');
        strictEqual(params.per_page, 100);
        return { status: 200, data: rows, headers: {} };
      },
      async graphql() {
        throw new Error();
      },
    },
    { owner: 'fixture', name: 'sample' },
  );
  const actual = prs ? await client.listPrs() : await client.listIssues();
  strictEqual(calls, 1);
  deepStrictEqual(
    JSON.parse(replay(JSON.stringify(sample)))[0],
    JSON.parse(JSON.stringify(actual)),
  );
}

export function compareIndependent(oracle, native) {
  const cases = [
    [true, [...pulls].reverse(), '#0012', [12]],
    [true, pulls, ' MAPLE', [12]],
    [false, issues, '2', [21, 214]],
    [false, issues, 'offline', []],
    [true, pulls, '#1', []],
  ];
  for (const [prs, rows, filter, expected] of cases) {
    const arg = JSON.stringify({ prs, rows, filter });
    const output = oracle(arg);
    deepStrictEqual(
      JSON.parse(output)[1].map((row) => row.number),
      expected,
    );
    strictEqual(native(arg), output);
  }
  // Rust Anything perturbs integral JSON values using decimal notation.
  const wire = JSON.stringify({ prs: true, rows: pulls, filter: '#12' });
  const aliases = ['12.0', '12e0', '1.2e1'];
  for (const value of aliases) {
    const encoded = wire.replace('"number":12,', '"number":' + value + ',');
    strictEqual(oracle(encoded), oracle(wire));
    strictEqual(native(encoded), oracle(wire));
  }
  const bad = [
    '',
    '[]',
    '{',
    '{}',
    'null',
    'x'.repeat(4097),
    ...[
      { prs: 1 },
      { filter: null },
      { rows: null },
      { extra: true },
      { rows: [null] },
      { rows: [{}] },
      ...[0, -1, 2147483648, 1.25].map((number) => ({
        rows: [{ ...pulls[0], number }],
      })),
    ].map((obj) =>
      JSON.stringify({ prs: true, rows: pulls, filter: '', ...obj }),
    ),
  ];
  for (const arg of bad) {
    strictEqual(oracle(arg), '');
    strictEqual(native(arg), '');
  }
  return { independent: cases.length + aliases.length, rejected: bad.length };
}
