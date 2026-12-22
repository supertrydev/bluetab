import { defaultQuickSearchSettings, QUICK_SEARCH_ORDER_KEY, QUICK_SEARCH_SETTINGS_KEY } from '@/quick-search/preferences';
import { SYNCABLE_KEYS } from '@/types/sync';
import { RSSService } from './rss-service';
import {
  BACKUP_FORMAT_VERSION, BACKUP_STORAGE_KEYS, EXCLUDED_SYNCABLE_KEYS, collectBackupPayload, serializeBackupFile,
} from './backup-payload';
import { analyzeImportFile } from './import-format-service';

beforeEach(() => {
  jest.clearAllMocks();
  chrome.runtime.getManifest = jest.fn().mockReturnValue({ version: '2.2.0' });
});
afterEach(() => jest.restoreAllMocks());

it('covers every Cloud Sync key or gives it a deliberate exclusion reason', () => {
  for (const key of SYNCABLE_KEYS) {
    if (!BACKUP_STORAGE_KEYS.some(included => included === key)) {
      expect(EXCLUDED_SYNCABLE_KEYS[key]?.trim()).toBeTruthy();
    }
  }
  for (const [key, reason] of Object.entries(EXCLUDED_SYNCABLE_KEYS)) {
    expect(SYNCABLE_KEYS).toContain(key);
    expect(BACKUP_STORAGE_KEYS).not.toContain(key);
    expect(reason.trim()).not.toBe('');
  }
});

it('keeps other sections when a real storage read fails and omits local integration state', async () => {
  const values: Record<string, unknown> = {
    groupMemory: { groups: { group: { id: 'group', integrationState: { secret: 'local-integration' } } }, urlIndex: {} },
    brain_dump_prefs: { enabled: true, destinationOverride: { integrationId: 'local-integration' } },
    ai_settings: { smartNaming: false, alwaysAllowIntegrationActions: true },
    groups: [{ id: 'group', name: 'Group', tabs: [] }],
    bluet_bridge: { token: 'bridge-token' },
    pomodoroState: { isActive: true },
  };
  (chrome.storage.local.get as jest.Mock).mockImplementation((key, callback) => {
    if (key === 'projects') chrome.runtime.lastError = { message: 'Read failed' };
    callback({ [key]: values[key] });
    chrome.runtime.lastError = undefined;
  });
  jest.spyOn(RSSService, 'exportBackup').mockResolvedValue({ folders: [], feeds: [], starred: [] });

  const { savedData, missingSections } = await collectBackupPayload();
  expect(missingSections).toEqual(['projects']);
  const file = JSON.parse(serializeBackupFile(savedData, 100, missingSections));
  expect(file).toMatchObject({
    formatVersion: BACKUP_FORMAT_VERSION, appVersion: '2.2.0', exportedAt: 100, groups: values.groups,
    groupMemory: { groups: { group: { id: 'group' } } }, brain_dump_prefs: { enabled: true },
    ai_settings: { smartNaming: false }, missingSections: ['projects'],
  });
  expect(file.projects).toBeUndefined();
  expect(file.pomodoroState).toBeUndefined();
  expect(JSON.stringify(file)).not.toMatch(/integrationState|destinationOverride|alwaysAllowIntegrationActions|bridge-token/);
  expect(file.layoutMode).toBe('masonry');
});

it('keeps the marker Bluetab 2.2.0 and older use to recognize a backup even when optional sections are absent', () => {
  // The older detector recognizes an array of groups and a numeric exportedAt,
  // independently of the optional fields and the former string version marker.
  const file = JSON.parse(serializeBackupFile({ groups: [] }, 100));
  expect(Array.isArray(file.groups) && typeof file.exportedAt === 'number').toBe(true);
  expect(file).toEqual({ groups: [], exportedAt: 100, appVersion: '2.2.0', formatVersion: 3 });
  expect(analyzeImportFile({
    fileName: 'old-client.json', content: JSON.stringify(file), existingGroups: [], duplicateHandling: 'allow',
  }).format).toBe('bluetab-backup');
});

it('backs up Quick Search preferences and excludes local learning from backup and Cloud Sync', async () => {
  const settings = { ...defaultQuickSearchSettings(), links: [], bookmarks: true };
  const values: Record<string, unknown> = {
    [QUICK_SEARCH_SETTINGS_KEY]: settings,
    [QUICK_SEARCH_ORDER_KEY]: { rows: [{ key: 'private ranking sample' }], queries: [] },
  };
  (chrome.storage.local.get as jest.Mock).mockImplementation((key, callback) => callback({ [key]: values[key] }));
  jest.spyOn(RSSService, 'exportBackup').mockResolvedValue({ folders: [], feeds: [], starred: [] });
  const { savedData } = await collectBackupPayload();
  const file = JSON.parse(serializeBackupFile(savedData, 100));
  expect(file.quickSearchSettings).toEqual(settings);
  expect(file).not.toHaveProperty(QUICK_SEARCH_ORDER_KEY);
  for (const key of [QUICK_SEARCH_SETTINGS_KEY, QUICK_SEARCH_ORDER_KEY]) expect(SYNCABLE_KEYS).not.toContain(key);
});
