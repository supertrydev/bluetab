import { defaultQuickSearchSettings, quickLinkErrors, readReference, referenceKey, validateQuickSearchSettings } from './preferences';

it('preserves edited and removed defaults, references and source settings', () => {
  const defaults = defaultQuickSearchSettings();
  const valid = { ...defaults, links: [defaults.links[0]], history: true, references: [
    { key: referenceKey('project', 'id:1'), title: 'Project', favorite: true, shortName: 'p1' },
  ] };
  expect(validateQuickSearchSettings(valid)).toEqual(valid);
  expect(readReference(valid.references[0].key)).toEqual(['project', 'id:1']);
  expect(defaultQuickSearchSettings()).toMatchObject({ bookmarks: false, history: false });
});

it('rejects duplicate aliases, unsafe URLs and malformed reference keys', () => {
  const defaults = defaultQuickSearchSettings();
  expect(validateQuickSearchSettings({ ...defaults, links: [...defaults.links, { ...defaults.links[0], id: 'other' }] })).toBeUndefined();
  expect(readReference(referenceKey('address', 'data:text/html,foo'))).toBeUndefined();
  expect(readReference(referenceKey('saved', 'group'))).toBeUndefined();
  const ref = { title: 'A tab', favorite: true, shortName: 'alias' };
  expect(validateQuickSearchSettings({ ...defaults, references: [
    { ...ref, key: referenceKey('group', 'a') }, { ...ref, key: referenceKey('group', 'b'), shortName: 'ALIAS' },
  ] })).toBeUndefined();
});

it('gives field errors for a conflicting name, missing marker or invalid protocol', () => {
  const prefs = defaultQuickSearchSettings();
  const link = prefs.links[0];
  expect(quickLinkErrors(link, prefs)).toEqual({ name: '', keyword: '', template: '' });
  expect(quickLinkErrors({ ...link, name: ' ', keyword: 'WIKI', template: 'https://example.com' }, prefs))
    .toEqual({ name: 'required', keyword: 'taken', template: 'marker' });
  expect(quickLinkErrors({ ...link, template: 'ftp://example.com/{query}' }, prefs).template).toBe('http');
});
