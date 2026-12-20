import { resolve } from 'node:path';

import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  root: resolve(__dirname),
  server: { port: 1432, strictPort: true },
});
