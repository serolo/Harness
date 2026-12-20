/** Never pass an unparsed navigation request to Electron or an external opener. */
export function webUrl(value: string): URL | undefined {
  if (!value || value.length > 4096 || /[\s\\]/u.test(value)) return;
  const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i;
  const absolute = local.test(value) ? `http://${value}` : value;
  if (!/^https?:\/\/[^/]/i.test(absolute)) return;
  try {
    const url = new URL(absolute);
    if (!url.username && !url.password && url.href.length <= 4096) return url;
  } catch {
    // Invalid host, port or URL. Never include the input in an exception.
  }
  return;
}

// Retain short structural slugs. Treat dynamic IDs, encoded values, credentials
// and the segments following common account and invitation routes as parameters.
function safeSlug(value: string): boolean {
  return (
    /^[a-z]{1,16}(?:[-_][a-z]{1,16}){0,3}$/.test(value) &&
    !/(?:token|secret|password|session|private|api[-_]?key|^sk-)/.test(value)
  );
}

export function routePattern(url: URL): string {
  const segments = url.pathname.split('/').slice(1).filter(Boolean);
  const resource =
    /^(?:users?|profiles?|accounts?|customers?|members?|teams?|projects?|orgs?|organizations?|workspaces?|tenants?)$/i;
  // Authentication routes can include several slugs before a one-time code.
  // Once recognized, suppress the entire remaining path, even short words.
  const sensitive =
    /(?:auth|tokens?|secrets?|password|passcode|session|invite|invitation|verify|verification|reset|callback|keys?|activate|magic-link|share)/i;
  const parts: string[] = [];
  for (const segment of segments.slice(0, 8)) {
    const previous = segments[parts.length - 1] ?? '';
    parts.push(safeSlug(segment) && !resource.test(previous) ? segment : ':id');
    if (sensitive.test(segment) || segment.includes('%')) {
      if (parts.length < segments.length) parts.push(':id');
      break;
    }
  }
  return '/' + parts.join('/').slice(0, 100);
}

/** Closed interaction vocabulary. Do not accept labels, form data, arbitrary attributes or text. */
export function interactionStep(
  action: unknown,
  tag: unknown,
  testId: unknown,
  ordinal?: unknown,
): string | undefined {
  if (action !== 'click' && action !== 'change' && action !== 'fill') return;
  if (
    typeof tag !== 'string' ||
    !/^(?:button|a|input|select|textarea|summary|label|option|control)$/.test(
      tag,
    )
  )
    return;
  const target =
    typeof testId === 'string' && testId.length <= 40 && safeSlug(testId)
      ? ` [data-testid="${testId}"]`
      : typeof ordinal === 'number' &&
          Number.isInteger(ordinal) &&
          ordinal > 0 &&
          ordinal <= 500
        ? ' (position ' + ordinal + ')'
        : '';
  const verb =
    action === 'click' ? 'Click' : action === 'fill' ? 'Fill' : 'Change';
  return `${verb} ${tag === 'a' ? 'link' : tag}${target}`;
}
