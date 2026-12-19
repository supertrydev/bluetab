import { normalizeUrl } from '@/utils/normalize';
import { normalizeForSearch } from '@/utils/search-text';
import type { SearchRow } from './protocol';

export const RESULT_LIMIT = 30;

export function indexQuickSearch(rows: SearchRow[]) {
  const openByAddress = new Map<string, { row: SearchRow; index: number }>();
  rows.forEach((row, index) => {
    if (row.kind !== 'open' || !row.url) return;
    const key = normalizeUrl(row.url);
    const previous = openByAddress.get(key);
    if (!previous || row.recent > previous.row.recent) openByAddress.set(key, { row, index });
  });
  return rows.map((row, index) => ({
    row, index,
    title: normalizeForSearch(row.title),
    other: normalizeForSearch(row.url ?? row.extra ?? ''),
    open: row.kind === 'saved' && row.url ? openByAddress.get(normalizeUrl(row.url)) : undefined,
  }));
}

type SearchIndex = ReturnType<typeof indexQuickSearch>;

export function searchQuickRows(index: SearchIndex, query: string) {
  const words = normalizeForSearch(query).split(' ').filter(Boolean);
  if (!words.length) {
    return (['open', 'group'] as const).flatMap(kind => index
      .filter(entry => entry.row.kind === kind && !entry.row.current)
      .sort((a, b) => b.row.recent - a.row.recent)
      .slice(0, 6));
  }

  const matches = index.flatMap(entry => {
    let rank = 0;
    for (const word of words) {
      const start = entry.title.indexOf(word);
      if (start === 0) continue;
      if (start >= 0) {
        let at = start;
        while (at > 0 && /[\p{L}\p{N}]/u.test(entry.title[at - 1])) at = entry.title.indexOf(word, at + 1);
        rank += at > 0 ? 1 : 2;
      } else if (entry.other.includes(word)) rank += 3;
      else return [];
    }
    return [{ ...entry, rank }];
  }).sort((a, b) => a.rank - b.rank
    || Number(b.row.kind === 'open' || Boolean(b.open)) - Number(a.row.kind === 'open' || Boolean(a.open))
    || b.row.recent - a.row.recent);
  const results = [];
  const used = new Set<number>();
  for (const entry of matches) {
    const target = entry.open ?? entry;
    if (used.has(target.index)) continue;
    used.add(target.index);
    results.push(entry.open ? {
      ...entry, index: target.index, row: { ...target.row, title: entry.row.title },
    } : entry);
    if (results.length === RESULT_LIMIT) break;
  }
  return results;
}
