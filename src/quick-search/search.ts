import { normalizeUrl } from '@/utils/normalize';
import { normalizeForSearch } from '@/utils/search-text';
import { FILTERS, type Filter } from './query';
import type { SearchKind, SearchRow } from './protocol';

export const RESULT_LIMIT = 30;
const FALLBACK_LIMIT = 5;
const DAY = 86_400_000;

function hostname(address: string | undefined): string {
  try { return new URL(address ?? '').hostname.replace(/^www\./, ''); } catch { return ''; }
}

export function indexQuickSearch(rows: SearchRow[]) {
  let openByAddress: Map<string, { row: SearchRow; index: number }> | undefined;
  function findOpen(url: string) {
    if (!openByAddress) {
      openByAddress = new Map();
      rows.forEach((row, index) => {
        if (row.kind !== 'open' || !row.url) return;
        const key = normalizeUrl(row.url);
        const previous = openByAddress!.get(key);
        if (!previous || row.recent > previous.row.recent) openByAddress!.set(key, { row, index: row.index ?? index });
      });
    }
    return openByAddress.get(normalizeUrl(url));
  }
  return rows.map((row, position) => ({
    row, index: row.index ?? position,
    searchable: undefined as {
      title: string; other: string; host: string; alias: string; open?: { row: SearchRow; index: number };
    } | undefined,
    read() {
      return this.searchable ??= {
        title: normalizeForSearch(row.title),
        other: normalizeForSearch([row.url, row.extra, row.detail, row.shortName].filter(Boolean).join(' ')),
        host: normalizeForSearch(hostname(row.url)),
        alias: normalizeForSearch(row.shortName ?? ''),
        open: row.kind === 'saved' && row.url ? findOpen(row.url) : undefined,
      };
    },
  }));
}

type SearchIndex = ReturnType<typeof indexQuickSearch>;
export const isFallback = (row: SearchRow) => row.kind === 'web' || row.kind === 'capture'
  || row.kind === 'address' && row.label === 'address';

function usage(row: SearchRow, now: number): number {
  if (!row.usage) return 0;
  return Math.log2(1 + row.usage.count) * 0.33 + 2 / (1 + Math.max(0, now - row.usage.last) / DAY);
}

export function searchQuickRows(index: SearchIndex, query: string, filter?: Filter, lastIndex?: number, now = Date.now(),
  counts?: Map<SearchKind, number>, inline = false) {
  const normalized = normalizeForSearch(query);
  const words = normalized.split(' ').filter(Boolean);
  const kinds: readonly SearchKind[] | undefined = filter && FILTERS[filter];
  const available = kinds ? index.filter(entry => kinds.includes(entry.row.kind)) : index;
  if (!words.length) {
    const favorites = available.filter(entry => entry.row.favorite)
      .sort((a, b) => usage(b.row, now) - usage(a.row, now) || b.row.recent - a.row.recent)
      .slice(0, RESULT_LIMIT);
    if (filter) {
      return [...favorites, ...available.filter(entry => !entry.row.favorite).sort((a, b) => b.row.recent - a.row.recent)]
        .slice(0, RESULT_LIMIT);
    }
    const seen = new Set(favorites.flatMap(({ row }) => row.kind === 'open' && row.url ? [row.url] : []));
    return [...favorites, ...(['open', 'group'] as const).flatMap(kind => available
      .filter(entry => entry.row.kind === kind && !entry.row.current && !entry.row.favorite
        && !(kind === 'open' && entry.row.url && seen.has(entry.row.url)))
      .sort((a, b) => b.row.recent - a.row.recent)
      .slice(0, 6))].slice(0, RESULT_LIMIT);
  }

  const matches = available.flatMap(entry => {
    if (isFallback(entry.row)) return [];
    if (entry.row.kind === 'calculator') return [{ ...entry, rank: -300, open: undefined }];
    const { alias, host, title, other, open } = entry.read();
    if (alias === normalized) return [{ ...entry, rank: -200, open }];
    if (entry.index === lastIndex) return [{ ...entry, rank: -100, open }];
    if (entry.row.kind === 'link' && entry.row.extra === query && /\s/.test(query)) return [{ ...entry, rank: -150, open }];
    if (words.length === 1 && host.startsWith(words[0])) return [{ ...entry, rank: -3 - usage(entry.row, now), open }];
    let rank = 0;
    for (const word of words) {
      const start = title.indexOf(word);
      if (start === 0) continue;
      if (start >= 0) {
        let at = start;
        while (at > 0 && /[\p{L}\p{N}]/u.test(title[at - 1])) at = title.indexOf(word, at + 1);
        rank += at > 0 ? 1 : 2;
      } else if (other.includes(word)) rank += 3;
      else return [];
    }
    return [{ ...entry, rank: rank - usage(entry.row, now), open }];
  }).sort((a, b) => a.rank - b.rank
    || Number(b.row.kind === 'open' || Boolean(b.open)) - Number(a.row.kind === 'open' || Boolean(a.open))
    || b.row.recent - a.row.recent);
  // Count before truncation and open-tab substitution, as a scoped search would.
  if (counts) for (const { row } of matches) counts.set(row.kind, (counts.get(row.kind) ?? 0) + 1);
  const results: SearchIndex = [];
  const used = new Set<number>();
  for (const entry of matches) {
    const target = (!inline && !filter && !entry.row.shortName && !entry.row.favorite && entry.index !== lastIndex && entry.open) || entry;
    if (used.has(target.index)) continue;
    used.add(target.index);
    results.push(target !== entry ? {
      ...entry, index: target.index, row: { ...target.row, title: entry.row.title },
    } : entry);
    if (results.length === RESULT_LIMIT) break;
  }
  if (results.length < FALLBACK_LIMIT) results.push(...index.filter(entry => isFallback(entry.row)));
  return results;
}

/** An unqualified Enter follows the same address-or-search rule as the address bar. */
export function inlineSearchRows(base: SearchIndex, dynamic: SearchIndex, query: string, filter?: Filter, lastIndex?: number) {
  const matches = searchQuickRows([...base, ...dynamic], query, filter, lastIndex, Date.now(), undefined, true);
  const normalized = normalizeForSearch(query);
  const explicit = matches.find(entry => entry.row.kind === 'link' && entry.row.extra === query && /\s/.test(query))
    ?? matches.find(entry => normalized && entry.read().alias === normalized);
  const address = dynamic.find(entry => entry.row.kind === 'address');
  const web = dynamic.find(entry => entry.row.kind === 'web');
  const first = !filter && query ? explicit ?? address ?? web : undefined;
  const rows = [...new Set([...matches, ...(address ? [address] : []), ...(web ? [web] : [])])];
  return first ? [first, ...rows.filter(entry => entry.index !== first.index)] : rows;
}
