import { execa } from 'execa';

/** A shell with live children may be running foreground or background work. */
export async function hasTerminalChildren(
  pid: number,
): Promise<boolean | null> {
  try {
    const options = { timeout: 3_000, maxBuffer: 256_000, windowsHide: true };
    if (process.platform === 'win32') {
      const { stdout } = await execa(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-CimInstance Win32_Process -ErrorAction Stop | Select-Object -ExpandProperty ParentProcessId',
        ],
        options,
      );
      return stdout.split(/\s+/u).some((parent) => parent === String(pid));
    }
    const { stdout } = await execa(
      '/bin/ps',
      ['-ax', '-o', 'ppid=', '-o', 'stat='],
      options,
    );
    return stdout.split('\n').some((line) => {
      const [parent, status] = line.trim().split(/\s+/u);
      return (
        parent === String(pid) && Boolean(status) && !status?.startsWith('Z')
      );
    });
  } catch {
    return null;
  }
}
