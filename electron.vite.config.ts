import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

// Three build targets: main (Node), preload (bridge), renderer (React).
// externalizeDepsPlugin keeps native/Node modules (better-sqlite3, node-pty, …)
// out of the main/preload bundles so they load from node_modules at runtime
// against the rebuilt Electron ABI (see `npm run rebuild`).
export default defineConfig({
  main: {
    define: {
      __HARNESS_POSTHOG_TOKEN__: JSON.stringify(
        process.env.HARNESS_POSTHOG_TOKEN ?? '',
      ),
      __HARNESS_POSTHOG_HOST__: JSON.stringify(
        process.env.HARNESS_POSTHOG_HOST ?? 'https://us.i.posthog.com',
      ),
      __HARNESS_SENTRY_DSN__: JSON.stringify(
        process.env.HARNESS_SENTRY_DSN ?? '',
      ),
    },
    plugins: [externalizeDepsPlugin()],
    build: {
      sourcemap: 'hidden',
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'mcp-stdio': resolve(__dirname, 'src/main/meta-harness/mcp-stdio.ts'),
          'knowledge-mcp': resolve(__dirname, 'src/main/knowledge-mcp.ts'),
          'browser-mcp': resolve(__dirname, 'src/main/browser-mcp.ts'),
          'question-mcp': resolve(__dirname, 'src/main/question-mcp.ts'),
          'progress-mcp': resolve(__dirname, 'src/main/progress-mcp.ts'),
          'delegation-mcp': resolve(__dirname, 'src/main/delegation-mcp.ts'),
          'delegation-hook': resolve(__dirname, 'src/main/delegation/hook.ts'),
          'claude-activity-hook': resolve(
            __dirname,
            'src/main/harness/claude-activity-hook.ts',
          ),
          'mcp-launcher': resolve(__dirname, 'src/main/mcp-launcher.ts'),
          'pty-command-launcher': resolve(
            __dirname,
            'src/main/pty-command-launcher.ts',
          ),
          'read-model-sidecar': resolve(
            __dirname,
            'src/main/tauri/readModelSidecar.ts',
          ),
          'dev-shell-sidecar': resolve(
            __dirname,
            'src/main/tauri/devShellSidecar.ts',
          ),
        },
      },
    },
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared'),
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      sourcemap: 'hidden',
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          browser: resolve(__dirname, 'src/preload/browser.ts'),
        },
        // A sandboxed preload (`sandbox: true`) is loaded by Electron as
        // CommonJS. Because package.json sets `"type": "module"`, a `.js`/`.mjs`
        // preload would be treated as ESM and fail with "Cannot use import
        // statement outside a module". Emit CJS with a `.cjs` extension so it is
        // unambiguously CommonJS regardless of the package type.
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
    },
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared'),
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared'),
        '@renderer': resolve(__dirname, 'src/renderer'),
      },
    },
    build: {
      sourcemap: 'hidden',
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/renderer/index.html') },
      },
    },
  },
});
