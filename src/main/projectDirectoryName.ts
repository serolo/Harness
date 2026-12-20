// Pure managed-project directory naming. Kept outside paths.ts so read-only
// database repositories remain importable by the Electron-free Node sidecar.

/** Convert a display name into a safe, readable managed-project directory base. */
export function projectDirectoryBaseName(name: string): string {
  const normalized = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 63)
    .replace(/-+$/g, '');
  return normalized || 'project';
}

/** Allocate a case-insensitively unique name without exceeding 63 characters. */
export function allocateProjectDirectoryName(
  projectName: string,
  existing: Iterable<string>,
): string {
  const taken = new Set(
    [...existing].map((name) => name.normalize('NFKC').toLowerCase()),
  );
  const base = projectDirectoryBaseName(projectName);
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const tail = `-${suffix}`;
    const candidate = `${base.slice(0, 63 - tail.length).replace(/-+$/g, '')}${tail}`;
    if (!taken.has(candidate)) return candidate;
  }
}
