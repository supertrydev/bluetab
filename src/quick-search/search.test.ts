import type { SearchRow } from './protocol';
import { indexQuickSearch, RESULT_LIMIT, searchQuickRows } from './search';

function row(kind: SearchRow['kind'], title: string, rest: Partial<SearchRow> = {}): SearchRow {
  return { kind, title, recent: 0, detail: '', ...rest };
}

function results(rows: SearchRow[], query: string) {
  return searchQuickRows(indexQuickSearch(rows), query).map(entry => entry.row.title);
}

it('shows recent open tabs followed by recent groups and omits the current tab for an empty query', () => {
  const rows = [
    row('open', 'Older', { recent: 2 }), row('open', 'Current', { current: true, recent: 8 }),
    row('group', 'Older group'), row('open', 'Newer', { recent: 3 }), row('group', 'Newer group', { recent: 9 }),
    row('saved', 'Saved tab'),
  ];
  expect(results(rows, '')).toEqual(['Newer', 'Older', 'Newer group', 'Older group']);
  expect(results(rows, 'Current')).toEqual(['Current']);
});

it('ranks title starts, word starts, other title matches and addresses, with open tabs first at equal rank', () => {
  expect(results([
    row('saved', 'Misc', { url: 'https://site.test/tabs' }), row('saved', 'Untabs'),
    row('saved', 'My tabs'), row('saved', 'Tabs saved'), row('open', 'Tabs open'),
  ], 'tabs')).toEqual(['Tabs open', 'Tabs saved', 'My tabs', 'Untabs', 'Misc']);
});

it('folds Turkish i and accents and finds words across titles and metadata in any order', () => {
  expect(results([
    row('open', 'İstanbul', { url: 'https://local.test/cafe' }),
    row('group', 'İstanbul planning', { extra: 'Café work' }),
    row('project', 'İstanbul Café'),
    row('saved', 'Ankara Café'),
  ], 'cafe ıstanbul')).toEqual(['İstanbul Café', 'İstanbul', 'İstanbul planning']);
});

it('deduplicates an open and saved copy and activates the open tab for a custom saved title', () => {
  const rows = [
    row('open', 'News', { url: 'https://site.test/', tabId: 4 }),
    row('saved', 'News research', { url: 'https://site.test/#section' }),
  ];
  const index = indexQuickSearch(rows);
  expect(searchQuickRows(index, 'news')).toHaveLength(1);
  expect(searchQuickRows(index, 'research')).toMatchObject([{ index: 0, row: { kind: 'open', tabId: 4, title: 'News research' } }]);
});

it('caps matches in a large library', () => {
  expect(results(Array.from({ length: 3000 }, (_, id) => row('saved', 'Tab ' + id)), 'tab')).toHaveLength(RESULT_LIMIT);
});
