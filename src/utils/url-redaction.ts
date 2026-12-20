/** URL policies at outbound boundaries. MCP snapshots omit all fragments and
 * redact sensitive query values. User-initiated sharing keeps navigation
 * fragments unless they contain a sensitive parameter.
 */

/**
 * Match any of the canonical sensitive words with any prefix/suffix
 * around them. The `i` flag handles case-insensitivity for the simple
 * lowercase / UPPERCASE / snake_case forms; for camelCase (e.g.
 * `AccessToken`, `apiKey`), the literal canonical word still appears
 * inside the key (matched substring), so a non-anchored regex catches
 * those too. Anchoring the alternation ONLY at word boundaries would
 * miss `AccessToken` (no `_` between `Access` and `Token`).
 *
 * The non-anchored design is acceptable because the sensitive word
 * list is curated and unlikely to false-positive on user content
 * (param NAMES are not user content; they are author/dev choices).
 */
const SENSITIVE_PARAM_REGEX =
  /(token|session|key|password|passwd|pwd|auth|code|secret|credential|bearer|csrf|xsrf|apikey|api_key|access_token|refresh_token|id_token|session_id|sid|jwt|oauth|signature)/i;

/**
 * Strip the values of sensitive query parameters from a URL.
 *
 * @param rawUrl - The URL to redact
 * @returns The URL with sensitive param values replaced by `[REDACTED]`,
 *          or the input unchanged if it cannot be parsed as a URL.
 */
export function redactSensitiveParams(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    url.hash = '';
    const params = url.searchParams;
    // Collect first to avoid mutating the iterator.
    const toRedact: string[] = [];
    for (const key of params.keys()) {
      if (SENSITIVE_PARAM_REGEX.test(key)) {
        toRedact.push(key);
      }
    }
    if (toRedact.length === 0) return url.toString();
    for (const key of toRedact) {
      params.set(key, '[REDACTED]');
    }
    return url.toString();
  } catch {
    return rawUrl;
  }
}

export function stripUrlFragment(url: string): string {
  return url.split('#', 1)[0];
}

/** Preserve the exact outbound address unless a fragment parameter carries a secret. */
export function redactSharedUrl(url: string): string;
export function redactSharedUrl(url: string | undefined): string | undefined;
export function redactSharedUrl(url: string | undefined): string | undefined {
  if (!url) return url;
  const hash = url.indexOf('#');
  if (hash < 0) return url;
  const fragment = url.slice(hash + 1);
  const query = fragment.indexOf('?');
  const params = query < 0 || !fragment.startsWith('/')
    ? fragment
    : fragment.slice(query + 1);
  for (const field of params.split(/[?&;]/)) {
    if (!field.includes('=')) continue;
    for (const name of new URLSearchParams(field).keys()) {
      if (SENSITIVE_PARAM_REGEX.test(name)) return url.slice(0, hash);
    }
  }
  return url;
}

/** Link captures sometimes use the address as their display title. */
export function redactTabAddress<T extends { url?: string; title?: string }>(
  tab: T,
  redact: (url: string) => string = redactSharedUrl,
): T {
  if (!tab.url) return tab;
  const url = redact(tab.url);
  return { ...tab, url, title: tab.title === tab.url ? url : tab.title };
}
