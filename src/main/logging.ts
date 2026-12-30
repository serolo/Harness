// Match the content-free fallback used by the sidecar bundler.
export const logger = Object.freeze({
  debug(_message: string) {
    // Never emit provider data to stdout, which carries the sidecar protocol.
  },
});
