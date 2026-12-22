import { normalizeForSearch } from '@/utils/search-text';

export const ORDER_LIMIT = 200;
export const quickQueryKey = (text: string) => normalizeForSearch(text).trim().slice(0, 120);

export interface SearchOrder {
  rows: { key: string; count: number; last: number }[];
  queries: { text: string; key: string }[];
}

export const EMPTY_ORDER: SearchOrder = { rows: [], queries: [] };

export function learnChoice(current: SearchOrder, key: string, text: string, now: number): SearchOrder {
  const previous = current.rows.find(row => row.key === key);
  const query = quickQueryKey(text);
  return {
    rows: [{ key, last: now, count: Math.min((previous?.count ?? 0) + 1, 1000) },
      ...current.rows.filter(row => row.key !== key)].slice(0, ORDER_LIMIT),
    queries: query
      ? [{ text: query, key }, ...current.queries.filter(entry => entry.text !== query)].slice(0, ORDER_LIMIT)
      : current.queries,
  };
}
