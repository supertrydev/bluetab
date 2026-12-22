import { defaultQuickSearchSettings, QUICK_SEARCH_ORDER_KEY } from '@/quick-search/preferences';
import { createHash, randomUUID } from 'node:crypto';
import { initI18n } from '@/i18n';
import { CryptoService } from '@/utils/crypto-service';
import { PasswordManager } from '@/utils/password-manager';
import { ThemeManager } from '@/utils/theme';
import { textSizeService } from '@/utils/TextSizeService';
import { canAccessFeature } from '@/utils/feature-gate';
import { ALARM_NAMES } from '@/config/alarms';
import { ReminderService } from './reminder-service';
import type { TabGroup } from '@/types/models';
import type { BackupSnapshot, Reminder } from '@/types/productivity';
import type { ArchivedGroup, ArchiveStorage } from '@/types/archive';
import { analyzeImportFile } from './import-format-service';
import { BACKUP_FORMAT_VERSION, collectBackupPayload, serializeBackupFile } from './backup-payload';
import { BackupService } from './backup-service';
import { ArchiveService } from './archive-service';
import { BrainDumpService } from './brain-dump-service';
import { formatBlueTabBackupImportSuccess, importBlueTabBackup } from './bluetab-backup-import-service';
import { projectStorageValue } from './sync-projection';

jest.mock('@/utils/theme', () => ({ ThemeManager: { applyTheme: jest.fn() } }));
jest.mock('@/utils/TextSizeService', () => ({ textSizeService: { applyTextSize: jest.fn() } }));
jest.mock('@/utils/feature-gate', () => ({ canAccessFeature: jest.fn() }));

const NOW = new Date(2026, 11, 15, 10).getTime();
const tab = { id: 'tab-id', groupId: 'group-id', url: 'https://example.test/tab', title: 'Tab', timestamp: 1, tags: ['old-tag'] };
const group = { id: 'group-id', name: 'Saved', tabs: [tab], tags: ['old-tag'], created: 1, modified: 2 };
const tag = { id: 'old-tag', name: 'Work', color: '#000', created: 1 };
const project = { id: 'project-id', name: 'Saved project', created: 1, modified: 2, color: 'blue', icon: 'folder', searchScope: 'project' } as const;
const rule = {
  id: 'rule-id', name: 'Saved rule', enabled: true, created: 1, modified: 2, priority: 1,
  conditions: [], action: { type: 'add_to_or_create' as const, newGroupName: group.name, projectId: project.id, tags: [tag.id] },
};
const archive: ArchivedGroup = {
  id: 'archive-id', originalGroup: group, metadata: { archivedDate: 5, accessCount: 0, restoredCount: 0 },
  protection: { passwordProtected: false }, version: '1.0.0',
};
const oldPassword = 'Original-archive-42!';
const newPassword = 'New-archive-password-43!';
let protectedArchive: ArchivedGroup;
let updatedArchive: ArchivedGroup;

async function encryptArchive(password: string): Promise<ArchivedGroup> {
  const encrypted = await PasswordManager.setupPasswordProtection(group, password, 'From the book project');
  if (!encrypted.encryptedData || !encrypted.protection) throw new Error(encrypted.error);
  return {
    ...archive, id: 'secret-id', originalGroup: encrypted.encryptedData, protection: encrypted.protection,
    metadata: { ...archive.metadata, archiveReason: ' Book project ' },
  };
}

beforeAll(async () => {
  protectedArchive = await encryptArchive(oldPassword);
  updatedArchive = await encryptArchive(newPassword);
});
const backup = {
  groups: [group], tags: [tag], projects: [project], archives: { [archive.id]: archive },
  brain_dump_inbox: [{ id: 'note-id', text: 'Saved note', createdAt: 1 }],
  flowSettings: { rules: [rule], enabled: true },
  groupMemory: {
    groups: { [group.id]: { id: group.id, name: group.name, created: 1, rememberedAt: 2, tabs: [], tags: [tag.id] } },
    urlIndex: { 'https://example.test/tab': group.id },
  },
  pinSettings: { pinnedGroups: { [group.id]: { isPinned: true, pinnedAt: 1 } } },
  collapsedGroups: { [group.id]: true },
};

let data: Record<string, unknown>;
let sync: Record<string, unknown>;
let alarms: Map<string, number>;
const writes = () => (chrome.storage.local.set as jest.Mock).mock.calls;

beforeEach(async () => {
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  data = {};
  sync = {};
  alarms = new Map();
  chrome.runtime.getManifest = jest.fn().mockReturnValue({ version: '2.2.0' });
  (chrome.storage.local.get as jest.Mock).mockImplementation((key, callback?) => {
    const result = JSON.parse(JSON.stringify({ [key]: data[key] }));
    return callback ? callback(result) : Promise.resolve(result);
  });
  (chrome.storage.local.set as jest.Mock).mockImplementation((patch, callback) => {
    Object.assign(data, JSON.parse(JSON.stringify(patch)));
    callback();
  });
  chrome.storage.sync = {
    get: jest.fn(async key => ({ [key]: sync[key] })),
    set: jest.fn(async patch => { Object.assign(sync, patch); }),
  } as unknown as typeof chrome.storage.sync;
  (chrome.windows.getAll as jest.Mock).mockResolvedValue([]);
  (chrome.alarms.get as jest.Mock).mockImplementation(async name =>
    alarms.has(name) ? { name, scheduledTime: alarms.get(name) } : undefined);
  (chrome.alarms.create as jest.Mock).mockImplementation((name, options) => { alarms.set(name, options.when); });
  (canAccessFeature as jest.Mock).mockResolvedValue({ allowed: true });
  jest.spyOn(CryptoService, 'generateChecksum').mockImplementation(async value => createHash('sha256').update(value).digest('hex'));
  if (!globalThis.crypto?.randomUUID) Object.defineProperty(globalThis, 'crypto', { value: { randomUUID }, configurable: true });
  await initI18n({ language: 'en' });
});

afterEach(() => jest.restoreAllMocks());

it.each(['2.4.0', '1.0.0'])('imports a version %s file using its original IDs and legacy settings field', async version => {
  const result = await importBlueTabBackup({
    version, ...backup, settings: { theme: 'dark', autoBackup: true, backupInterval: 'daily' },
    textSettings: { textSize: 'large' }, layoutMode: 'list',
  });
  expect(result).toMatchObject({ groupsImported: 1, tabCount: 1, updatedSettings: { theme: 'dark' } });
  expect(data.groups).toEqual([{ ...group, modified: NOW }]);
  expect(data.settings).toEqual({ theme: 'dark' });
  expect(data.layoutMode).toBe('list');
  expect(ThemeManager.applyTheme).toHaveBeenCalledWith('dark');
  expect(textSizeService.applyTextSize).toHaveBeenCalledWith('large', { persist: false });
  expect(data.bluetab_text_size_settings).toMatchObject({ textSize: 'large' });
  expect(sync.bluetab_text_size_settings).toEqual(data.bluetab_text_size_settings);
});

it('refuses newer files during preview and import, before writing', async () => {
  const future = { formatVersion: BACKUP_FORMAT_VERSION + 1, groups: [group] };
  const expected = 'This backup was made by a newer version of Bluetab. Update Bluetab first.';
  const preview = analyzeImportFile({
    fileName: 'future.json', content: JSON.stringify(future), existingGroups: [], duplicateHandling: 'allow',
  });
  expect(preview).toMatchObject({ format: 'unsupported', error: expected });
  await expect(importBlueTabBackup(future)).rejects.toThrow(expected);
  await expect(importBlueTabBackup({ tabs: [] })).rejects.toThrow('missing saved groups');
  expect(writes()).toHaveLength(0);
});

it('replaces matching records when opted in, remaps tags throughout, keeps unrelated records and never rewrites a matching second import', async () => {
  const existingTag = { ...tag, id: 'tag-here', color: '#fff' };
  const editById = { ...tag, id: 'tag-by-id', name: 'Old name' };
  const unrelated = { ...group, id: 'unrelated', tabs: [] };
  data.tags = [existingTag, editById];
  data.groups = [unrelated, { ...group, name: 'Edited', modified: NOW - 1 }];
  data.projects = [{ ...project, name: 'Edited' }];
  data.collapsedGroups = { [unrelated.id]: true };
  data.pinSettings = { pinnedGroups: { [unrelated.id]: { isPinned: true, pinnedAt: 4 } } };
  const file = {
    ...backup,
    tags: [tag, { ...editById, name: 'Work' }],
    rss: {
      folders: [],
      feeds: [{ id: 'saved-feed', title: 'Saved feed', url: 'https://example.com/feed' }],
      starred: [{ feedId: 'saved-feed', guid: 'one', title: 'Starred' }],
    },
  };
  const result = await importBlueTabBackup(file, 'none', { replaceMatching: true });
  expect(result).toMatchObject({ archiveCount: 1, projectsCount: 1, notesCount: 1, groupMemoryCount: 1, flowRulesCount: 1, feedsCount: 1 });
  expect(formatBlueTabBackupImportSuccess(result)).toContain('1 Brain Dump note');
  expect(data.tags).toEqual([existingTag, { ...editById, name: 'Work' }]);
  const remappedGroup = { ...group, modified: NOW, tags: [existingTag.id], tabs: [{ ...tab, tags: [existingTag.id] }] };
  expect(data.groups).toEqual([unrelated, remappedGroup]);
  expect(data.projects).toEqual([{ ...project, modified: NOW }]);
  expect(data.archivedGroups).toMatchObject({ archives: { [archive.id]: { id: archive.id, originalGroup: remappedGroup } } });
  expect(data.flowSettings).toMatchObject({ rules: [{ ...rule, modified: NOW, action: { ...rule.action, tags: [existingTag.id] } }] });
  expect(data.groupMemory).toMatchObject({ groups: { [group.id]: { tags: [existingTag.id] } } });
  expect(data.collapsedGroups).toEqual({ [unrelated.id]: true });
  expect(data.pinSettings).toEqual({ pinnedGroups: { [unrelated.id]: { isPinned: true, pinnedAt: 4 } } });
  const before = JSON.stringify(data);
  (chrome.storage.local.set as jest.Mock).mockClear();
  jest.spyOn(Date, 'now').mockReturnValue(NOW + 1000);
  expect(await importBlueTabBackup(file, 'none', { replaceMatching: true })).toMatchObject({
    groupsImported: 0, archiveCount: 0, flowRulesCount: 0, projectsCount: 0, notesCount: 0, feedsCount: 0,
  });
  expect(JSON.stringify(data)).toBe(before);
  expect(writes()).toHaveLength(0);
});


it.each([
  ['JSON import', false],
  ['JSON import', true],
  ['session history', false],
  ['session history', true],
] as const)('%s keeps later tabs and restores missing tabs with replaceMatching=%s', async (path, replaceMatching) => {
  const alias = { ...tab, id: 'local-tab', url: 'https://example.test/tab?b=2&a=1#local', title: 'Edited tab title' };
  const savedAlias = { ...tab, url: 'https://example.test/tab?a=1&b=2#local' };
  const after = { ...tab, id: 'later', url: 'https://example.test/later', title: 'Saved later' };
  const deleted = { ...tab, id: 'deleted', url: 'https://example.test/deleted', pinned: true, title: 'Deleted tab' };
  const secondDeleted = { ...deleted, id: 'second-deleted', url: 'https://example.test/deleted-too' };
  const groupBefore = { ...group, tabs: [savedAlias, secondDeleted, deleted], notes: 'Original notes', color: 'blue' };
  const groupNow = {
    ...group, name: 'Renamed', notes: 'New notes', color: 'red', projectId: 'new-project',
    tags: ['current-tag'], tabs: [after, alias], modified: NOW - 2,
  };
  const stable = { ...group, id: 'stable', name: 'Unchanged', tabs: [], modified: NOW - 5 };
  const newGroup = { ...group, id: 'missing-group', tabs: [] };
  const note = { id: 'note', text: 'Original note', createdAt: 1 };
  const editedNote = { ...note, text: 'Edited note', updatedAt: 2 };
  const latestPin = { isPinned: true, pinnedAt: 5 };
  const restoredPin = { isPinned: true, pinnedAt: 1 };
  const file = {
    groups: [groupBefore, { ...stable, modified: 1 }, newGroup],
    brain_dump_inbox: [note],
    pinSettings: { pinnedGroups: { [group.id]: restoredPin, [newGroup.id]: restoredPin } },
    collapsedGroups: { [group.id]: true, [newGroup.id]: true },
  };
  data.groups = [groupNow, stable];
  data.brain_dump_inbox = [editedNote];
  data.pinSettings = { pinnedGroups: { [group.id]: latestPin } };
  data.collapsedGroups = { [group.id]: false };
  data.sessionBackups = [{
    id: 'merge-restore', timestamp: 100, windows: [], sizeBytes: 100, totalTabs: 0, totalGroups: 0, savedData: file,
  } satisfies BackupSnapshot];

  const restore = () => path === 'JSON import'
    ? importBlueTabBackup(file, 'none', { replaceMatching })
    : BackupService.restore('merge-restore', 'savedData', false, { replaceMatching });
  await restore();

  const expectedGroup = replaceMatching
    ? { ...groupBefore, modified: NOW, tabs: [{ ...savedAlias, id: alias.id }, secondDeleted, deleted, after] }
    : { ...groupNow, modified: NOW, tabs: [after, alias, secondDeleted, deleted] };
  expect(data.groups).toEqual([expectedGroup, stable, { ...newGroup, modified: NOW }]);
  expect(data.brain_dump_inbox).toEqual([replaceMatching ? note : editedNote]);
  expect(data.pinSettings).toEqual({ pinnedGroups: { [group.id]: latestPin, [newGroup.id]: restoredPin } });
  expect(data.collapsedGroups).toEqual({ [group.id]: false, [newGroup.id]: true });

  const before = JSON.stringify(data);
  (chrome.storage.local.set as jest.Mock).mockClear();
  jest.spyOn(Date, 'now').mockReturnValue(NOW + 1000);
  await restore();
  expect(JSON.stringify(data)).toBe(before);
  expect(writes()).toHaveLength(0);
});

it('matches tabs by ID even if their URL changed, without touching a group that has every tab', async () => {
  const groupNow = { ...group, tabs: [{ ...tab, url: 'https://example.test/new-location' }], modified: NOW - 5 };
  data.groups = [groupNow];
  expect(await importBlueTabBackup({ groups: [group] })).toMatchObject({ groupsImported: 0, tabCount: 0 });
  expect(data.groups).toEqual([groupNow]);
  expect(writes()).toHaveLength(0);
});

it('preserves edited projects, tags, rules, archives, memory, shared links and reminder schedules by default', async () => {
  const reminder = {
    id: 'rem', fireAt: NOW + 60_000, targetType: 'tab', targetId: tab.id, targetName: 'Saved',
    targetUrls: [], noteId: 'note-id', notificationOnly: true, notificationBody: 'Saved thought',
    createdAt: 1, alarmName: ALARM_NAMES.REMINDER_PREFIX + 'rem',
  };
  const editedReminder = { ...reminder, targetName: 'New name', fireAt: NOW + 120_000 };
  const editedArchive = { ...archive, metadata: { ...archive.metadata, archiveReason: 'Edited' } };
  const shared = { id: group.id, type: 'tabgroup', pageUrl: '/original', sharedAt: 1, lastSyncedAt: 1 };
  const file = {
    groups: [group], tags: [tag], projects: [project], flowSettings: { ...backup.flowSettings }, archives: { [archive.id]: archive },
    groupMemory: backup.groupMemory, reminders: [reminder], bluet_shared_refs: [shared],
  };
  const existing = {
    groups: [group],
    tags: [{ ...tag, name: 'Edited' }],
    projects: [{ ...project, name: 'Edited' }],
    flowSettings: { ...file.flowSettings, rules: [{ ...rule, name: 'Edited' }] },
    archivedGroups: {
      archives: { [archive.id]: editedArchive },
      metadata: { totalArchives: 1, totalSizeBytes: 1000, version: '1.0.0' },
    },
    groupMemory: {
      ...file.groupMemory,
      groups: { [group.id]: { ...file.groupMemory.groups[group.id], name: 'Edited' } },
    },
    reminders: [editedReminder],
    bluet_shared_refs: [{ ...shared, pageUrl: '/edited' }],
  };
  Object.assign(data, existing);
  await importBlueTabBackup(file);
  expect(data).toEqual(existing);
  expect(writes()).toHaveLength(0);
  expect(chrome.alarms.create).toHaveBeenCalledWith(reminder.alarmName, { when: editedReminder.fireAt });

  const result = await importBlueTabBackup(file, 'none', { replaceMatching: true });
  expect(result).toMatchObject({ archiveCount: 1, projectsCount: 1, flowRulesCount: 1, groupMemoryCount: 1, remindersCount: 1 });
  expect(data.reminders).toEqual([reminder]);
  expect(data.bluet_shared_refs).toEqual([shared]);
  expect(chrome.alarms.create).toHaveBeenCalledWith(reminder.alarmName, { when: reminder.fireAt });
});

function protectedBackup(record = protectedArchive) {
  const content = serializeBackupFile({ groups: [], archives: { [record.id]: record } });
  const preview = analyzeImportFile({ fileName: 'bluetab-backup.json', content, existingGroups: [], duplicateHandling: 'allow' });
  expect(preview.format).toBe('bluetab-backup');
  return preview.backupData as { archives: Record<string, ArchivedGroup> };
}

it('round trips a protected archive unchanged and opens it with the original password', async () => {
  const decrypt = jest.spyOn(CryptoService, 'decryptWithPassword');
  const file = protectedBackup();
  expect(file.archives[protectedArchive.id]).toEqual(protectedArchive);
  const result = await importBlueTabBackup(file);
  expect(result).toMatchObject({ archiveCount: 1, archivesSkipped: 0 });
  expect(JSON.stringify((data.archivedGroups as ArchiveStorage).archives[protectedArchive.id])).toBe(JSON.stringify(protectedArchive));
  expect(data.archiveSearchIndex).toEqual([
    expect.objectContaining({ archiveId: protectedArchive.id, isProtected: true, tabUrls: [] }),
  ]);
  expect(projectStorageValue('archivedGroups', data.archivedGroups)).toEqual([]);
  expect(decrypt).not.toHaveBeenCalled();
  await expect(ArchiveService.verifyArchivePassword(protectedArchive.id, oldPassword)).resolves.toMatchObject({
    success: true, decryptedArchive: { originalGroup: group },
  });
});

it('keeps a matching encrypted archive by default and replaces it on request', async () => {
  await importBlueTabBackup(protectedBackup(updatedArchive));
  const file = protectedBackup();
  const current = data.archivedGroups;
  expect(await importBlueTabBackup(file)).toMatchObject({ archiveCount: 0 });
  expect(data.archivedGroups).toEqual(current);
  expect(await importBlueTabBackup(file, 'none', { replaceMatching: true })).toMatchObject({ archiveCount: 1 });
  expect((data.archivedGroups as ArchiveStorage).archives[protectedArchive.id]).toEqual(protectedArchive);
});

it('skips replacement when the local archive password changed after the backup', async () => {
  await importBlueTabBackup(protectedBackup({
    ...updatedArchive, metadata: { ...updatedArchive.metadata, lastPasswordChange: NOW - 1 },
  }));
  const current = data.archivedGroups;
  const result = await importBlueTabBackup(protectedBackup(), 'none', { replaceMatching: true });
  expect(result).toMatchObject({ archiveCount: 0, archivesSkipped: 1 });
  expect(data.archivedGroups).toEqual(current);
  await expect(ArchiveService.verifyArchivePassword(protectedArchive.id, newPassword)).resolves.toMatchObject({ success: true });
});

it.each([
  ['missing password salt', { passwordSalt: undefined }],
  ['missing encryption salt', { encryptionSalt: undefined }],
  ['missing IV', { encryptionIv: undefined }],
  ['wrong IV type', { encryptionIv: 12 }],
  ['wrong hint type', { passwordHint: 42 }],
  ['wrong iteration type', { keyDerivationParams: { iterations: '600000', algorithm: 'PBKDF2' } }],
  ['excessive iterations', { keyDerivationParams: { iterations: 1_000_000_000, algorithm: 'PBKDF2' } }],
])('skips a protected archive with %s', async (_name, protection) => {
  const file = protectedBackup();
  Object.assign(file.archives[protectedArchive.id].protection, protection);
  const warning = jest.spyOn(console, 'error').mockImplementation(() => {});
  const result = await importBlueTabBackup(file);
  expect(result).toMatchObject({ archiveCount: 0, archivesSkipped: 1 });
  expect(data.archivedGroups).toBeUndefined();
  expect(warning).toHaveBeenCalled();
});

it('reports an archive that would exceed quota and continues with a smaller archive', async () => {
  data.archivedGroups = {
    archives: {}, metadata: { totalArchives: 0, totalSizeBytes: 5 * 1024 * 1024 - 1500, version: '1.0.0' },
  } satisfies ArchiveStorage;
  const tooLarge = { ...archive, id: 'too-large', originalGroup: { ...group, notes: 'x'.repeat(2000) } };
  const result = await importBlueTabBackup({ ...backup, archives: { [tooLarge.id]: tooLarge, [archive.id]: archive } });
  expect(result).toMatchObject({ archivesSkipped: 1, archiveCount: 1 });
  expect(Object.keys((data.archivedGroups as ArchiveStorage).archives)).toEqual([archive.id]);
});

it('preserves Flow rules in a backup even when the current plan blocks restoring them', async () => {
  data.flowSettings = backup.flowSettings;
  (canAccessFeature as jest.Mock).mockResolvedValue({ allowed: false });
  const { savedData } = await collectBackupPayload();
  expect(savedData.flowSettings).toMatchObject({ rules: [rule] });
  expect(canAccessFeature).not.toHaveBeenCalled();
  delete data.flowSettings;
  await importBlueTabBackup(JSON.parse(serializeBackupFile(savedData)));
  expect(data.flowSettings).toBeUndefined();
  expect(canAccessFeature).toHaveBeenCalledWith('flow');
});

it('skips expired one-time reminders, reschedules recurring ones and recreates only future alarms', async () => {
  const day = 24 * 60 * 60 * 1000;
  const reminder = {
    targetType: 'tab', targetId: tab.id, targetName: tab.title, targetUrls: [tab.url], createdAt: NOW - 500 * day,
    alarmName: ALARM_NAMES.SESSION_BACKUP,
  };
  const file = {
    ...backup,
    reminders: [
      { ...reminder, id: 'past', fireAt: NOW - 1 },
      { ...reminder, id: 'future', fireAt: NOW + day },
      { ...reminder, id: 'recurring', fireAt: NOW - 500 * day, recurring: { interval: 'daily' } },
    ],
  };
  const result = await importBlueTabBackup(file);
  expect(result.remindersCount).toBe(2);
  expect(formatBlueTabBackupImportSuccess(result)).toContain('2 reminders');
  expect((data.reminders as Reminder[]).map(item => [item.id, item.fireAt])).toEqual([
    ['future', NOW + day], ['recurring', NOW + day],
  ]);
  for (const id of ['future', 'recurring']) {
    expect(chrome.alarms.create).toHaveBeenCalledWith(ALARM_NAMES.REMINDER_PREFIX + id, { when: NOW + day });
  }
  expect(chrome.alarms.create).toHaveBeenCalledTimes(2);
  expect(await ReminderService.handleFired(ALARM_NAMES.REMINDER_PREFIX + 'future', NOW - 1)).toBe(false);
  expect(chrome.notifications.create).not.toHaveBeenCalled();
  expect(chrome.tabs.create).not.toHaveBeenCalled();
  (chrome.alarms.create as jest.Mock).mockClear();
  await importBlueTabBackup(file);
  expect(chrome.alarms.create).not.toHaveBeenCalled();
  alarms.delete(ALARM_NAMES.REMINDER_PREFIX + 'future');
  await importBlueTabBackup(file);
  expect(chrome.alarms.create).toHaveBeenCalledTimes(1);
});

it('restores saved data alone and only applies settings when selected, then reschedules', async () => {
  const storedSettings = { enabled: true, frequency: 'monthly' };
  const snapshot = await BackupService.capture();
  data.sessionBackups = [{ ...snapshot, savedData: {
    groups: [group], settings: { theme: 'dark' }, backupSettings: storedSettings,
    pinSettings: backup.pinSettings, collapsedGroups: backup.collapsedGroups,
  } }];
  data.settings = { theme: 'light' };
  const first = await BackupService.restore(snapshot.id, 'savedData');
  expect(first?.restoreResult?.groupsImported).toBe(1);
  expect(data.settings).toEqual({ theme: 'light' });
  expect(data.backupSettings).toBeUndefined();
  expect(data.groups).toEqual([{ ...group, modified: NOW }]);
  expect(data.pinSettings).toEqual(backup.pinSettings);
  expect(chrome.windows.create).not.toHaveBeenCalled();
  expect(chrome.alarms.create).not.toHaveBeenCalled();

  const optedIn = await BackupService.restore(snapshot.id, 'savedData', true);
  expect(optedIn?.restoreResult?.groupsImported).toBe(0);
  expect(data.settings).toEqual({ theme: 'dark' });
  expect(data.backupSettings).toEqual(storedSettings);
  expect(chrome.alarms.create).toHaveBeenCalledWith(ALARM_NAMES.SESSION_BACKUP, {
    when: NOW + 43200 * 60_000, periodInMinutes: 43200,
  });
});

it.each(['focusState', 'hardFocusState'])('keeps settings that affect an active %s on both restore paths', async key => {
  const focused = { enabled: true, customDomains: ['example.test'], blockedPhrases: ['example'] };
  const adhd = { masterEnabled: true, hardFocus: { enabled: true } };
  const pomodoro = { enabled: true };
  data[key] = { isActive: true };
  data.focusSettings = focused;
  data.adhd_settings = adhd;
  data.pomodoroSettings = pomodoro;
  const weakened = {
    groups: [group], focusSettings: { enabled: false, blockedPhrases: [] },
    adhd_settings: { masterEnabled: false }, pomodoroSettings: { enabled: false }, settings: { theme: 'dark' },
  };
  const imported = await importBlueTabBackup(weakened);
  expect(imported.focusSettingsKept).toBe(true);
  const snapshot = await BackupService.capture();
  data.sessionBackups = [{ ...snapshot, savedData: weakened }];
  const restored = await BackupService.restore(snapshot.id, 'savedData', true);
  expect(restored?.restoreResult?.focusSettingsKept).toBe(true);
  expect(data).toMatchObject({ focusSettings: focused, adhd_settings: adhd, pomodoroSettings: pomodoro, settings: { theme: 'dark' } });
});

const sessionTab = { url: 'https://example.test/session', title: 'Session tab', pinned: false, groupId: -1, index: 0 };
const sessionWindow = { id: 12, focused: true, tabs: [sessionTab], tabGroups: [] };
const sessionFile = (windows: unknown) => ({ formatVersion: BACKUP_FORMAT_VERSION, session: { capturedAt: NOW, windows } });
const previewSession = (value: unknown) => analyzeImportFile({
  fileName: 'session.json', content: JSON.stringify(value), existingGroups: [], duplicateHandling: 'allow',
});

it('accepts a valid session file without a saved groups field and keeps tabs closed by default', async () => {
  const file = sessionFile([sessionWindow]);
  expect(previewSession(file)).toMatchObject({
    format: 'bluetab-backup', groupCount: 0, session: { windowCount: 1, tabCount: 1 },
  });
  expect(await importBlueTabBackup(file)).toMatchObject({ groupsImported: 0, tabCount: 0 });
  expect(writes()).toHaveLength(0);
  expect(chrome.windows.create).not.toHaveBeenCalled();
});

it.each([
  ['invalid window shape', [{ ...sessionWindow, focused: 'yes' }]],
  ['private window flag', [{ ...sessionWindow, incognito: true }]],
  ['invalid tab metadata', [{ ...sessionWindow, tabs: [{ ...sessionTab, index: -1 }] }]],
  ['invalid group metadata', [{ ...sessionWindow, tabGroups: [{ id: 1, color: 'invalid', collapsed: true }] }]],
  ['too many windows', Array.from({ length: 1001 }, () => sessionWindow)],
  ['too many tabs in one window', [{ ...sessionWindow, tabs: Array.from({ length: 10_001 }, () => sessionTab) }]],
  ['too many tabs across windows', Array.from({ length: 3 }, (_, id) => ({
    ...sessionWindow, id, tabs: Array.from({ length: 7000 }, () => sessionTab),
  }))],
])('imports the saved data but never opens a session with %s', async (_case, windows) => {
  const file = { ...sessionFile(windows), groups: [group] };
  const preview = previewSession(file);
  expect(preview).toMatchObject({
    format: 'bluetab-backup', groupCount: 1,
    warnings: ['The open tabs in this file could not be read. Saved data can still be imported.'],
  });
  expect(preview.session).toBeUndefined();
  expect(previewSession(sessionFile(windows))).toMatchObject({ format: 'unsupported' });
  await importBlueTabBackup(file, 'window');
  expect(data.groups).toMatchObject([{ id: group.id }]);
  expect(chrome.windows.create).not.toHaveBeenCalled();
  expect(chrome.tabs.create).not.toHaveBeenCalled();
});

it('skips unsafe URL schemes in preview and in the new window', async () => {
  const urls = [
    'https://example.test/session', 'file:///tmp/notes.txt',
    'javascript:void(0)', 'data:text/html,hello', 'chrome://settings/',
    'moz-extension://example/path', 'mailto:example@example.test', 'file://remote.example/share',
    'file:////remote.example/share', '//example.test/relative',
  ];
  const file = sessionFile([{
    ...sessionWindow, tabs: urls.map((url, index) => ({ ...sessionTab, url, index })),
  }]);
  expect(previewSession(file)).toMatchObject({
    format: 'bluetab-backup', session: { windowCount: 1, tabCount: 2 },
    warnings: ['Session tabs with addresses Bluetab cannot open were skipped (8).'],
  });
  (chrome.windows.create as jest.Mock).mockResolvedValue({ id: 30, tabs: [] });
  (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 31 });
  expect(await importBlueTabBackup(file, 'window')).toMatchObject({ sessionWindowsOpened: 1 });
  expect((chrome.tabs.create as jest.Mock).mock.calls.map(([props]) => props.url)).toEqual(urls.slice(0, 2));
});

describe('nothing added after the backup is lost', () => {
  const saved = { id: 'note-id', text: 'Saved note', createdAt: 1 };
  const file = { formatVersion: BACKUP_FORMAT_VERSION, groups: [], brain_dump_inbox: [saved] };

  it('keeps what was appended to a note, even when matching items return to the backup', async () => {
    const extended = { ...saved, text: 'Saved note\n\n---\n\nAdded later', updatedAt: 9 };
    data.brain_dump_inbox = [extended];
    await importBlueTabBackup(file, 'none', { replaceMatching: true });
    expect(data.brain_dump_inbox).toEqual([extended]);
  });

  it('returns a rewritten note only when asked to', async () => {
    const rewritten = { ...saved, text: 'Something else', updatedAt: 9 };
    data.brain_dump_inbox = [rewritten];
    await importBlueTabBackup(file);
    expect(data.brain_dump_inbox).toEqual([rewritten]);
    await importBlueTabBackup(file, 'none', { replaceMatching: true });
    expect(data.brain_dump_inbox).toEqual([saved]);
  });

  it('keeps a note that is captured while the import runs', async () => {
    await Promise.all([
      importBlueTabBackup(file),
      BrainDumpService.add({ text: 'Captured meanwhile', skipConfiguredRouting: true }),
    ]);
    expect((data.brain_dump_inbox as { text: string }[]).map(note => note.text).sort())
      .toEqual(['Captured meanwhile', 'Saved note']);
  });

  it('leaves current settings alone when the file import does not include them', async () => {
    data.focusSettings = { enabled: true, customDomains: ['added-later.test'], blockedPhrases: [] };
    const withSettings = { ...file, focusSettings: { enabled: true, customDomains: [], blockedPhrases: [] } };
    await importBlueTabBackup(withSettings, 'none', { restoreSettings: false });
    expect(data.focusSettings).toMatchObject({ customDomains: ['added-later.test'] });
  });

  it('does not leave a restored group in a project that does not exist', async () => {
    await importBlueTabBackup({ version: '2.4.0', groups: [{ ...group, projectId: 'gone' }, { ...group, id: 'second', projectId: project.id }], projects: [project] });
    expect((data.groups as { projectId?: string }[]).map(item => item.projectId)).toEqual([undefined, project.id]);
  });
});

it('keeps snapshot browser groups separate when saving tabs as Bluetab groups', async () => {
  const grouped = { ...sessionTab, title: 'Grouped', url: 'https://grouped.test', groupId: 3, index: 1 };
  const hidden = { ...sessionTab, title: 'Hidden', url: 'https://hidden.test', groupId: 4, index: 2 };
  const file = sessionFile([{
    ...sessionWindow, tabs: [sessionTab, grouped, hidden],
    tabGroups: [
      { id: 3, title: 'Work', collapsed: false, color: 'blue' },
      { id: 4, title: 'Hidden', collapsed: true, color: 'grey' },
    ],
  }]);
  expect(await importBlueTabBackup(file, 'group')).toMatchObject({ groupsImported: 2, tabCount: 3 });
  const groups = data.groups as Array<{ name: string; tabs: Array<{ url: string }> }>;
  expect(groups[0].tabs.map(tab => tab.url)).toEqual([sessionTab.url, hidden.url]);
  expect(groups[1]).toMatchObject({ name: 'Work', tabs: [{ url: grouped.url }] });
  expect(await importBlueTabBackup(file, 'group')).toMatchObject({ groupsImported: 0 });
});

it('continues a window restore after file access is denied and returns the skipped address', async () => {
  const url = 'file:///tmp/notes.txt';
  const file = sessionFile([{ ...sessionWindow, tabs: [{ ...sessionTab, url }, { ...sessionTab, index: 1 }] }]);
  Object.assign(chrome, {
    extension: { isAllowedFileSchemeAccess: (callback: (allowed: boolean) => void) => callback(false) },
  });
  try {
    (chrome.windows.create as jest.Mock).mockResolvedValue({ id: 30, tabs: [] });
    (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 31 });
    expect(await importBlueTabBackup(file, 'window')).toMatchObject({
      sessionWindowsOpened: 1, addressFailures: [{ url, reason: 'fileAccess' }],
    });
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: sessionTab.url, active: true, index: 0 }));
  } finally {
    Reflect.deleteProperty(chrome, 'extension');
  }
});

it('restores launcher preferences only when restoring settings and leaves local learning alone', async () => {
  const quickSearchSettings = { ...defaultQuickSearchSettings(), links: [], history: true };
  const learned = { rows: [{ key: 'learned', count: 1, last: 5 }], queries: [] };
  data[QUICK_SEARCH_ORDER_KEY] = learned;
  await importBlueTabBackup({ groups: [], quickSearchSettings }, 'none', { restoreSettings: false });
  expect(data.quickSearchSettings).toBeUndefined();
  await importBlueTabBackup({ groups: [], quickSearchSettings, [QUICK_SEARCH_ORDER_KEY]: {} });
  expect(data.quickSearchSettings).toEqual(quickSearchSettings);
  expect(data[QUICK_SEARCH_ORDER_KEY]).toBe(learned);
});

it('rejects unsafe Quick Search links inside otherwise valid backups', async () => {
  const defaults = defaultQuickSearchSettings();
  const result = await importBlueTabBackup({ groups: [], quickSearchSettings: {
    ...defaults, links: [{ ...defaults.links[0], template: 'javascript:{query}' }],
  } });
  expect(result.failedSections).toContain('quickSearchSettings');
  expect(data.quickSearchSettings).toBeUndefined();
});

it.each([
  [false, '#/a'], [true, '#/a'], [false, ''], [true, ''],
])('keeps the current route and restores backup routes with replaceMatching=%s and first fragment %j', async (replaceMatching, firstFragment) => {
  const base = 'https://app.example/';
  const current = { ...tab, id: 'current-route', url: base + '#/b' };
  const saved = [
    { ...tab, id: 'backup-route', url: base + firstFragment },
    { ...tab, id: 'another-route', url: base + '#/c' },
  ];
  data.groups = [{ ...group, tabs: [current] }];
  await importBlueTabBackup({ groups: [{ ...group, tabs: saved }] }, 'none', { replaceMatching });
  expect((data.groups as TabGroup[])[0].tabs).toHaveLength(3);
  expect((data.groups as TabGroup[])[0].tabs).toEqual(expect.arrayContaining([current, ...saved]));
});

it('round-trips full saved addresses in local backup files', async () => {
  const url = 'https://app.example/?b=a%20b&a=1#/callback?token=local-only';
  data.groups = [{ ...group, tags: [], tabs: [{ ...tab, tags: [], url }] }];
  const { savedData } = await collectBackupPayload();
  const file = JSON.parse(serializeBackupFile(savedData));
  expect(file.groups[0].tabs[0].url).toBe(url);
  data.groups = [];
  await importBlueTabBackup(file, 'none');
  expect((data.groups as TabGroup[])[0].tabs[0].url).toBe(url);
});

it('restores the new-tab focus with the home switches and defaults an unknown stored focus', async () => {
  const backup = { groups: [], settings: { customNewTabEnabled: true, newTabHome: { focus: 'addressBar', clock: false } } };
  await importBlueTabBackup(backup, 'none', { restoreSettings: false });
  expect(data.settings).toBeUndefined();
  await importBlueTabBackup(backup);
  expect(data.settings).toMatchObject(backup.settings);

  await importBlueTabBackup({ ...backup, settings: { newTabHome: { focus: 'unknown', clock: true } } });
  expect(data.settings).toMatchObject({ customNewTabEnabled: true, newTabHome: { focus: 'searchBox', clock: true } });
});
