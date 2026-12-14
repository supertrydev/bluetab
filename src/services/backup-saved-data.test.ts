import { BackupService } from './backup-service';
import { restoreSavedTabWithBehavior } from './saved-tab-actions';
import { GroupMemoryStorageService } from '@/utils/group-memory-storage';
import { Storage } from '@/utils/storage';
import { ALARM_NAMES } from '@/config/alarms';
import type { BackupSnapshot, BackupSavedData } from '@/types/productivity';
import type { RSSArticle, RSSFeed } from '@/types/rss';

let data: Record<string, unknown>;
const savedData: BackupSavedData = {
    groups: [{ id: 'g', name: 'Saved work', tabs: [], created: 1, modified: 1 }],
    tags: [{ id: 'tag', name: 'Work', color: 'blue', created: 1 }],
    projects: [{ id: 'project', name: 'Work', color: 'blue', icon: 'folder', searchScope: 'project', created: 1, modified: 1 }],
    brain_dump_inbox: [],
    archivedGroups: {
        archives: {
            secret: {
                id: 'secret', originalGroup: 'stored-ciphertext-do-not-decrypt',
                protection: { passwordProtected: true, encryptionIv: 'iv', encryptionSalt: 'salt', passwordHash: 'hash' },
                metadata: { archivedDate: 1, accessCount: 0, restoredCount: 0 },
                version: '1.0.0', checksum: 'checksum',
            },
        },
        metadata: { totalArchives: 1, totalSizeBytes: 100, version: '1.0.0' },
    },
};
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
    jest.spyOn(Storage, 'get').mockImplementation(async key => JSON.parse(JSON.stringify(data[key] ?? null)));
    jest.spyOn(Storage, 'set').mockImplementation(async (key, value) => { data[key] = JSON.parse(JSON.stringify(value)); });
    (chrome.windows.getAll as jest.Mock).mockResolvedValue([]);
    (chrome.alarms.get as jest.Mock).mockResolvedValue(undefined);
    (chrome.windows.create as jest.Mock).mockResolvedValue({ id: 50 });
    (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 51 });
    if (!globalThis.crypto?.randomUUID) Object.defineProperty(globalThis, 'crypto', { value: { randomUUID: () => 'snapshot-id' }, configurable: true });
});
afterEach(() => jest.restoreAllMocks());

it('defaults untouched users to enabled monthly and installs the monthly alarm', async () => {
    expect(await BackupService.getSettings()).toEqual({ enabled: true, frequency: 'monthly' });
    await BackupService.ensureScheduled();
    expect(chrome.alarms.create).toHaveBeenCalledWith(ALARM_NAMES.SESSION_BACKUP, { periodInMinutes: 43200 });
    expect(data.backupSettings).toBeUndefined();
});

it('respects explicit choices, including disabled with the former default frequency', async () => {
    data.backupSettings = { enabled: false, frequency: 'daily' };
    expect(await BackupService.getSettings()).toEqual(data.backupSettings);
    await BackupService.ensureScheduled();
    expect(chrome.alarms.clear).toHaveBeenCalledWith(ALARM_NAMES.SESSION_BACKUP);
    expect(chrome.alarms.create).not.toHaveBeenCalled();
});

it('does not postpone the backup on every worker wake', async () => {
    (chrome.alarms.get as jest.Mock).mockResolvedValue({ periodInMinutes: 43200 });
    await BackupService.ensureScheduled();
    expect(chrome.alarms.create).not.toHaveBeenCalled();
});

it('captures saved data even with no open windows, preserving encrypted archives exactly', async () => {
    await BackupService.capture();
    const snapshot = (data.sessionBackups as BackupSnapshot[])[0];
    const { rss, ...rest } = snapshot.savedData!;
    expect(rest).toEqual({ ...savedData, brain_dump_inbox: data.brain_dump_inbox });
    expect(rss).toMatchObject({ folders: [{ name: 'News' }], feeds: [{ title: 'A' }], starred: [{ title: 'Starred' }] });
    expect(snapshot.savedData?.archivedGroups?.archives.secret.originalGroup).toBe('stored-ciphertext-do-not-decrypt');
});

it('keeps a full saved-data copy only in the newest snapshots', async () => {
    for (let i = 0; i < 5; i++) await BackupService.capture();
    const snapshots = data.sessionBackups as BackupSnapshot[];
    expect(snapshots).toHaveLength(5);
    expect(snapshots.map(snapshot => Boolean(snapshot.savedData))).toEqual([false, false, true, true, true]);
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

it.each(['group', 'window'] as const)('restores saved lists and encrypted archives by ID in %s mode', async mode => {
    const keys = ['groups', 'tags', 'projects', 'brain_dump_inbox'] as const;
    const collections = keys.map(key => {
        const [record] = data[key] as BackupSavedData[typeof key];
        const backupOnly = { ...record, id: `${record.id}-backup` };
        const currentOnly = { ...record, id: `${record.id}-current` };
        const edited = 'name' in record ? { ...record, name: 'Edited' } : { ...record, text: 'Edited' };
        data[key] = [record, backupOnly];
        return { key, record, backupOnly, currentOnly, edited };
    });
    const archiveStorage = savedData.archivedGroups!;
    const archive = archiveStorage.archives.secret;
    const backupArchive = { ...archive, id: 'backup-archive' };
    const currentArchive = { ...archive, id: 'current-archive' };
    data.archivedGroups = { ...archiveStorage, archives: { secret: archive, [backupArchive.id]: backupArchive } };
    await BackupService.capture();
    const snapshot = (data.sessionBackups as BackupSnapshot[])[0];
    for (const { key, edited, currentOnly } of collections) data[key] = [currentOnly, edited];
    data.archivedGroups = {
        ...archiveStorage,
        archives: { secret: { ...archive, originalGroup: 'edited-ciphertext' }, [currentArchive.id]: currentArchive },
    };
    data.settings = { restoreBehavior: 'removeFromList' };
    data.backupSettings = { enabled: false, frequency: 'weekly' };

    await BackupService.restore(snapshot.id, mode);

    for (const { key, record, backupOnly, currentOnly } of collections) {
        expect(data[key]).toEqual([record, backupOnly, currentOnly]);
    }
    expect(data.archivedGroups).toMatchObject({
        archives: { secret: archive, [backupArchive.id]: backupArchive, [currentArchive.id]: currentArchive },
        metadata: { totalArchives: 3 },
    });
    expect(data.archiveSearchIndex).toEqual(expect.arrayContaining(
        [archive, backupArchive, currentArchive].map(({ id }) =>
            expect.objectContaining({ archiveId: id, isProtected: true, tabTitles: [], tabUrls: [] })),
    ));
    expect(data.settings).toEqual({ restoreBehavior: 'removeFromList' });
    expect(data.backupSettings).toEqual({ enabled: false, frequency: 'weekly' });
});

it.each(['group', 'window'] as const)('restores feed folders, subscriptions and starred articles by ID in %s mode', async mode => {
    const backupFolder = { id: 'backup-folder', name: 'Science', order: 1 };
    const currentFolder = { ...backupFolder, id: 'current-folder', order: 2 };
    const backupFeed = {
        ...rssFeed, id: 'backup-feed', url: 'https://b.example/feed',
        folderId: backupFolder.id, category: backupFolder.name, unreadCount: 3,
    };
    const currentFeed = { ...backupFeed, id: 'current-feed', folderId: currentFolder.id, unreadCount: 0 };
    const backupArticle = { ...starredArticle, id: 'feed:3', guid: '3', title: 'From backup', link: 'https://a.example/3' };
    const currentArticle = { ...starredArticle, id: 'feed:4', guid: '4', title: 'New star', link: 'https://a.example/4' };
    data.rssFolders = [rssFolder, backupFolder];
    data.rssFeeds = [rssFeed, backupFeed];
    (data.rssArticles as Record<string, RSSArticle[]>).feed.push(backupArticle);
    await BackupService.capture();
    const snapshot = (data.sessionBackups as BackupSnapshot[])[0];

    data.rssFolders = [{ ...rssFolder, name: 'Renamed' }, currentFolder];
    data.rssFeeds = [{ ...rssFeed, url: 'https://changed.example/feed', title: 'Edited', isPinned: true }, currentFeed];
    data.rssArticles = { feed: [{ ...starredArticle, title: 'Edited', isStarred: false, isRead: false }, currentArticle] };
    data.rssSettings = { defaultPollIntervalMinutes: 30 };

    await BackupService.restore(snapshot.id, mode);

    expect(data.rssFolders).toHaveLength(3);
    expect(data.rssFolders).toEqual(expect.arrayContaining([rssFolder, backupFolder, currentFolder]));
    expect(data.rssFeeds).toHaveLength(3);
    expect(data.rssFeeds).toEqual(expect.arrayContaining([
        { ...rssFeed, unreadCount: 0 }, { ...backupFeed, unreadCount: 0 }, currentFeed,
    ]));
    const articles = (data.rssArticles as Record<string, RSSArticle[]>).feed;
    expect(articles).toHaveLength(3);
    expect(articles).toEqual(expect.arrayContaining([starredArticle, backupArticle, currentArticle]));
    expect(data.rssSettings).toEqual({ defaultPollIntervalMinutes: 30 });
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
    expect(snapshot.savedData?.groupMemory).toEqual(memory);

    delete data.groupMemory;
    await GroupMemoryStorageService.rememberGroup(editedGroup);
    const later = makeTab('later', 'later');
    await GroupMemoryStorageService.rememberGroup({ ...savedData.groups[0], id: 'later', tabs: [later] });
    const laterMemory = await GroupMemoryStorageService.findGroupByUrl(later.url);
    await BackupService.restore(snapshot.id, mode);

    expect(data.groupMemory).toEqual({
        groups: { ...memory.groups, later: laterMemory },
        urlIndex: { ...memory.urlIndex, [later.url]: 'later' },
    });
    expect(await GroupMemoryStorageService.findGroupByUrl(clicked.url)).toMatchObject({
        id: openGroup.id,
        integrationState: { slackMirror: data['slack_mirror:open'] },
    });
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

    expect(data.groups).toEqual(savedData.groups);
    expect(data.groupMemory).toEqual(memory);
});

it('still opens a legacy snapshot and leaves saved data untouched', async () => {
    const before = JSON.parse(JSON.stringify(data));
    data.sessionBackups = [{
        id: 'legacy', timestamp: 1, totalTabs: 1, totalGroups: 0, sizeBytes: 100,
        windows: [{ id: 1, focused: false, tabGroups: [], tabs: [{ url: 'https://example.com', title: 'Example', pinned: true, groupId: -1, index: 0 }] }],
    }];
    await BackupService.restore('legacy', 'window');
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://example.com', pinned: true, windowId: 50 });
    for (const [key, value] of Object.entries(before)) expect(data[key]).toEqual(value);
});
