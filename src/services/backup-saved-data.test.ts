import { createHash } from 'node:crypto';
import { CryptoService } from '@/utils/crypto-service';
import { RSSService } from './rss-service';
import { BackupService, isCompleteBackup } from './backup-service';
import { restoreSavedTabWithBehavior } from './saved-tab-actions';
import { GroupMemoryStorageService } from '@/utils/group-memory-storage';
import { Storage } from '@/utils/storage';
import { ALARM_NAMES } from '@/config/alarms';
import type { BackupSnapshot, BackupSavedData } from '@/types/productivity';
import type { RSSArticle, RSSFeed } from '@/types/rss';

let data: Record<string, unknown>;
const ciphertext = Buffer.alloc(60 * 1024).toString('base64');
const savedData = {
    groups: [{ id: 'g', name: 'Saved work', tabs: [], created: 1, modified: 1 }],
    tags: [{ id: 'tag', name: 'Work', color: 'blue', created: 1 }],
    projects: [{ id: 'project', name: 'Work', color: 'blue', icon: 'folder', searchScope: 'project', created: 1, modified: 1 }],
    brain_dump_inbox: [] as NonNullable<BackupSavedData['brain_dump_inbox']>,
    archivedGroups: {
        archives: {
            secret: {
                id: 'secret', originalGroup: ciphertext,
                protection: {
                    passwordProtected: true, encryptionIv: Buffer.alloc(12).toString('base64'),
                    encryptionSalt: Buffer.alloc(16).toString('base64'), passwordSalt: Buffer.alloc(16).toString('base64'),
                    passwordHash: Buffer.alloc(32).toString('base64'),
                },
                metadata: { archivedDate: 1, accessCount: 0, restoredCount: 0 },
                version: '1.0.0',
                checksum: createHash('sha256').update(ciphertext).digest('hex'),
            },
        },
        metadata: { totalArchives: 1, totalSizeBytes: 100, version: '1.0.0' },
    },
} satisfies BackupSavedData;
const rssFolder = { id: 'folder', name: 'News', order: 0 };
const rssFeed: RSSFeed = {
    id: 'feed', url: 'https://a.example/feed', title: 'A', description: '', siteUrl: 'https://a.example',
    faviconUrl: '', format: 'rss2', addedAt: 1, lastFetchedAt: 1, nextPollAt: 2, pollIntervalMinutes: 60,
    unreadCount: 1, isPinned: false, notificationsEnabled: true, folderId: rssFolder.id, category: rssFolder.name,
};
const starredArticle: RSSArticle = {
    id: 'feed:1', feedId: rssFeed.id, guid: '1', title: 'Starred', link: 'https://a.example/1',
    description: '', thumbnailUrl: '', pubDate: 1, isRead: true, isStarred: true,
};

beforeEach(() => {
    jest.clearAllMocks();
    data = JSON.parse(JSON.stringify(savedData));
    data.brain_dump_inbox = [{ id: 'thought', text: 'Remember this', createdAt: 1 }];
    data.rssFolders = [rssFolder];
    data.rssFeeds = [rssFeed];
    data.rssArticles = { feed: [
        starredArticle,
        { ...starredArticle, id: 'feed:2', guid: '2', title: 'Other', link: 'https://a.example/2', pubDate: 2, isRead: false, isStarred: false },
    ] };
    jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    jest.spyOn(CryptoService, 'generateChecksum').mockImplementation(async value => createHash('sha256').update(value).digest('hex'));
    jest.spyOn(Storage, 'get').mockImplementation(async key => JSON.parse(JSON.stringify(data[key] ?? null)));
    jest.spyOn(Storage, 'set').mockImplementation(async (key, value) => { data[key] = JSON.parse(JSON.stringify(value)); });
    (chrome.windows.getAll as jest.Mock).mockResolvedValue([]);
    (chrome.alarms.get as jest.Mock).mockResolvedValue(undefined);
    (chrome.windows.create as jest.Mock).mockResolvedValue({ id: 50 });
    (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 51 });
    if (!globalThis.crypto?.randomUUID) Object.defineProperty(globalThis, 'crypto', { value: { randomUUID: () => 'snapshot-id' }, configurable: true });
});
afterEach(() => jest.restoreAllMocks());

const minute = 60_000;
const weekly = 10080;
const monthly = 43200;
const emptyRss = { folders: [], feeds: [], starred: [] };
function snapshot(id: string, timestamp: number, saved?: BackupSavedData): BackupSnapshot {
    return { id, timestamp, windows: [], totalTabs: 0, totalGroups: 0, sizeBytes: 100, savedData: saved };
}

it('schedules untouched users weekly with a first backup in one minute', async () => {
    expect(await BackupService.getSettings()).toEqual({ enabled: true, frequency: 'weekly' });
    await BackupService.ensureScheduled();
    expect(chrome.alarms.create).toHaveBeenCalledWith(ALARM_NAMES.SESSION_BACKUP, {
        periodInMinutes: weekly, when: Date.now() + minute,
    });
    expect(data.backupSettings).toBeUndefined();
});

it('respects stored monthly and schedules from the last snapshot when it is not yet due', async () => {
    data.backupSettings = { enabled: true, frequency: 'monthly' };
    const last = Date.now() - 15 * minute;
    data.sessionBackups = [snapshot('last', last)];
    await BackupService.ensureScheduled();
    expect(chrome.alarms.create).toHaveBeenCalledWith(ALARM_NAMES.SESSION_BACKUP, {
        periodInMinutes: monthly, when: last + monthly * minute,
    });
});

it('respects a disabled choice and clears an existing alarm', async () => {
    data.backupSettings = { enabled: false, frequency: 'monthly' };
    expect(await BackupService.getSettings()).toEqual(data.backupSettings);
    await BackupService.ensureScheduled();
    expect(chrome.alarms.clear).toHaveBeenCalledWith(ALARM_NAMES.SESSION_BACKUP);
    expect(chrome.alarms.create).not.toHaveBeenCalled();
});

it('replaces a distant alarm when a backup is overdue', async () => {
    data.sessionBackups = [snapshot('old', Date.now() - 2 * weekly * minute)];
    (chrome.alarms.get as jest.Mock).mockResolvedValue({
        periodInMinutes: weekly, scheduledTime: Date.now() + weekly * minute,
    });
    await BackupService.ensureScheduled();
    expect(chrome.alarms.create).toHaveBeenCalledWith(ALARM_NAMES.SESSION_BACKUP, {
        periodInMinutes: weekly, when: Date.now() + minute,
    });
});

it.each([false, true])('keeps a correct alarm on wake (last snapshot exists: %s)', async hasSnapshot => {
    const last = Date.now() - 15 * minute;
    if (hasSnapshot) data.sessionBackups = [snapshot('last', last)];
    (chrome.alarms.get as jest.Mock).mockResolvedValue({
        periodInMinutes: weekly, scheduledTime: hasSnapshot ? last + weekly * minute : Date.now() + minute / 2,
    });
    await BackupService.ensureScheduled();
    expect(chrome.alarms.create).not.toHaveBeenCalled();
});

it('includes encrypted archives in the stored snapshot size even without open windows', async () => {
    const captured = await BackupService.capture();
    expect(captured.savedData).toMatchObject({
        groups: savedData.groups, tags: savedData.tags, brain_dump_inbox: data.brain_dump_inbox,
        rss: { folders: [{ name: 'News' }], feeds: [{ title: 'A' }], starred: [{ title: 'Starred' }] },
    });
    expect(captured.savedData?.archives).toEqual(savedData.archivedGroups.archives);
    expect(captured.sizeBytes).toBeGreaterThan(ciphertext.length);
    expect(captured.missingSections).toEqual([]);
});

it('keeps three complete saved-data snapshots through repeated failures and preserves the newest partial one', async () => {
    const oldComplete = snapshot('legacy-complete', 1, { ...savedData, rss: emptyRss });
    const oldIncomplete = snapshot('legacy-partial', 2, savedData);
    expect(isCompleteBackup(oldComplete)).toBe(true);
    expect(isCompleteBackup(oldIncomplete)).toBe(false);
    data.sessionBackups = [oldComplete, oldIncomplete];
    const complete = [oldComplete, await BackupService.capture(), await BackupService.capture()];
    jest.spyOn(RSSService, 'exportBackup').mockRejectedValue(new Error('feed read failed'));
    let latest = oldIncomplete;
    for (let index = 0; index < 12; index++) latest = await BackupService.capture();

    const history = await BackupService.listSnapshots();
    expect(history).toHaveLength(10);
    expect(history.filter(item => item.savedData).map(item => item.id))
        .toEqual([latest.id, complete[2].id, complete[1].id, oldComplete.id]);
    expect(history[0].missingSections).toEqual(['rss']);
    expect(history[0].savedData?.groups).toEqual(savedData.groups);
});

it('keeps a full saved-data copy only in the newest snapshots', async () => {
    for (let i = 0; i < 5; i++) await BackupService.capture();
    const snapshots = data.sessionBackups as BackupSnapshot[];
    expect(snapshots).toHaveLength(5);
    expect(snapshots.map(snapshot => Boolean(snapshot.savedData))).toEqual([false, false, true, true, true]);
    expect(snapshots.slice(-3).map(snapshot => snapshot.savedData?.archives)).toEqual(
        Array(3).fill(savedData.archivedGroups.archives),
    );
});

it('keeps previous snapshots if saving the larger backup hits a storage limit', async () => {
    for (let i = 0; i < 3; i++) await BackupService.capture();
    const history = data.sessionBackups;
    jest.mocked(Storage.set).mockRejectedValueOnce(new Error('Storage quota exceeded'));

    await expect(BackupService.capture()).rejects.toThrow('Storage quota exceeded');
    expect(data.sessionBackups).toEqual(history);
});

it('backs up and restores every note in a 5,000-note inbox above the favicon stripping threshold', async () => {
    const notes = Array.from({ length: 5000 }, (_, i) => ({
        id: `note-${i}`,
        text: `Saved note ${i}`,
        createdAt: i + 1,
        tabContext: { url: 'https://example.com/', title: 'Page', favicon: 'https://example.com/favicon.ico' },
    }));
    data.brain_dump_inbox = notes;

    await BackupService.capture();

    const snapshot = (data.sessionBackups as BackupSnapshot[])[0];
    expect(snapshot.sizeBytes).toBeGreaterThan(50 * 1024);
    expect(snapshot.savedData?.brain_dump_inbox).toEqual(notes);

    data.brain_dump_inbox = [];
    await BackupService.restore(snapshot.id, 'group');
    expect(data.brain_dump_inbox).toEqual(notes);
});

it.each(['group', 'window'] as const)('can replace saved lists and encrypted archives by ID in %s mode', async mode => {
    const keys = ['groups', 'tags', 'projects', 'brain_dump_inbox'] as const;
    const collections = keys.map(key => {
        const [record] = data[key] as NonNullable<BackupSavedData[typeof key]>;
        const backupOnly = { ...record, id: `${record.id}-backup`, ...('name' in record && { name: `${record.name} from backup` }) };
        const currentOnly = { ...record, id: `${record.id}-current` };
        const edited = 'name' in record ? { ...record, name: 'Edited' } : { ...record, text: 'Edited' };
        data[key] = [record, backupOnly];
        return { key, record, backupOnly, currentOnly, edited };
    });
    const archiveStorage = savedData.archivedGroups!;
    const archive = archiveStorage.archives.secret;
    const backupArchive = { ...archive, id: 'backup-archive' };
    const currentArchive = { ...archive, id: 'current-archive' };
    const legacy = snapshot('legacy', 10, {
        ...savedData,
        ...Object.fromEntries(collections.map(({ key }) => [key, data[key]])),
        archivedGroups: { ...archiveStorage, archives: { secret: archive, [backupArchive.id]: backupArchive } },
    });
    data.sessionBackups = [legacy];
    for (const { key, edited, currentOnly } of collections) data[key] = [currentOnly, edited];
    data.archivedGroups = {
        ...archiveStorage,
        archives: { secret: { ...archive, originalGroup: 'edited-ciphertext' }, [currentArchive.id]: currentArchive },
    };
    data.settings = { restoreBehavior: 'removeFromList' };
    data.backupSettings = { enabled: false, frequency: 'weekly' };

    await BackupService.restore(legacy.id, mode, false, { replaceMatching: true });

    for (const { key, record, backupOnly, currentOnly } of collections) {
        const withTimestamp = <T extends object>(value: T) => 'modified' in value ? { ...value, modified: Date.now() } : value;
        expect(data[key]).toEqual([currentOnly, withTimestamp(record), withTimestamp(backupOnly)]);
    }
    expect(data.archivedGroups).toMatchObject({
        archives: { secret: archive, [backupArchive.id]: backupArchive, [currentArchive.id]: currentArchive },
        metadata: { totalArchives: 3 },
    });
    expect(data.archiveSearchIndex).toEqual(expect.arrayContaining(
        [archive, backupArchive].map(({ id }) =>
            expect.objectContaining({ archiveId: id, isProtected: true, tabTitles: [], tabUrls: [] })),
    ));
    expect(data.settings).toEqual({ restoreBehavior: 'removeFromList' });
    expect(data.backupSettings).toEqual({ enabled: false, frequency: 'weekly' });
});

it.each(['group', 'window'] as const)('keeps edited feed folders and subscriptions while restoring missing stars in %s mode', async mode => {
    const backupFolder = { id: 'backup-folder', name: 'Science', order: 1 };
    const currentFolder = { ...backupFolder, id: 'current-folder', name: 'Current folder', order: 2 };
    const backupFeed = {
        ...rssFeed, id: 'backup-feed', url: 'https://b.example/feed',
        folderId: backupFolder.id, category: backupFolder.name, unreadCount: 3,
    };
    const currentFeed = {
        ...backupFeed, id: 'current-feed', url: 'https://c.example/feed', folderId: currentFolder.id, unreadCount: 0,
    };
    const backupArticle = { ...starredArticle, id: 'feed:3', guid: '3', title: 'From backup', link: 'https://a.example/3' };
    const currentArticle = { ...starredArticle, id: 'feed:4', guid: '4', title: 'New star', link: 'https://a.example/4' };
    data.rssFolders = [rssFolder, backupFolder];
    data.rssFeeds = [rssFeed, backupFeed];
    (data.rssArticles as Record<string, RSSArticle[]>).feed.push(backupArticle);
    await BackupService.capture();
    const snapshot = (data.sessionBackups as BackupSnapshot[])[0];

    const editedFolder = { ...rssFolder, name: 'Renamed' };
    const editedFeed = { ...rssFeed, url: 'https://changed.example/feed', title: 'Edited', isPinned: true };
    const editedArticle = { ...starredArticle, title: 'Edited', isStarred: false, isRead: false };
    data.rssFolders = [editedFolder, currentFolder];
    data.rssFeeds = [editedFeed, currentFeed];
    data.rssArticles = { feed: [editedArticle, currentArticle] };
    data.rssSettings = { defaultPollIntervalMinutes: 30 };

    await BackupService.restore(snapshot.id, mode);

    expect(data.rssFolders).toHaveLength(3);
    expect(data.rssFolders).toEqual(expect.arrayContaining([editedFolder, backupFolder, currentFolder]));
    expect(data.rssFeeds).toHaveLength(3);
    expect(data.rssFeeds).toEqual(expect.arrayContaining([
        editedFeed, expect.objectContaining({ id: backupFeed.id, unreadCount: 0 }), currentFeed,
    ]));
    const articles = (data.rssArticles as Record<string, RSSArticle[]>).feed;
    expect(articles).toHaveLength(3);
    expect(articles).toEqual(expect.arrayContaining([{ ...editedArticle, isStarred: true }, backupArticle, currentArticle]));
    expect(data.rssSettings).toEqual({ defaultPollIntervalMinutes: 30 });

    await BackupService.restore(snapshot.id, mode, false, { replaceMatching: true });
    expect(data.rssFolders).toEqual(expect.arrayContaining([rssFolder, backupFolder, currentFolder]));
    expect(data.rssFeeds).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: rssFeed.id, title: rssFeed.title, url: rssFeed.url, isPinned: false, unreadCount: 0 }),
        currentFeed,
    ]));
    expect(data.rssArticles).toMatchObject({ feed: expect.arrayContaining([starredArticle, backupArticle, currentArticle]) });
});

it.each(['group', 'window'] as const)('restores Group Memory in %s mode and respects permanent removals made before capture', async mode => {
    const makeTab = (id: string, groupId: string) => ({ id, groupId, url: `https://example.com/${id}`, title: id, timestamp: 1 });
    const clicked = makeTab('clicked', 'open');
    const kept = makeTab('kept', 'edited');
    const deleted = makeTab('deleted', 'edited');
    const openGroup = { ...savedData.groups[0], id: 'open', tabs: [clicked] };
    const editedGroup = { ...savedData.groups[0], id: 'edited', tabs: [kept, deleted] };
    const trimmedGroup = { ...editedGroup, tabs: [kept] };
    data.groups = [openGroup, editedGroup];
    data.settings = { restoreBehavior: 'removeFromList', groupMemoryEnabled: true, groupMemoryAutoRemember: true };
    data['slack_mirror:open'] = { channel: 'channel', ts: '123', accountId: 'account' };
    await restoreSavedTabWithBehavior({ url: clicked.url, tabId: clicked.id, groupId: openGroup.id, groups: [openGroup, editedGroup] });
    await GroupMemoryStorageService.rememberGroup(editedGroup);
    data.groups = [trimmedGroup];
    await GroupMemoryStorageService.reconcilePermanentGroupChanges([trimmedGroup], [editedGroup.id]);

    const memory = await GroupMemoryStorageService.getMemory();
    await BackupService.capture();
    const snapshot = (data.sessionBackups as BackupSnapshot[])[0];
    const capturedMemory = snapshot.savedData?.groupMemory;
    expect(capturedMemory?.urlIndex).toEqual(memory.urlIndex);
    expect(capturedMemory?.groups[openGroup.id]).not.toHaveProperty('integrationState');

    delete data.groupMemory;
    await GroupMemoryStorageService.rememberGroup(editedGroup);
    const later = makeTab('later', 'later');
    await GroupMemoryStorageService.rememberGroup({ ...savedData.groups[0], id: 'later', tabs: [later] });
    const laterMemory = await GroupMemoryStorageService.findGroupByUrl(later.url);
    await BackupService.restore(snapshot.id, mode, false, { replaceMatching: true });

    expect(data.groupMemory).toEqual({
        groups: { ...capturedMemory?.groups, later: laterMemory },
        urlIndex: { ...memory.urlIndex, [later.url]: 'later' },
    });
    expect(await GroupMemoryStorageService.findGroupByUrl(clicked.url)).toMatchObject({ id: openGroup.id });
    expect(data['slack_mirror:open']).toEqual({ channel: 'channel', ts: '123', accountId: 'account' });
    expect(await GroupMemoryStorageService.findGroupByUrl(deleted.url)).toBeNull();
});

it('restores saved data from snapshots created before Group Memory was backed up', async () => {
    const snapshot: BackupSnapshot = {
        id: 'before-group-memory', timestamp: 1, totalTabs: 0, totalGroups: 0, sizeBytes: 100,
        windows: [], savedData,
    };
    data.sessionBackups = [snapshot];
    data.groups = [];
    await GroupMemoryStorageService.rememberGroup({ ...savedData.groups[0], id: 'later' });
    const memory = await GroupMemoryStorageService.getMemory();

    await BackupService.restore(snapshot.id, 'group');

    expect(data.groups).toEqual(savedData.groups.map(group => ({ ...group, modified: Date.now() })));
    expect(data.groupMemory).toEqual(memory);
});

it('still opens a legacy snapshot and leaves saved data untouched', async () => {
    const before = JSON.parse(JSON.stringify(data));
    data.sessionBackups = [{
        id: 'legacy', timestamp: 1, totalTabs: 1, totalGroups: 0, sizeBytes: 100,
        windows: [{ id: 1, focused: false, tabGroups: [], tabs: [{ url: 'https://example.com', title: 'Example', pinned: true, groupId: -1, index: 0 }] }],
    }];
    await BackupService.restore('legacy', 'window');
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://example.com', pinned: true, windowId: 50, index: 0, active: true });
    for (const [key, value] of Object.entries(before)) expect(data[key]).toEqual(value);
});
