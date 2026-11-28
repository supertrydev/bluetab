export function getReleaseChangesPath(version: string): string {
  const query = new URLSearchParams({ tab: 'changelog', version });
  return `src/options/index.html#help?${query}`;
}

export function getReleaseChangesVersion(hash: string): string | null {
  const [page, query] = hash.split('?', 2);
  if (page !== '#help') return null;
  const params = new URLSearchParams(query);
  return params.get('tab') === 'changelog' ? params.get('version') : null;
}
