import { homedir } from 'node:os';
import { isAbsolute } from 'node:path';
import { execa } from 'execa';
import { childProcessEnv } from '../process/childEnv';
import { defaultTerminalShell } from '../process/platform';

/**
 * Finder launches have a minimal PATH. Read only PATH from an interactive login
 * shell, before applying project variables. Keep setup itself non-interactive.
 */
export async function setupEnv(
  configured: Record<string, string>,
  platform: NodeJS.Platform = process.platform,
): Promise<Record<string, string>> {
  if (platform !== 'darwin' || configured.PATH !== undefined) return configured;
  const shell = defaultTerminalShell(platform);
  if (!isAbsolute(shell)) return configured;
  try {
    // Probe from home, never inside a checkout. The NUL separates startup
    // chatter from the final printenv output, including banners without a newline.
    const { stdout } = await execa(
      shell,
      ['-ilc', String.raw`/usr/bin/printf '\0'; exec /usr/bin/printenv PATH`],
      {
        cwd: homedir(),
        env: childProcessEnv(),
        extendEnv: false,
        stdin: 'ignore',
        stderr: 'ignore',
        timeout: 5000,
        forceKillAfterDelay: 500,
        maxBuffer: 128 * 1024,
      },
    );
    const marker = stdout.lastIndexOf('\0');
    if (marker === -1) return configured;
    const path = stdout.slice(marker + 1);
    if (/[\r\n]/.test(path)) return configured;
    const directories = path.split(':').filter(isAbsolute);
    if (directories.length)
      return { ...configured, PATH: directories.join(':') };
  } catch {
    // A missing shell or broken profile must not prevent ordinary setup.
  }
  return configured;
}
