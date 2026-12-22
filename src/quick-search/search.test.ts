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
    row('open', 'News', { url: 'https://site.test/', index: 4 }),
    row('saved', 'News research', { url: 'https://site.test/' }),
  ];
  const index = indexQuickSearch(rows);
  expect(searchQuickRows(index, 'news')).toHaveLength(1);
  expect(searchQuickRows(index, 'research')).toMatchObject([{ index: 4, row: { kind: 'open', index: 4, title: 'News research' } }]);
});

it('caps matches in a large library', () => {
  expect(results(Array.from({ length: 3000 }, (_, id) => row('saved', 'Tab ' + id)), 'tab')).toHaveLength(RESULT_LIMIT);
});

it('prioritizes a calculator result, exact short name, same-query choice, and host prefix', () => {
  const index = indexQuickSearch([
    row('open', 'Other', { index: 7, url: 'https://github.com' }),
    row('saved', 'Git', { index: 8 }),
    row('saved', 'Git notes', { index: 9 }),
    row('group', 'Project', { index: 10, shortName: 'git' }),
    row('calculator', '123', { index: 11 }),
  ]);
  expect(searchQuickRows(index, 'git', undefined, 9).map(({ index }) => index)).toEqual([11, 10, 9, 7, 8]);
});

it('shows favourites first, applies filters, and appends fallback rows only to short result lists', () => {
  const index = indexQuickSearch([
    row('group', 'Group'), row('saved', 'Tab', { favorite: true }), row('open', 'Tab open'),
    row('web', 'Search'), row('capture', 'Note'), row('address', 'Address', { label: 'address' }),
  ]);
  expect(searchQuickRows(index, '').map(({ row }) => row.kind)).toEqual(['saved', 'open', 'group']);
  expect(searchQuickRows(index, 'tab', 'saved').map(({ row }) => row.kind)).toEqual(['saved', 'web', 'capture', 'address']);
  expect(searchQuickRows(index, 'missing').map(({ row }) => row.kind)).toEqual(['web', 'capture', 'address']);
});

it('keeps results for different fragments and uses learned frequency and recency', () => {
  const index = indexQuickSearch([
    row('saved', 'Page chapter', { url: 'https://site.test/#chapter' }),
    row('open', 'Page home', { url: 'https://site.test/' }),
    row('group', 'Page links', { usage: { count: 20, last: 100 } }),
  ]);
  expect(searchQuickRows(index, 'page', undefined, undefined, 110).map(({ row }) => row.title))
    .toEqual(['Page links', 'Page home', 'Page chapter']);
});

it('reaches a favourite address by its short name after its live tab has closed', () => {
  const index = indexQuickSearch([row('address', 'Bikes', { favorite: true, shortName: 'bike-shop', url: 'https://bikes.test/' })]);
  expect(searchQuickRows(index, 'bike-shop')[0].row.title).toBe('Bikes');
});

it('counts matches for every filter even beyond the visible result limit', () => {
  const counts = new Map();
  const rows = Array.from({ length: 100 }, () => row('saved', 'Manual'));
  rows.push(row('note', 'Manual'), row('note', 'Other'));
  expect(searchQuickRows(indexQuickSearch(rows), 'man', undefined, undefined, 0, counts)).toHaveLength(RESULT_LIMIT);
  expect([...counts]).toEqual([['saved', 100], ['note', 1]]);
});

it('treats an empty fragment as absent and preserves the order of repeated query values', () => {
  const rows = [
    row('open', 'App', { url: 'https://site.test/?x=2&x=1&z=3' }),
    row('saved', 'App reordered names', { url: 'https://site.test/?z=3&x=2&x=1#' }),
    row('saved', 'App reordered values', { url: 'https://site.test/?z=3&x=1&x=2#' }),
  ];
  expect(results(rows, 'app')).toEqual(['App', 'App reordered values']);
});
