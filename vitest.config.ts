import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
    },
  },
  test: {
    include: [
      'src/shared/**/*.test.ts',
      'scripts/dev.test.ts',
      'apps/local/src/**/*.test.tsx',
    ],
    environment: 'jsdom',
    pool: 'forks',
    maxWorkers: 1,
  },
});
