import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  clearScreen: false,
  root: resolve(__dirname),
  server: { port: 1431, strictPort: true },
});
