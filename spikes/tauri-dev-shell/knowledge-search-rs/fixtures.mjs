// Raw synthetic WikiPages only. Prepare both suites with the actual Node helpers.
// These cases are independent of the fixture app's page manifest.
function page(path, body, metadata = {}) {
  return {
    id: path.slice(0, -3),
    path,
    title: 'Note',
    type: 'Note',
    status: 'canonical',
    tags: [],
    content: body,
    body,
    frontmatter: {},
    ...metadata,
  };
}

function sample(query, pages, limit = 12) {
  return { query, pages, limit };
}

const queue = [
  page('z.md', 'Queue\n\tqueue'),
  page('c.md', 'Retry a queue'),
  page('a.md', 'Queued jobs', { tags: ['retry'] }),
  page('b.md', 'Retry only'),
];

const equalPaths = [
  page('é.md', 'cache first'),
  page('e\u0301.md', 'cache second'),
];

export const examples = [
  sample('', queue),
  sample('x the WHY and about 7', queue),
  sample('absent', queue),
  sample('queue', []),
  sample('RETRY Queue queue', queue),
  sample('retry queue queue', [...queue].reverse(), 1),
  sample('QUEUE retry', queue, 100),
  sample('cache', equalPaths),
  sample('cache', [...equalPaths].reverse(), 1),
  sample(
    'titleword pathword summaryword tagword triggerword patternword sourceword bodyword',
    [
      page('pathword.md', 'Bodyword', {
        title: 'Titleword',
        description: 'Summaryword',
        tags: ['Tagword'],
        appliesWhen: ['Triggerword'],
        globs: ['**/Patternword.*'],
        source: ['Sourceword'],
      }),
    ],
  ),
  sample('CAFÉ naïve ﬁle E\u0301lan', [
    page('a.md', 'Café\u00a0NAÏVE\r\n\tﬁle'),
    page('b.md', 'CAFE\u0301 naïve e\u0301lan'),
  ]),
  sample('fast_01', [page('a.md', 'slow fast-01'), page('b.md', 'FAST_01')]),
  sample('last', [page('a.md', 'last', { description: 'x'.repeat(150) })]),
  sample('late early', [
    page('a.md', ' '.repeat(100) + 'early ' + 'y'.repeat(300) + 'late'),
  ]),
  // The match starts at 68 + 4 + 7 + 2 = 81, so the snippet starts on the low surrogate.
  sample('hit', [page('x.md', '😀hit', { title: 'x'.repeat(68) })]),
  sample('hit', [page('x.md', 'a'.repeat(239) + '😀', { title: 'hit' })]),
  sample('go '.repeat(170) + 'go', [page('a.md', 'go')]),
  sample('mİ'.repeat(256), [page('a.md', 'minute')]),
  sample(
    'needle',
    Array.from({ length: 32 }, (_, n) =>
      page(
        'note-' + (31 - n).toString().padStart(2, '0') + '.md',
        'needle ' + n,
      ),
    ),
    31,
  ),
];

// Disjoint from the recording. Vary offsets around the clamp and both slice
// boundaries, candidate order, duplicate weight, missing words and truncation.
export const heldOut = Array.from({ length: 32 }, (_, n) => {
  const pages = [
    page('left.md', '⚙️'.repeat(n) + '🌱sprout \t leaf'.repeat(18), {
      description: 'd'.repeat(62 + (n % 9)),
    }),
    page('right.md', 'β'.repeat(210 + n) + '🍂 leaf', { source: ['sprout'] }),
    page('north.md', 'leaf '.repeat(n + 1)),
    page('south.md', 'offshoot', { globs: ['**/sprout.*'] }),
  ];
  const offset = n % pages.length;
  const order = [...pages.slice(offset), ...pages.slice(0, offset)];
  return sample(
    n % 2 ? 'leaf LEAF sprout' : 'sprout leaf sprout winter',
    n % 3 ? order : order.reverse(),
    1 + (n % 5),
  );
});
