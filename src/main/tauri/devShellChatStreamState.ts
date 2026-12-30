// Private lifecycle decisions used by the Node job and the offline parity probe.
// Terminal decisions are immutable. A delayed Stop only has authority over
// the particular stream captured at dispatch, even if the tab is busy again.
export type StreamPhase =
  | 'reserved'
  | 'running'
  | 'stopping'
  | 'forced'
  | 'timeout'
  | 'completed'
  | 'interrupted'
  | 'error';
export type StreamAction =
  'reserve' | 'begin' | 'stop' | 'force' | 'expire' | 'finish';

export function decideChatStream(
  phase: StreamPhase | null,
  action: StreamAction,
  owner: string,
  target: string,
  occupied: number,
): StreamPhase | null {
  if (!owner || owner !== target) return phase;
  if (phase === null)
    return action === 'reserve' && occupied >= 0 && occupied < 2
      ? 'reserved'
      : null;
  if (phase === 'completed' || phase === 'interrupted' || phase === 'error')
    return phase;
  if (action === 'begin' && phase === 'reserved') return 'running';
  if (action === 'stop' && (phase === 'reserved' || phase === 'running'))
    return 'stopping';
  if (action === 'force') return 'forced';
  if (action === 'expire')
    return phase === 'stopping' || phase === 'forced' ? 'forced' : 'timeout';
  if (action === 'finish') {
    if (phase === 'stopping' || phase === 'forced') return 'interrupted';
    if (phase === 'timeout') return 'error';
    if (phase === 'running') return 'completed';
  }
  return phase;
}
