import type { TabGroup } from '@/types/models';
import { Storage } from '@/utils/storage';
import { analyzeImportFile, type ImportAnalysis } from './import-format-service';
import { appendImportedGroups, filterImportGroups, loadImportBookmarks, prepareOnboardingFile } from './tab-import';

jest.mock('./bluetab-backup-import-service', () => ({ importBlueTabBackup: jest.fn() }));

function group(...urls: string[]): TabGroup {
  return {
    id: 'group', name: 'Group', created: 1, modified: 1,
    tabs: urls.map((url, id) => ({ id: String(id), url, title: String(id), groupId: 'group', timestamp: 1 })),
  };
}

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

it('previews OneTab text, retaining invalid and duplicate counts before writing', () => {
  const write = jest.spyOn(Storage, 'atomicUpdate');
  const analysis = analyzeImportFile({
    fileName: '', fallbackGroupName: 'Imported links',
    content: 'https://example.test/#a | First\nhttps://example.test/#b | Second\nwrong\nhttps://saved.test/',
    existingGroups: [], duplicateHandling: 'allow',
  });
  expect(prepareOnboardingFile(analysis, [group('https://saved.test/')])).toMatchObject({
    groupCount: 1, tabCount: 2, skippedDuplicates: ['https://saved.test/'],
    skippedInvalidUrls: ['wrong'],
  });
  expect(write).not.toHaveBeenCalled();
});

it('checks duplicates again at the time of writing and leaves settings allow-duplicates behavior available', async () => {
  let groups: TabGroup[] = [];
  jest.spyOn(Storage, 'get').mockImplementation(async () => groups);
  jest.spyOn(Storage, 'set').mockImplementation(async (_key, value) => { groups = value as TabGroup[]; });

  const incoming = [group('https://example.test/#new')];
  const results = await Promise.all([appendImportedGroups(incoming, true), appendImportedGroups(incoming, true)]);
  expect(results.map(result => result.tabCount)).toEqual([1, 0]);
  expect(groups).toHaveLength(1);
  await appendImportedGroups(incoming);
  expect(groups).toHaveLength(2);
});

it('keeps every tab of a Bluetab backup and skips only unsafe addresses and repeated IDs', () => {
  const saved = group('https://example.test/', 'https://example.test/#route', 'https://example.test/#route', 'file:///tmp/local.html', 'javascript:alert(1)');
  const groups = [
    { ...saved, tabs: [...saved.tabs, saved.tabs[0]] },
    { ...group('https://example.test/'), id: 'other' },
  ];
  const source = { format: 'bluetab-backup', backupData: { groups, settings: { theme: 'dark' } } } as ImportAnalysis;
  const preview = prepareOnboardingFile(source, []);
  expect(preview).toMatchObject({
    groupCount: 2, tabCount: 5, skippedDuplicates: ['https://example.test/'],
    skippedInvalidUrls: ['javascript:alert(1)'],
  });
  expect((preview.backupData as { groups: TabGroup[] }).groups[0].tabs.map(tab => tab.id)).toEqual(['0', '1', '2', '3']);
  expect(filterImportGroups(groups).tabCount).toBe(3);
});

it('requests bookmarks permission before attempting to read the tree', async () => {
  const request = jest.spyOn(chrome.permissions, 'request').mockImplementation(() => Promise.resolve(false));
  const read = jest.fn();
  const bookmarks = chrome.bookmarks;
  Object.defineProperty(chrome, 'bookmarks', { configurable: true, value: { getTree: read } });
  expect(await loadImportBookmarks()).toBeNull();
  expect(request).toHaveBeenCalledWith({ permissions: ['bookmarks'] });
  expect(read).not.toHaveBeenCalled();
  Object.defineProperty(chrome, 'bookmarks', { configurable: true, value: bookmarks });
});
