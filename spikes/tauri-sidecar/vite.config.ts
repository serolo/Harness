import { resolve } from 'node:path';

import { defineConfig } from 'vite';

const devHost = process.env.TAURI_DEV_HOST;

export default defineConfig({
  root: resolve(__dirname),
  clearScreen: false,
  server: {
    port: 1430,
    strictPort: true,
    host: devHost || false,
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
    target:
      process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari13',
    minify: !process.env.TAURI_ENV_DEBUG,
    sourcemap: Boolean(process.env.TAURI_ENV_DEBUG),
  },
});
