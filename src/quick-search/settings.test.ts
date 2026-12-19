import { Storage } from '@/utils/storage';
import {
  getQuickSearchSettings, getQuickSearchShortcut, recordQuickSearchChoice, removeQuickLink, resetQuickSearchOrder,
  saveQuickLink, setQuickLinkEnabled, setQuickSearchSource, updateQuickReference, visibleQuickReferences,
} from './settings';
import { QUICK_SEARCH_ORDER_KEY, QUICK_SEARCH_SETTINGS_KEY, referenceKey } from './preferences';

let values: Map<string, unknown>;

beforeEach(() => {
  values = new Map();
  jest.spyOn(Storage, 'get').mockImplementation(async key => (values.get(key) ?? null) as never);
  jest.spyOn(Storage, 'set').mockImplementation(async (key, value) => { values.set(key, value); });
  Object.assign(chrome, {
    commands: { getAll: jest.fn(async () => [{ name: 'quick-search', shortcut: 'Alt+K' }]) },
    permissions: { request: jest.fn(async () => true) },
  });
});

afterEach(() => jest.restoreAllMocks());

it('has one settings key for custom links, removed defaults, favourites and aliases', async () => {
  await removeQuickLink('youtube');
  await saveQuickLink({ id: 'custom', name: 'Search site', keyword: 'site', template: 'https://example.test/q/{query}', enabled: true });
  await setQuickLinkEnabled('custom', false);
  const key = referenceKey('address', 'https://example.test/');
  await Promise.all([
    updateQuickReference(key, 'Site', { favorite: true }),
    updateQuickReference(key, 'Site', { shortName: 'my-site' }),
  ]);
  const settings = await getQuickSearchSettings();
  expect(settings.links.find(link => link.id === 'youtube')).toBeUndefined();
  expect(settings.links.find(link => link.id === 'custom')).toMatchObject({ enabled: false });
  expect(settings.references).toMatchObject([{ key, favorite: true, shortName: 'my-site' }]);
  expect([...values.keys()]).toEqual([QUICK_SEARCH_SETTINGS_KEY]);
});

it('requests optional permissions only from the settings enable method and respects denial', async () => {
  (chrome.permissions.request as jest.Mock).mockResolvedValueOnce(false);
  expect(await setQuickSearchSource('history', true)).toBe(false);
  expect((await getQuickSearchSettings()).history).toBe(false);
  expect(await setQuickSearchSource('bookmarks', true)).toBe(true);
  await setQuickSearchSource('bookmarks', false);
  expect(chrome.permissions.request).toHaveBeenCalledTimes(2);
  expect(chrome.permissions.request).toHaveBeenNthCalledWith(1, { permissions: ['history'] });
  expect(chrome.permissions.request).toHaveBeenNthCalledWith(2, { permissions: ['bookmarks'] });
  expect(await getQuickSearchShortcut()).toMatchObject({ shortcut: 'Alt+K', settingsLocation: 'chrome://extensions/shortcuts' });
});

it('resets the learned order separately', async () => {
  await recordQuickSearchChoice(referenceKey('group', 'g'), 'group');
  expect(values.get(QUICK_SEARCH_ORDER_KEY)).toMatchObject({ queries: [{ text: 'group' }] });
  await resetQuickSearchOrder();
  expect(values.get(QUICK_SEARCH_ORDER_KEY)).toEqual({ rows: [], queries: [] });
  expect(values.has(QUICK_SEARCH_SETTINGS_KEY)).toBe(false);
});

it('hides cached titles after their group is locked or archived with a password', async () => {
  values.set('groups', [{ id: 'g', locked: true }]);
  values.set('archivedGroups', { archives: { a: { protection: { passwordProtected: true } } } });
  const references = [referenceKey('saved', 'g', 'tab'), referenceKey('archivedTab', 'a', 'tab'), referenceKey('archive', 'a')]
    .map(key => ({ key, favorite: true, title: 'Secret', shortName: '' }));
  expect(await visibleQuickReferences(references)).toEqual([]);
  values.set('groups', [{ id: 'g', locked: false }]);
  expect(await visibleQuickReferences(references)).toEqual(references.slice(0, 1));
});
