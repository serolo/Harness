import { isBuiltin } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const source = fileURLToPath(new URL('../', import.meta.url));

export async function bundleOwnershipEntry(entry, output) {
  await bundleProofEntry(
    join(source, 'spikes/tauri-promotion/ownership', entry),
    output,
  );
}

export async function bundleLegacyCredentialEntry(output) {
  await bundleProofEntry(
    join(source, 'spikes/tauri-promotion/credential-proof/electron-main.ts'),
    output,
  );
}

async function bundleProofEntry(entry, output) {
  await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@shared': join(source, 'src/shared') } },
    build: {
      target: 'node22',
      outDir: dirname(output),
      emptyOutDir: false,
      copyPublicDir: false,
      minify: false,
      lib: {
        entry,
        formats: ['es'],
        fileName: () => basename(output),
      },
      rollupOptions: {
        external: (id) =>
          isBuiltin(id) || id === 'electron' || id === 'better-sqlite3',
        output: { inlineDynamicImports: true },
      },
    },
  });
}
