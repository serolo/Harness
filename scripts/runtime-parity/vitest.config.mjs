import { resolve } from 'node:path';
export default {
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@renderer': resolve('src/renderer'),
    },
  },
  test: {
    include: [
      'scripts/runtime-parity/storage.test.ts',
      'src/main/tauri/devShellWorkspace.test.ts',
      'src/main/tauri/devShellCombinedDiff.test.ts',
      'src/main/tauri/devShellProjectFolder.test.ts',
      'src/main/tauri/devShellProjectRegistration.test.ts',
      'src/main/tauri/devShellOrdinaryRegistration.test.ts',
      'src/main/tauri/devShellPty.test.ts',
      'src/main/tauri/devShellOrdinaryChat.test.ts',
      'src/main/tauri/devShellOrdinaryResumeSqlite.test.ts',
    ],
    environment: 'node',
    pool: 'forks',
    maxWorkers: 1,
  },
};
