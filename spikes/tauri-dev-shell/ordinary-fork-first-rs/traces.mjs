// Keep the original Rust Anything recording intact. These supplemental
// traces distinguish delivery boundaries and terminal batches which the
// final SQLite rows intentionally cannot reconstruct.
import { schedules } from './fixtures.mjs';

export function traces() {
  return schedules().map(({ first, mode }) => {
    const second = first === 'ordinary' ? 'child' : 'ordinary';
    const start = (owner) => ({ kind: 'start', owner });
    const text = (owner, delta) => ({ kind: 'text', owner, delta });
    const release = (...owners) => ({ kind: 'release', owners });
    const frames = [
      start(first),
      start(second),
      text(first, 'a'),
      text(second, 'b'),
      text(first, '1'),
      text(second, '2'),
    ];
    const events = [
      [first, [['text', 'a'], ['text', '1'], ['turn_end']]],
      [second, [['text', 'b'], ['text', '2'], ['turn_end']]],
    ];
    const stops = [];
    if (mode === 'stop' || mode === 'force') {
      frames.push(
        { kind: 'interrupt', owner: first, mode },
        release(first),
        start(first),
        text(first, 'resumed'),
        release(first),
        release(second),
      );
      events.push([first, [['text', 'resumed'], ['turn_end']]]);
      stops.push(mode + '-' + first);
    } else if (mode === 'together') {
      frames.push(release(first, second));
    } else if (mode === 'second') {
      frames.push(release(second), release(first));
    } else {
      frames.push(release(first), release(second));
    }
    // Expected ownership is specified independently of frame processing.
    const releases = {
      first: [[first], [second]],
      second: [[second], [first]],
      together: [[first, second]],
      stop: [[first], [first], [second]],
      force: [[first], [first], [second]],
    }[mode];
    return {
      first,
      mode,
      frames,
      expected: {
        events,
        stops,
        releases,
        settlements:
          mode === 'together'
            ? [['ordinary', 'child']]
            : releases.map((batch) => [...batch]),
      },
    };
  });
}
