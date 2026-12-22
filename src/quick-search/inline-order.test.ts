import { defaultQuickSearchSettings } from './preferences';
import { indexQuickSearch, inlineSearchRows, searchQuickRows } from './search';
import { queryCandidates } from './sources';
import type { SearchRow } from './protocol';

const row = (kind: SearchRow['kind'], title: string, index: number, extra: Partial<SearchRow> = {}): SearchRow => ({
  kind, title, detail: '', index, recent: 1, ...extra,
});
const base = indexQuickSearch([
  row('open', 'example.com', 11, { url: 'https://example.com/' }),
  row('saved', 'example.com', 12, { url: 'https://example.com/' }),
  row('group', 'Work projects', 13, { shortName: 'work' }),
  row('note', 'Any other text', 14, { favorite: true }),
]);

function result(query: string, filter?: 'saved') {
  const candidates = queryCandidates(query, filter, defaultQuickSearchSettings(), true);
  const dynamic = indexQuickSearch(candidates.map((candidate, index) => ({ ...candidate.row, index })));
  return inlineSearchRows(base, dynamic, query, filter).map(entry => entry.row);
}

it('preselects a typed address even when matching open and saved tabs exist', () => {
  expect(result('example.com').slice(0, 3).map(item => item.kind)).toEqual(['address', 'open', 'saved']);
  expect(searchQuickRows(base, 'example.com')[0].row.kind).toBe('open');
});

it('preselects the web for plain text and for a calculation, with the calculator available to select', () => {
  expect(result('other text').slice(0, 2).map(item => item.kind)).toEqual(['web', 'note']);
  expect(result('3+4').slice(0, 2).map(item => item.kind)).toEqual(['web', 'calculator']);
  const dynamic = indexQuickSearch([row('calculator', '7', 20), row('web', '3+4', 21)]);
  expect(searchQuickRows(dynamic, '3+4')[0].row.kind).toBe('calculator');
});

it('prioritizes explicit short names and quick-link queries and leaves a selected filter scoped', () => {
  expect(result('work')[0].kind).toBe('group');
  const dynamic = indexQuickSearch([row('link', 'Site', 20, { extra: 'dd cats' }), row('web', 'dd cats', 21)]);
  expect(inlineSearchRows(base, dynamic, 'dd cats')[0].row.kind).toBe('link');
  expect(result('example.com', 'saved')[0].kind).toBe('saved');
});
