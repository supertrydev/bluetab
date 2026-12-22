import { validateNewTabHome } from '@/config/new-tab';
import { QUICK_SEARCH_SETTINGS_KEY, validateQuickSearchSettings } from '@/quick-search/preferences';
import type { RSSBackup } from '@/types/rss';
import type { ArchiveStorage } from '@/types/archive';
import type { BackupSavedData, BackupSection, BackupSession } from '@/types/productivity';
import { RSSService } from '@/services/rss-service';
import { Storage } from '@/utils/storage';
import { toLocalDateKey } from '@/utils/local-date';

export const BACKUP_FORMAT_VERSION = 3;

export const BACKUP_SETTINGS_KEYS = [
  'settings', 'textSettings', 'adhd_settings', 'focusSettings', 'pomodoroSettings',
  'reminderSettings', 'ai_settings', 'rssSettings', 'brain_dump_prefs', 'backupSettings',
  'layoutMode', QUICK_SEARCH_SETTINGS_KEY,
] as const satisfies readonly (keyof BackupSavedData)[];

// A storage key can use a different name in the file for compatibility with older exporters.
const LOCAL_SECTIONS = {
  groups: 'groups',
  tags: 'tags',
  projects: 'projects',
  brain_dump_inbox: 'brain_dump_inbox',
  reminders: 'reminders',
  archives: 'archivedGroups',
  groupMemory: 'groupMemory',
  flowSettings: 'flowSettings',
  pinSettings: 'pinSettings',
  collapsedGroups: 'collapsedGroups',
  layoutMode: 'layoutMode',
  settings: 'settings',
  textSettings: 'bluetab_text_size_settings',
  adhd_settings: 'adhd_settings',
  focusSettings: 'focusSettings',
  pomodoroSettings: 'pomodoroSettings',
  reminderSettings: 'reminderSettings',
  ai_settings: 'ai_settings',
  rssSettings: 'rssSettings',
  brain_dump_prefs: 'brain_dump_prefs',
  backupSettings: 'backupSettings',
  bluet_shared_refs: 'bluet_shared_refs',
  [QUICK_SEARCH_SETTINGS_KEY]: QUICK_SEARCH_SETTINGS_KEY,
} as const satisfies Record<Exclude<keyof BackupSavedData, 'archivedGroups' | 'rss'>, string>;

// RSSService exports these sync keys together under the rss section.
export const RSS_BACKUP_SECTIONS = {
  folders: 'rssFolders', feeds: 'rssFeeds', starred: 'rssStarred',
} as const satisfies Record<keyof RSSBackup, string>;
export const BACKUP_STORAGE_KEYS = [...Object.values(LOCAL_SECTIONS), ...Object.values(RSS_BACKUP_SECTIONS)];
/** All current Cloud Sync keys are covered. Future deliberate exclusions require a reason. */
export const EXCLUDED_SYNCABLE_KEYS: Readonly<Record<string, string>> = {};

const listSections = new Set<keyof BackupSavedData>([
  'groups', 'tags', 'projects', 'brain_dump_inbox', 'reminders', 'bluet_shared_refs',
]);

function forWriting(data: BackupSavedData): BackupSavedData {
  const { archivedGroups, ...saved } = data;
  const archives = saved.archives ?? archivedGroups?.archives;
  if (archives) saved.archives = archives;
  if (saved.groupMemory) {
    saved.groupMemory = {
      ...saved.groupMemory,
      groups: Object.fromEntries(Object.entries(saved.groupMemory.groups)
        .map(([id, { integrationState: _integrationState, ...group }]) => [id, group])),
    };
  }
  if (saved.brain_dump_prefs) {
    const { destinationOverride: _destinationOverride, ...preferences } = saved.brain_dump_prefs;
    saved.brain_dump_prefs = preferences;
  }
  if (saved.ai_settings) {
    const { alwaysAllowIntegrationActions: _allow, ...preferences } = saved.ai_settings;
    saved.ai_settings = preferences;
  }
  if (saved.settings?.newTabHome !== undefined) {
    saved.settings = { ...saved.settings, newTabHome: validateNewTabHome(saved.settings.newTabHome) };
  }
  if (saved.quickSearchSettings !== undefined) {
    saved.quickSearchSettings = validateQuickSearchSettings(saved.quickSearchSettings);
    if (!saved.quickSearchSettings) throw new Error('Invalid Quick Search settings');
  }
  return saved;
}

export async function collectBackupPayload(): Promise<{ savedData: BackupSavedData; missingSections: BackupSection[] }> {
  const readOptions = { throwOnError: true };
  const entries = Object.entries(LOCAL_SECTIONS) as [keyof typeof LOCAL_SECTIONS, string][];
  const sections = [
    ...entries.map(([section, key]) => [section, async () => {
      const value = await Storage.get<BackupSavedData[typeof section] | ArchiveStorage>(key, readOptions);
      if (section === 'archives') return (value as ArchiveStorage | null)?.archives ?? {};
      if (section === 'textSettings' && value == null) return (await chrome.storage.sync?.get(key))?.[key];
      if (listSections.has(section) && value != null && !Array.isArray(value)) {
        throw new Error(`Invalid stored list: ${key}`);
      }
      if (section === 'layoutMode') return value ?? 'masonry';
      return value ?? (listSections.has(section) ? [] : undefined);
    }] as const),
    ['rss', () => RSSService.exportBackup()] as const,
  ];

  const results = await Promise.allSettled(sections.map(async ([key, read]) => {
    // Keep write-time filtering inside each section so a malformed section cannot abort the backup.
    const value = await read();
    return forWriting({ [key]: value })[key];
  }));
  const savedData: BackupSavedData = {};
  const missingSections: BackupSection[] = [];
  results.forEach((result, index) => {
    const [section] = sections[index];
    if (result.status === 'fulfilled') Object.assign(savedData, { [section]: result.value });
    else {
      missingSections.push(section);
      console.warn('[BlueTab][Backup] Could not read section:', section, result.reason);
    }
  });
  return { savedData, missingSections };
}

export function serializeBackupFile(
  savedData: BackupSavedData, exportedAt = Date.now(), missingSections: BackupSection[] = [], session?: BackupSession,
): string {
  const data = forWriting(savedData);
  return JSON.stringify({
    ...data,
    groups: data.groups ?? [],
    formatVersion: BACKUP_FORMAT_VERSION,
    appVersion: chrome.runtime.getManifest().version,
    exportedAt,
    ...(missingSections.length && { missingSections }),
    ...(session && { session: {
      capturedAt: session.capturedAt,
      windows: session.windows
        .filter(window => !('incognito' in window && window.incognito))
        .map(({ id, focused, tabGroups, tabs }) => ({
          id, focused, tabGroups,
          tabs: tabs.map(({ favicon: _favicon, ...tab }) => tab),
        })),
    } }),
  }, null, 2);
}

export function downloadBackupFile(
  savedData: BackupSavedData, exportedAt = Date.now(), missingSections: BackupSection[] = [], session?: BackupSession,
): void {
  const blob = new Blob([serializeBackupFile(savedData, exportedAt, missingSections, session)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `bluetab-backup-${toLocalDateKey(new Date(exportedAt))}.json`;
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

export function isNewerBackupFormat(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const { formatVersion } = data as { formatVersion?: unknown };
  return typeof formatVersion === 'number' && formatVersion > BACKUP_FORMAT_VERSION;
}

export function hasBackupSettings(data: BackupSavedData): boolean {
  return BACKUP_SETTINGS_KEYS.some(key => data[key] != null)
    || data.flowSettings?.enabled !== undefined || data.flowSettings?.showRuleTest !== undefined;
}
