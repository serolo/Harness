import { resolve } from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const repositoryRoot = resolve(__dirname, '../..');

export default defineConfig({
  root: resolve(__dirname),
  clearScreen: false,
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': resolve(repositoryRoot, 'src/shared'),
      '@renderer': resolve(repositoryRoot, 'src/renderer'),
    },
  },
  css: {
    postcss: repositoryRoot,
  },
  server: {
    host: '127.0.0.1',
    port: 1433,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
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
