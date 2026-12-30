// Shared by the launcher and the disposable database validator. The launcher
// itself must never be imported into the sidecar.
export const chatSamples = [
  { prompt: 'Review the design.', fragments: ['The queue ', 'is ready.'] },
  { prompt: 'Check delivery.', fragments: ['Parcel dispatched.'] },
  { prompt: 'Inspect the retry.', fragments: ['Waiting for a reply.'] },
] as const;
