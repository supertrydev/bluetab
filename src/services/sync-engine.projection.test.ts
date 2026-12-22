import type { ArchivedGroup, ArchiveStorage } from '@/types/archive';
import type { TabGroup } from '@/types/models';
import type { RSSArticle, RSSFeed, RSSFolder } from '@/types/rss';
import type { SyncDelta, SyncPushRequest, SyncSnapshotResponse, SyncSnapshotUploadRequest } from '@/types/sync';

jest.mock('./sync-realtime', () => ({ SyncRealtime: {
  initializeRealtime: jest.fn(), ensurePollingAlarm: jest.fn(), shutdownRealtime: jest.fn(),
} }));
jest.mock('./auth-service', () => ({ AuthService: {} }));
jest.mock('@/utils/auth-state', () => ({ getAccessToken: async () => 'token', getAuthState: async () => ({ isLoggedIn: true }) }));
jest.mock('./integration-service', () => ({ pushAutoSyncDeltas: jest.fn() }));
jest.mock('./rss-host-permissions', () => ({ assertFeedHostAccess: async () => {} }));

class FakeServer {
  deltas: SyncDelta[] = [];
  snapshots = new Map<string, NonNullable<SyncSnapshotResponse['snapshots']>[number]>();
  requests: Array<{ path: string; body: string; keys: string | null }> = [];
  rejectPush = false;
  /** Devices of the signed-in account. */
  devices: string[] = [];
  rejectSnapshotAfter = Infinity;
  feedXml = '<rss><channel><title>Feed</title><item><guid>private-guid</guid><title>Article</title></item></channel></rss>';

  fetch = async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const body = String(init?.body ?? '');
    if (url.hostname !== 'supertry.net') return new Response(this.feedXml);
    this.requests.push({ path: url.pathname, body, keys: url.searchParams.get('keys') });
    switch (url.pathname) {
      case '/api/sync/push': {
        if (this.rejectPush) return Response.json({ success: false, error: 'Unavailable' }, { status: 503 });
        const { deviceId, deltas } = JSON.parse(body) as SyncPushRequest;
        const accepted = deltas.map((delta, index) => {
          const seq = this.deltas.length + 1;
          this.deltas.push({
            ...delta, seq, deviceId, id: String(seq), userId: 'user', serverTimestamp: Date.now(),
          });
          return { index, seq };
        });
        return Response.json({ success: true, accepted });
      }
      case '/api/sync/pull': {
        const since = Number(url.searchParams.get('since'));
        const limit = Number(url.searchParams.get('limit'));
        const deltas = this.deltas.filter(delta =>
          delta.seq > since && delta.deviceId !== url.searchParams.get('deviceId'));
        return Response.json({
          success: true, deltas: deltas.slice(0, limit), hasMore: deltas.length > limit,
          currentSeq: this.deltas.length,
        });
      }
      case '/api/sync/snapshot': {
        if (init?.method === 'POST') {
          if (this.rejectSnapshotAfter-- <= 0) {
            return Response.json({ success: false, error: 'Rate limited' }, { status: 429 });
          }
          // Same rule as the server: a snapshot is as new as the changes its device has seen.
          const { deviceId, appliedSeq, snapshots } = JSON.parse(body) as SyncSnapshotUploadRequest;
          const unseen = this.deltas.find(delta => delta.deviceId !== deviceId && delta.seq > appliedSeq);
          const seq = unseen ? unseen.seq - 1 : this.deltas.length;
          for (const snapshot of snapshots) {
            if ((this.snapshots.get(snapshot.storageKey)?.seq ?? 0) > seq) continue;
            this.snapshots.set(snapshot.storageKey, { ...snapshot, seq });
          }
          return Response.json({ success: true, inserted: snapshots.length });
        }
        const keys = url.searchParams.get('keys')?.split(',');
        const snapshots = [...this.snapshots.values()].filter(s => !keys || keys.includes(s.storageKey));
        return Response.json({ success: true, snapshots });
      }
      case '/api/sync/auto-setup': {
        if (init?.method === 'POST') this.devices.push(JSON.parse(body).deviceId);
        return Response.json({
          success: true, keySalt: 'salt', currentSeq: this.deltas.length, isNewUser: true, isNewDevice: true,
          devices: this.devices.map(deviceId => ({ deviceId })),
        });
      }
      default:
        throw new Error('Unexpected sync endpoint');
    }
  };
}

function device(deviceId: string, lastSeq = 0) {
  const values = new Map<string, unknown>([
    ['syncLastSeq', lastSeq], ['syncProjectedBaseline', { deviceId, throughSeq: 0 }],
  ]);
  let engine!: typeof import('./sync-engine');
  let applier!: typeof import('./delta-applier');
  let tracker!: typeof import('./delta-tracker');
  let rss!: typeof import('./rss-service');
  let archive!: typeof import('@/utils/archive-storage');
  let archiveService!: typeof import('./archive-service');
  let passwordManager!: typeof import('@/utils/password-manager');
  let inboxLock!: typeof import('@/utils/brain-dump-lock');
  let unlocked = true;
  let encryption!: typeof import('./sync-crypto');
  const storage = {
    get: async (key: string) => structuredClone(values.get(key) ?? null),
    withKeyLock: async (_key: string, write: () => Promise<unknown>) => write(),
    set: async (key: string, value: unknown) => storage.setMany({ [key]: value }),
    setMany: async (writes: Record<string, unknown>) => {
      const changes = Object.fromEntries(Object.entries(writes).map(([key, newValue]) => {
        const oldValue = values.get(key);
        values.set(key, structuredClone(newValue));
        return [key, { oldValue, newValue }];
      }));
      tracker.processStorageChange(changes, 'local');
    },
    remove: async (key: string) => { values.delete(key); },
    atomicUpdate: async (key: string, update: (value: unknown) => unknown, fallback: unknown, options?: { skipUnchanged?: boolean }) => {
      const current = structuredClone(values.get(key) ?? fallback);
      const next = await update(current);
      if (next !== current || !options?.skipUnchanged) await storage.set(key, next);
      return next;
    },
  };
  jest.isolateModules(() => {
    jest.doMock('@/utils/storage', () => ({ Storage: storage }));
    jest.doMock('./sync-crypto', () => {
      const key = require('node:crypto').createSecretKey(Buffer.alloc(32, 42));
      const encrypt = async (value: unknown) => {
        const { createCipheriv, randomBytes } = require('node:crypto');
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()]);
        return { encryptedData: ciphertext.toString('base64'), iv: iv.toString('base64') };
      };
      const decrypt = async (ciphertext: string, iv: string) => {
        const { createDecipheriv } = require('node:crypto');
        const bytes = Buffer.from(ciphertext, 'base64');
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
        decipher.setAuthTag(bytes.subarray(-16));
        return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(0, -16)), decipher.final()]).toString());
      };
      return {
        encryptDelta: encrypt, encryptSnapshot: encrypt, decryptSnapshot: decrypt, decryptDelta: decrypt,
        hasCachedKey: () => unlocked, clearCachedKey: () => { unlocked = false; },
        deriveSyncKey: async () => { unlocked = true; return true; },
        initializeEncryption: jest.fn(), autoRestoreKeyFromSession: async () => unlocked, clearAllSyncSession: jest.fn(),
      };
    });
    engine = require('./sync-engine');
    applier = require('./delta-applier');
    tracker = require('./delta-tracker');
    rss = require('./rss-service');
    archive = require('@/utils/archive-storage');
    archiveService = require('./archive-service');
    passwordManager = require('@/utils/password-manager');
    inboxLock = require('@/utils/brain-dump-lock');
    encryption = require('./sync-crypto');
  });
  applier.setLocalDeviceId(deviceId);
  const generated: import('./delta-tracker').GeneratedDelta[] = [];
  tracker.onDeltasGenerated(deltas => generated.push(...deltas));
  return { deviceId, values, engine, applier, tracker, generated, rss: rss.RSSService,
    archive: archive.ArchiveStorageService, archiveService: archiveService.ArchiveService,
    passwordManager: passwordManager.PasswordManager, encryption, storage, inboxLock,
    lock: () => { unlocked = false; },
  };
}

let server: FakeServer;
beforeEach(() => {
  server = new FakeServer();
  jest.spyOn(globalThis, 'fetch').mockImplementation(server.fetch as typeof fetch);
  for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

it('does not restore an entity deleted after the last snapshot upload', async () => {
  const a = device('a');
  const b = device('b');
  const tag = { id: 'deleted-tag', name: 'Old tag' };
  a.values.set('tags', [tag]);
  b.values.set('tags', [tag]);
  await b.engine.uploadSnapshots();

  const deleted = await b.encryption.encryptDelta({ entityId: tag.id, entityOp: 'delete', data: null });
  await server.fetch('https://supertry.net/api/sync/push', { body: JSON.stringify({
    deviceId: 'b',
    deltas: [{ storageKey: 'tags', entityOp: 'delete', entityId: tag.id,
      encryptedPayload: deleted.encryptedData, payloadIv: deleted.iv, clientTimestamp: 1 }],
  }) });
  expect(await a.engine.pull()).toMatchObject({ success: true, applied: 1 });
  expect(a.values.get('tags')).toEqual([]);
  expect(server.requests.filter(r => r.path.endsWith('/snapshot') && !r.body)
    .every(r => !r.keys?.split(',').includes('archivedGroups'))).toBe(true);
});

const FEED_URL = 'https://private-subscription.example/news';
const OTHER_FEED = 'https://other-subscription.example/news';
const ARTICLE_GUID = 'private-guid';

async function pushChanges(from: ReturnType<typeof device>) {
  // Resolving article identities may wait on the feed storage read.
  await new Promise(resolve => setImmediate(resolve));
  const deltas = await from.tracker.encryptGeneratedDeltas(from.generated.splice(0));
  const queue = { entries: deltas.map((delta, i) => ({ delta, id: String(i), retryCount: 0 })) };
  from.values.set('syncOutboundQueue', queue);
  expect(await from.engine.push()).toMatchObject({ success: true, pushed: deltas.length });
  return deltas;
}

async function pushAndPull(from: ReturnType<typeof device>, to: ReturnType<typeof device>) {
  const deltas = await pushChanges(from);
  expect(await to.engine.pull()).toMatchObject({ success: true });
  expect(to.generated).toEqual([]);
  return deltas;
}

function archiveGroup(id: string): TabGroup {
  return {
    id, name: 'Group ' + id, created: 1, modified: 1,
    tabs: [{ id: 'tab', url: 'https://archived.example/', title: 'Archived tab', timestamp: 1, groupId: id }],
  };
}

it('does not bring back what another device deleted when this device pushes before it pulls', async () => {
  const a = device('a');
  const b = device('b');
  const tag = (id: string) => ({ id, name: id, color: '#000', created: 1 });
  for (const d of [a, b]) {
    d.values.set('tags', [tag('deleted-on-a'), tag('kept')]);
    d.values.set('archivedGroups', await (async () => {
      await d.archiveService.createArchive(archiveGroup('old-archive'), { groupId: 'old-archive' });
      return d.values.get('archivedGroups');
    })());
    d.generated.length = 0;
  }
  await a.storage.set('tags', [tag('kept')]);
  await a.archive.removeArchive('old-archive');
  await pushChanges(a);

  // B changes something else and syncs: its push, and the snapshot after it, come before the pull.
  await b.storage.set('tags', [tag('deleted-on-a'), tag('kept'), tag('new-on-b')]);
  await pushChanges(b);
  expect(await b.engine.pull()).toMatchObject({ success: true });
  expect((b.values.get('tags') as { id: string }[]).map(t => t.id)).toEqual(['kept', 'new-on-b']);
  expect(Object.keys((await b.archive.getArchives()).archives)).toEqual([]);

  expect(await a.engine.sync()).toMatchObject({ success: true });
  expect((a.values.get('tags') as { id: string }[]).map(t => t.id)).toEqual(['kept', 'new-on-b']);
  expect(Object.keys((await a.archive.getArchives()).archives)).toEqual([]);
});

it('syncs feed and folder changes, preserving local article state and keeping identifiers out of Cloud Sync traffic and logs', async () => {
  const a = device('a');
  const b = device('b');
  const folder = await a.rss.createFolder('Private Folder');
  const aFeed = await a.rss.subscribeFeed(FEED_URL, { folderId: folder.id });

  expect((await pushAndPull(a, b)).map(d => d.storageKey)).toEqual(['rssFolders', 'rssFeeds']);
  const [bFeed] = await b.rss.getFeeds();
  const [bFolder] = await b.rss.getFolders();
  expect(bFeed).toMatchObject({ url: FEED_URL, folderId: bFolder.id, unreadCount: 0, lastFetchedAt: 0 });
  expect(bFolder.id).not.toBe(folder.id);
  expect(bFeed.id).not.toBe(aFeed.id);

  await b.rss.refreshAllFeeds({ force: true });
  const [bArticle] = await b.rss.getArticles(bFeed.id);
  await b.rss.setArticlesRead([bArticle.id], true);
  await b.rss.setArticleContent(bFeed.id, bArticle.id, 'private reader copy');
  expect(await pushChanges(b)).toEqual([]);

  const [aArticle] = await a.rss.getArticles(aFeed.id);
  await a.rss.toggleStar(aArticle.id, aFeed.id);
  const [starred] = await pushAndPull(a, b);
  expect(starred.storageKey).toBe('rssStarred');
  expect(await b.rss.getArticles(bFeed.id)).toEqual([expect.objectContaining({
    id: bArticle.id, isRead: true, isStarred: true,
  })]);
  expect(await b.rss.getArticleContent(bArticle)).toBe('private reader copy');

  await b.rss.toggleStar(bArticle.id, bFeed.id);
  await pushAndPull(b, a);
  expect(await a.rss.getArticles(aFeed.id)).toEqual([expect.objectContaining({
    id: aArticle.id, isRead: false, isStarred: false,
  })]);

  await a.rss.renameFolder(folder.id, 'Renamed Folder');
  await a.rss.updateFeedSettings(aFeed.id, { title: 'Renamed feed' });
  await pushAndPull(a, b);
  expect(await b.rss.getFolders()).toEqual([expect.objectContaining({ name: 'Renamed Folder' })]);
  expect(await b.rss.getFeeds()).toEqual([expect.objectContaining({ title: 'Renamed feed', category: 'Renamed Folder' })]);

  await a.rss.deleteFolder(folder.id);
  await pushAndPull(a, b);
  expect(await b.rss.getFolders()).toEqual([]);
  expect((await b.rss.getFeeds())[0].folderId).toBeUndefined();
  expect(await b.rss.getArticles(bFeed.id)).toHaveLength(1);

  await a.rss.unsubscribeFeed(aFeed.id);
  await pushAndPull(a, b);
  expect(await b.rss.getFeeds()).toEqual([]);
  expect(await b.rss.getArticles(bFeed.id)).toEqual([]);
  expect(await b.rss.getArticleContent(bArticle)).toBeUndefined();
  expect(server.deltas.filter(d => d.storageKey.startsWith('rss')).every(d => !('entityId' in d))).toBe(true);
  expect(JSON.stringify(server.requests.map(r => r.body))).not.toMatch(/private-subscription|Private Folder|private-guid|private reader copy/);
  const logs = ['log', 'warn', 'error'].flatMap(level => jest.mocked(console[level as 'log']).mock.calls);
  expect(JSON.stringify(logs)).not.toMatch(/private-subscription|Private Folder|private-guid|private reader copy/);
});

it('queues a star for an unknown feed through a later pull and can cancel it before the feed arrives', async () => {
  const a = device('a');
  const b = device('b');
  const feed = await a.rss.subscribeFeed(FEED_URL);
  const [article] = await a.rss.getArticles(feed.id);
  const [feedDelta] = a.generated.splice(0);

  await a.rss.toggleStar(article.id, feed.id);
  await pushAndPull(a, b);
  expect(await b.rss.getArticles('all')).toEqual([]);
  expect(b.values.get('rssPendingSyncStars')).toEqual([expect.objectContaining({ guid: ARTICLE_GUID })]);

  // A second pull on a restarted worker can resolve the stored star.
  const restarted = device('b', b.values.get('syncLastSeq') as number);
  restarted.values.set('rssPendingSyncStars', b.values.get('rssPendingSyncStars'));
  a.generated.push(feedDelta);
  await pushAndPull(a, restarted);
  expect(await restarted.rss.getArticles('all')).toEqual([expect.objectContaining({ guid: ARTICLE_GUID, isStarred: true })]);
  expect(restarted.values.get('rssPendingSyncStars')).toEqual([]);

  const c = device('c', server.deltas.length);
  const another = await a.rss.subscribeFeed(OTHER_FEED);
  const [anotherArticle] = await a.rss.getArticles(another.id);
  const [anotherDelta] = a.generated.splice(0);
  await a.rss.toggleStar(anotherArticle.id, another.id);
  await pushAndPull(a, c);
  await a.rss.toggleStar(anotherArticle.id, another.id);
  await pushAndPull(a, c);
  a.generated.push(anotherDelta);
  await pushAndPull(a, c);
  expect(await c.rss.getArticles((await c.rss.getFeeds()).find(f => f.url === OTHER_FEED)!.id)).toEqual([]);
});

it('uses the same URL validation as local backup import', async () => {
  const a = device('a');
  const invalid = 'http://127.0.0.1/news';
  await a.applier.applySnapshot('rssFeeds', [{ id: invalid, url: invalid }]);
  expect(await a.rss.getFeeds()).toEqual([]);
});

it('syncs archive creation, restoration and deletion even when the server rate limits snapshot uploads', async () => {
  const a = device('a');
  const b = device('b');
  const group = archiveGroup('archive1');
  expect(await a.archiveService.createArchive(group, { groupId: group.id })).toMatchObject({ success: true });
  await pushAndPull(a, b);
  const saved = (await b.archive.getArchives()).archives[group.id];
  expect(saved).toMatchObject({ originalGroup: { id: group.id }, checksum: expect.any(String), metadata: { accessCount: 0 } });
  expect(b.values.get('archiveSearchIndex')).toEqual([expect.objectContaining({ archiveId: group.id })]);
  await b.archive.updateAccessMetadata(group.id);
  expect(await pushChanges(b)).toEqual([]);

  server.rejectSnapshotAfter = 0;
  expect(await a.archiveService.restoreArchive({ archiveId: group.id, removeAfterRestore: true })).toMatchObject({ success: true });
  expect((await pushAndPull(a, b)).map(d => d.entityOp)).toContain('delete');
  expect((await b.archive.getArchives()).archives).toEqual({});
  expect(b.values.get('archiveSearchIndex')).toEqual([]);

  server.rejectSnapshotAfter = Infinity;
  expect(await a.archiveService.createArchive(group, { groupId: group.id })).toMatchObject({ success: true });
  await pushAndPull(a, b);
  expect(await b.archiveService.deleteArchive(group.id)).toMatchObject({ success: true });
  await pushAndPull(b, a);
  expect((await a.archive.getArchives()).archives).toEqual({});
});

it('keeps protected archives local through protection changes, snapshots and remote deletes', async () => {
  const a = device('a');
  const b = device('b');
  const group = archiveGroup('archive-protection');
  const password = 'Test-password-42!';
  expect(await a.archiveService.createArchive(group, { groupId: group.id })).toMatchObject({ success: true });
  await pushAndPull(a, b);
  const original = (await a.archive.getArchives()).archives[group.id];
  const protection = await a.passwordManager.setupPasswordProtection(group, password);
  expect(protection.success).toBe(true);
  const protectedArchive: ArchivedGroup = {
    ...original, checksum: undefined, originalGroup: protection.encryptedData!, protection: protection.protection!,
    metadata: { ...original.metadata, lastPasswordChange: Date.now() },
  };
  expect(await a.archive.storeArchive(protectedArchive, { overwrite: true })).toMatchObject({ success: true });
  expect(await pushAndPull(a, b)).toEqual([expect.objectContaining({ storageKey: 'archivedGroups', entityOp: 'delete' })]);
  expect((await b.archive.getArchives()).archives[group.id]).toBeUndefined();

  // Removing the password makes the same archive portable again.
  expect(await a.archive.storeArchive({
    ...original, checksum: undefined, metadata: { ...original.metadata, lastPasswordChange: Date.now() },
  }, { overwrite: true })).toMatchObject({ success: true });
  expect(await pushAndPull(a, b)).toEqual([expect.objectContaining({ storageKey: 'archivedGroups', entityOp: 'add' })]);
  expect((await b.archive.getArchives()).archives[group.id].protection.passwordProtected).toBe(false);

  expect(await b.archive.storeArchive(protectedArchive, { overwrite: true })).toMatchObject({ success: true });
  b.generated.length = 0;
  await b.engine.downloadSnapshots(['archivedGroups']);
  await a.archive.removeArchive(group.id);
  await pushAndPull(a, b);
  expect((await b.archive.getArchives()).archives[group.id]).toMatchObject({ protection: { passwordProtected: true } });
});

it('keeps local archive counters, applies newer archive changes, and skips an archive over quota', async () => {
  const a = device('a');
  const b = device('b');
  const group = archiveGroup('archive-update');
  expect(await a.archiveService.createArchive(group, { groupId: group.id })).toMatchObject({ success: true });
  await pushAndPull(a, b);
  await b.archive.updateAccessMetadata(group.id);
  const latest = (await a.archive.getArchives()).archives[group.id];
  const updated = {
    ...latest, originalGroup: { ...group, name: 'New name', modified: Date.now() + 1000 }, checksum: undefined,
  };
  expect(await a.archive.storeArchive(updated, { overwrite: true })).toMatchObject({ success: true });
  await pushAndPull(a, b);
  expect((await b.archive.getArchives()).archives[group.id]).toMatchObject({
    originalGroup: { name: 'New name' }, metadata: { accessCount: 1, lastAccessed: expect.any(Number) },
  });
  const original = { id: latest.id, originalGroup: latest.originalGroup, metadata: latest.metadata,
    version: latest.version, modified: latest.metadata.archivedDate };
  await b.applier.applySnapshot('archivedGroups', [original]);
  expect((await b.archive.getArchives()).archives[group.id].originalGroup).toMatchObject({ name: 'New name' });

  const c = device('c');
  const filled: ArchiveStorage = {
    archives: { protected: { ...latest, id: 'protected', protection: { passwordProtected: true },
      originalGroup: 'x'.repeat(5 * 1024 * 1024) } },
    metadata: { totalSizeBytes: 5 * 1024 * 1024, totalArchives: 1, version: '1.0.0' },
  };
  c.values.set('archivedGroups', filled);
  const [, snapshot] = [...server.snapshots].find(([key]) => key === 'archivedGroups')!;
  await c.applier.applySnapshot('archivedGroups', await c.encryption.decryptSnapshot(snapshot.encryptedData, snapshot.dataIv));
  expect(c.values.get('archivedGroups')).toEqual(filled);
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('archive storage quota'));
  expect(await c.engine.uploadSnapshots()).toMatchObject({ success: true });
  expect(server.snapshots.get('archivedGroups')).toEqual(snapshot);
});

async function seedOldDevice(d: ReturnType<typeof device>, label: string, distinctUrl: string) {
  d.values.delete('syncProjectedBaseline');
  const folder: RSSFolder = { id: label + '-folder', name: label === 'a' ? 'Common Folder' : 'common folder', order: 0 };
  const feed: RSSFeed = {
    id: label + '-shared', url: FEED_URL, title: label + ' title', category: folder.name, folderId: folder.id,
    format: 'rss2', description: '', siteUrl: FEED_URL, faviconUrl: '', lastFetchedAt: 100,
    nextPollAt: 200, addedAt: 1, pollIntervalMinutes: 30, isPinned: false, notificationsEnabled: false, unreadCount: 1,
  };
  const star: RSSArticle = {
    id: feed.id + ':' + label, feedId: feed.id, guid: label, title: label, link: FEED_URL,
    description: '', thumbnailUrl: '', pubDate: 1, isRead: true, isStarred: true,
  };
  d.values.set('rssFolders', [folder]);
  d.values.set('rssFeeds', [feed, { ...feed, id: label + '-unique', url: distinctUrl }]);
  d.values.set('rssArticles', { [feed.id]: [star] });
  expect(await d.archiveService.createArchive(archiveGroup(label + '-archive'), { groupId: label + '-archive' })).toMatchObject({ success: true });
  d.generated.length = 0;
}

it.each(['a', 'b'])('recovers skipped 2.2.0 data and converges when %s upgrades first', async first => {
  const a = device('a');
  const b = device('b');
  const bOnlyUrl = 'https://b-only.example/rss';
  await seedOldDevice(a, 'a', OTHER_FEED);
  await seedOldDevice(b, 'b', bOnlyUrl);
  const [early, late] = first === 'a' ? [a, b] : [b, a];
  expect(await early.engine.sync()).toMatchObject({ success: true, pushed: 5 });
  expect(early.values.get('syncProjectedBaseline')).toMatchObject({ deviceId: early.deviceId });

  // The old client ignores every new key but records the high-water mark.
  late.values.set('syncLastSeq', server.deltas.length);
  expect(await late.engine.sync()).toMatchObject({ success: true, pushed: 8 });
  expect(await early.engine.pull()).toMatchObject({ success: true });
  for (const d of [a, b]) {
    expect((await d.rss.getFeeds()).map(f => f.url).sort()).toEqual([FEED_URL, OTHER_FEED, bOnlyUrl].sort());
    expect(await d.rss.getFolders()).toEqual([expect.objectContaining({
      id: d.deviceId + '-folder', name: first === 'a' ? 'common folder' : 'Common Folder',
    })]);
    const feed = (await d.rss.getFeeds()).find(f => f.url === FEED_URL)!;
    expect(feed).toMatchObject({ id: d.deviceId + '-shared', title: late.deviceId + ' title', lastFetchedAt: 100 });
    expect((await d.rss.getArticles(feed.id)).map(a => a.guid).sort()).toEqual(['a', 'b']);
    expect(Object.keys((await d.archive.getArchives()).archives).sort()).toEqual(['a-archive', 'b-archive']);
    expect(await d.engine.sync()).toMatchObject({ success: true, pushed: 0 });
    expect(d.generated).toEqual([]);
  }
});

it.each(['a', 'b'])('keeps the folder, pin and notifications one device gave a shared feed when %s upgrades first', async first => {
  const a = device('a');
  const b = device('b');
  await seedOldDevice(a, 'a', OTHER_FEED);
  await seedOldDevice(b, 'b', OTHER_FEED);
  // Only A organized the shared feed; only B turned its notifications on.
  const shared = (d: typeof a) => (d.values.get('rssFeeds') as RSSFeed[]).find(feed => feed.url === FEED_URL)!;
  a.values.set('rssFeeds', [{ ...shared(a), isPinned: true }]);
  b.values.set('rssFeeds', [{ ...shared(b), category: undefined, folderId: undefined, notificationsEnabled: true }]);
  const [early, late] = first === 'a' ? [a, b] : [b, a];
  expect(await early.engine.sync()).toMatchObject({ success: true });
  expect(await late.engine.sync()).toMatchObject({ success: true });
  expect(await early.engine.pull()).toMatchObject({ success: true });
  for (const d of [a, b]) {
    expect(shared(d)).toMatchObject({ folderId: d.deviceId + '-folder', isPinned: true, notificationsEnabled: true });
  }

  // Once merged, taking the feed out of its folder is a normal change and stays.
  a.generated.length = 0;
  await a.rss.moveFeeds([shared(a).id], undefined);
  await pushChanges(a);
  expect(await b.engine.sync()).toMatchObject({ success: true });
  expect(shared(b).folderId).toBeUndefined();
});

it('replays newer deletes during upgrade and retries a failed baseline push before setting the marker', async () => {
  const a = device('a');
  const b = device('b');
  await seedOldDevice(a, 'a', OTHER_FEED);
  expect(await a.engine.sync()).toMatchObject({ success: true });
  await a.rss.refreshAllFeeds({ force: true, feedIds: ['a-unique'] });
  const [article] = await a.rss.getArticles('a-unique');
  await a.rss.toggleStar(article.id, 'a-unique');
  await pushChanges(a);
  server.rejectSnapshotAfter = 0;
  await a.rss.unsubscribeFeed('a-unique');
  await a.archive.removeArchive('a-archive');
  await pushChanges(a);

  b.values.delete('syncProjectedBaseline');
  b.values.set('syncLastSeq', server.deltas.length);
  b.engine.handleOffline();
  expect(await b.engine.sync()).toMatchObject({ success: false });
  expect(b.values.get('syncProjectedBaseline')).toBeUndefined();
  b.lock();
  await b.engine.handleOnline(true);
  expect(b.values.get('syncProjectedBaseline')).toBeUndefined();

  b.values.set('syncDeviceInfo', { deviceId: 'b', keySalt: 'salt', keySource: 'user-password', iterations: 1 });
  await b.engine.pause();
  expect(await b.engine.restoreSync('password')).toMatchObject({ success: true });
  expect(b.values.get('syncProjectedBaseline')).toBeUndefined();
  server.rejectPush = true;
  await b.engine.resume();
  expect(await b.engine.sync()).toMatchObject({ success: false });
  expect(b.values.get('syncProjectedBaseline')).toBeUndefined();
  expect((await b.rss.getFeeds()).map(f => f.url)).toEqual([FEED_URL]);
  expect((await b.archive.getArchives()).archives).toEqual({});
  expect(b.values.get('rssPendingSyncStars')).toBeUndefined();
  const staged = b.values.get('syncProjectedBaselinePending');
  expect(staged).toBeDefined();

  server.rejectPush = false;
  expect(await b.engine.sync()).toMatchObject({ success: true });
  expect(b.values.get('syncProjectedBaseline')).toEqual(staged);
  expect(b.values.get('syncProjectedBaselinePending')).toBeUndefined();
  await b.engine.shutdown();
});

it('merges direct snapshots before the upgrade and reconciles them afterward', async () => {
  const a = device('a');
  const b = device('b');
  await a.rss.subscribeFeed(OTHER_FEED);
  await pushChanges(a);
  await b.rss.subscribeFeed(FEED_URL);
  b.values.delete('syncProjectedBaseline');
  expect(await b.engine.downloadSnapshots(['rssFeeds'])).toMatchObject({ success: true, restored: 1 });
  expect((await b.rss.getFeeds()).map(feed => feed.url).sort()).toEqual([FEED_URL, OTHER_FEED].sort());
  expect(b.values.get('syncLastSeq')).toBe(0);
  b.values.set('syncProjectedBaseline', { deviceId: b.deviceId, throughSeq: 0 });
  expect(await b.engine.downloadSnapshots(['rssFeeds'])).toMatchObject({ success: true, restored: 1 });
  expect((await b.rss.getFeeds()).map(feed => feed.url)).toEqual([OTHER_FEED]);
});

it('keeps a concurrent local edit when suppressing a projected echo', async () => {
  const a = device('a');
  const b = device('b');
  await a.rss.subscribeFeed(FEED_URL);
  await pushChanges(a);
  const write = b.storage.setMany;
  jest.spyOn(b.storage, 'setMany').mockImplementation(async writes => {
    if (writes.rssFeeds) {
      const [feed] = writes.rssFeeds as RSSFeed[];
      return write({ ...writes, rssFeeds: [{ ...feed, lastFetchedAt: 555 }, {
        ...feed, id: 'local-new', url: OTHER_FEED, title: 'Simultaneous user edit',
      }] });
    }
    return write(writes);
  });
  expect(await b.engine.pull()).toMatchObject({ success: true });
  expect(b.generated).toEqual([expect.objectContaining({
    storageKey: 'rssFeeds', entityId: OTHER_FEED, entityOp: 'add',
  })]);
});

it('limits push batches by count and serialized bytes, allowing a single large delta alone', async () => {
  const a = device('a');
  const prepared = [4_100_000, 4_100_000, 8_100_000, ...Array<number>(101).fill(1)].map((size, index) => ({
    id: String(index), retryCount: 0, delta: {
      storageKey: 'settings', encryptedPayload: 'x'.repeat(size), payloadIv: 'iv', clientTimestamp: 1,
    },
  }));
  a.values.set('syncOutboundQueue', { entries: prepared });
  expect(await a.engine.push()).toMatchObject({ success: true, pushed: 104 });
  const bodies = server.requests.filter(r => r.path.endsWith('/push')).map(r => r.body);
  expect(bodies.map(body => JSON.parse(body).deltas.length)).toEqual([1, 1, 1, 100, 1]);
  expect(bodies.map(body => Buffer.byteLength(body) < 8_000_000)).toEqual([true, true, false, true, true]);
});

it('splits full snapshots and reports a partial 429, then retries after the next push', async () => {
  const a = device('a');
  a.values.set('groups', [{ id: 'large', data: 'x'.repeat(3_300_000) }]);
  a.values.set('projects', [{ id: 'also-large', data: 'y'.repeat(3_300_000) }]);
  server.rejectSnapshotAfter = 1;
  expect(await a.engine.uploadSnapshots()).toMatchObject({ success: false, uploaded: 1, error: 'Rate limited' });
  const bodies = server.requests.filter(r => r.path.endsWith('/snapshot') && r.body).map(r => r.body);
  expect(bodies).toHaveLength(2);
  expect(bodies.every(body => Buffer.byteLength(body) < 8_000_000)).toBe(true);
  expect(server.snapshots.has('groups')).toBe(true);
  expect(server.snapshots.has('projects')).toBe(false);

  server.rejectSnapshotAfter = Infinity;
  await a.storage.set('settings', { syncUpdate: true });
  await pushChanges(a);
  expect(server.snapshots.has('projects')).toBe(true);
});

it('waits for a concurrent Brain Dump inbox capture before reading the inbox for a delta', async () => {
  const a = device('a');
  const local = { id: 'local', text: 'Captured while syncing' };
  const remote = { id: 'remote', text: 'From another device' };
  let releaseCapture!: () => void;
  let inboxRead!: () => void;
  const captureStarted = new Promise<void>(resolve => { inboxRead = resolve; });
  const captureCanFinish = new Promise<void>(resolve => { releaseCapture = resolve; });
  const capture = a.inboxLock.withInboxWriteLock(async () => {
    const previous = await a.storage.get('brain_dump_inbox') as unknown[] ?? [];
    inboxRead();
    await captureCanFinish;
    await a.storage.set('brain_dump_inbox', [...previous, local]);
  });
  await captureStarted;
  const encrypted = await a.encryption.encryptDelta({ entityId: remote.id, entityOp: 'add', data: remote });
  const apply = a.applier.applyDelta({
    id: '1', userId: 'user', deviceId: 'b', storageKey: 'brain_dump_inbox', seq: 1,
    clientTimestamp: 1, serverTimestamp: 1, encryptedPayload: encrypted.encryptedData, payloadIv: encrypted.iv,
  });
  await new Promise(resolve => setImmediate(resolve));
  releaseCapture();
  expect(await apply).toMatchObject({ success: true });
  await capture;
  expect(a.values.get('brain_dump_inbox')).toEqual([local, remote]);
});

it('keeps the note association in reminder snapshots and deltas', async () => {
  const a = device('a');
  const reminder = { id: 'reminder', noteId: 'note', fireAt: 1234, notificationBody: 'A new thought' };
  await a.applier.applySnapshot('reminders', [reminder]);
  const data = { ...reminder, fireAt: 5678 };
  const encrypted = await a.encryption.encryptDelta({ entityId: reminder.id, entityOp: 'update', data });
  const result = await a.applier.applyDelta({
    id: '1', userId: 'user', deviceId: 'b', storageKey: 'reminders', seq: 1,
    clientTimestamp: 1, serverTimestamp: 1, encryptedPayload: encrypted.encryptedData, payloadIv: encrypted.iv,
  });
  expect(result).toMatchObject({ success: true });
  expect(a.values.get('reminders')).toEqual([data]);
});

it('converges when both devices upload a baseline for different local IDs at the same time', async () => {
  const a = device('a');
  const b = device('b');
  await seedOldDevice(a, 'a', OTHER_FEED);
  await seedOldDevice(b, 'b', 'https://b-only.example/rss');
  await Promise.all([a.engine.sync(), b.engine.sync()]);
  await Promise.all([a.engine.pull(), b.engine.pull()]);
  const aFeeds = await a.rss.getFeeds();
  const bFeeds = await b.rss.getFeeds();
  expect(aFeeds).toHaveLength(3);
  expect(bFeeds).toHaveLength(3);
  expect(aFeeds.find(feed => feed.url === FEED_URL)).toMatchObject({
    id: 'a-shared', title: bFeeds.find(feed => feed.url === FEED_URL)!.title,
  });
  expect(bFeeds.find(feed => feed.url === FEED_URL)?.id).toBe('b-shared');
  expect((await a.rss.getArticles('a-shared')).map(a => a.guid).sort()).toEqual(['a', 'b']);
  expect((await b.rss.getArticles('b-shared')).map(a => a.guid).sort()).toEqual(['a', 'b']);
});

it('replays deltas for an older archive snapshot during mixed-sequence backlog recovery', async () => {
  const a = device('a');
  const b = device('b');
  const group = archiveGroup('archive-backlog');
  expect(await a.archiveService.createArchive(group, { groupId: group.id })).toMatchObject({ success: true });
  await pushChanges(a);
  const olderArchive = server.snapshots.get('archivedGroups')!;

  await a.archive.removeArchive(group.id);
  await a.storage.set('tags', Array.from({ length: 55 }, (_, index) => ({ id: 'tag-' + index, name: 'Tag ' + index })));
  await pushChanges(a);
  server.snapshots.set('archivedGroups', olderArchive);

  expect(await b.engine.pull()).toMatchObject({ success: true });
  expect(b.values.get('tags')).toHaveLength(55);
  expect((await b.archive.getArchives()).archives).toEqual({});
  expect(b.values.get('syncLastSeq')).toBe(server.deltas.length);
});

it('drops the sync record of the account signed in before and syncs again after a new setup', async () => {
  const b = device('device-of-old-account');
  b.values.set('syncDeviceInfo', { deviceId: 'device-of-old-account', keySalt: 'old', keySource: 'user-password' });
  b.values.set('syncOutboundQueue', { entries: [{ id: 'for-old-account' }] });
  b.values.set('groups', [{ id: 'local', name: 'Local', tabs: [] }]);
  b.lock();
  await b.engine.initialize();
  expect(await b.engine.getState()).toMatchObject({ status: 'restore-required' });

  expect(await b.engine.getDevices()).toMatchObject({ success: true, devices: [] });
  expect(b.values.has('syncDeviceInfo')).toBe(false);
  expect(b.values.has('syncOutboundQueue')).toBe(false);
  expect(b.values.get('groups')).toHaveLength(1);
  expect(await b.engine.getState()).toMatchObject({ status: 'disconnected' });

  expect(await b.engine.autoSetup('Laptop', 'new password')).toMatchObject({ success: true });
  expect(server.devices).toEqual([expect.not.stringContaining('device-of-old-account')]);
  server.deltas = [];
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick'] });
  try {
    await b.storage.set('groups', [{ id: 'local', name: 'Renamed', tabs: [] }]);
    await jest.advanceTimersByTimeAsync(10_000);
  } finally {
    jest.useRealTimers();
  }
  expect(server.deltas.map(delta => delta.entityId)).toContain('local');
});

it('keeps the sync record while the account still lists this device', async () => {
  const a = device('a');
  const record = { deviceId: 'a', keySalt: 'salt', keySource: 'user-password' };
  a.values.set('syncDeviceInfo', record);
  server.devices = ['a', 'b'];
  await a.engine.getDevices();
  expect(a.values.get('syncDeviceInfo')).toEqual(record);
});

it('keeps a concurrent outbound flush from advancing the sequence of an older snapshot', async () => {
  const a = device('a');
  a.values.set('settings', { theme: 'light' });

  let snapshotInFlight!: () => void;
  let finishSnapshot!: () => void;
  const started = new Promise<void>(resolve => { snapshotInFlight = resolve; });
  const held = new Promise<void>(resolve => { finishSnapshot = resolve; });
  jest.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input).endsWith('/api/sync/snapshot') && init?.method === 'POST') {
      snapshotInFlight();
      await held;
    }
    return server.fetch(String(input), init);
  });

  const upload = a.engine.uploadSnapshots();
  await started;
  const { encryptedData, iv } = await a.encryption.encryptDelta({ data: { theme: 'dark' } });
  a.values.set('settings', { theme: 'dark' });
  a.values.set('syncOutboundQueue', { entries: [{
    id: 'last-change', retryCount: 0, createdAt: 1,
    delta: { storageKey: 'settings', encryptedPayload: encryptedData, payloadIv: iv, clientTimestamp: 1 },
  }] });
  const flush = a.engine.flushOutboundQueue();
  await new Promise(resolve => setTimeout(resolve, 0));
  finishSnapshot();
  await expect(upload).resolves.toMatchObject({ success: true });
  await expect(flush).resolves.toMatchObject({ success: true, flushed: 1 });
  expect(server.snapshots.get('settings')?.seq).toBe(0);

  const b = device('b');
  await b.engine.downloadSnapshots();
  await b.engine.pull();
  expect(b.values.get('settings')).toMatchObject({ theme: 'dark' });
});

it('sends good entries even if another entry keeps failing and discards it after three tries', async () => {
  const a = device('a');
  const delta = { storageKey: 'settings', payloadIv: 'test', clientTimestamp: 1 };
  a.values.set('syncOutboundQueue', { entries: [
    { id: 'bad', retryCount: 0, createdAt: 1, delta: { ...delta, encryptedPayload: 'bad' } },
    { id: 'good', retryCount: 0, createdAt: 1, delta: { ...delta, encryptedPayload: 'good' } },
  ] });
  jest.mocked(fetch).mockImplementation(async (input, init) => {
    const body = JSON.parse(String(init?.body)) as SyncPushRequest;
    if (body.deltas[0].encryptedPayload === 'bad') {
      return Response.json({ success: false, error: 'Invalid entry' }, { status: 400 });
    }
    return server.fetch(String(input), init);
  });
  await expect(a.engine.flushOutboundQueue()).resolves.toEqual({ success: false, flushed: 1, failed: 0 });
  await a.engine.flushOutboundQueue();
  await a.engine.flushOutboundQueue();
  await expect(a.engine.flushOutboundQueue()).resolves.toEqual({ success: true, flushed: 0, failed: 1 });
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(server.deltas).toHaveLength(1);
});

it('preserves full saved addresses in encrypted Cloud Sync snapshots', async () => {
  const a = device('a');
  const url = 'https://app.example/?b=a%20b&a=1#/callback?token=local-only';
  const groups = [{ id: 'app', name: 'App', tabs: [{ id: 'tab', groupId: 'app', url, title: 'App', timestamp: 1 }],
    created: 1, modified: 1 }];
  a.values.set('groups', groups);
  await expect(a.engine.uploadSnapshots()).resolves.toMatchObject({ success: true });
  const b = device('b');
  await expect(b.engine.downloadSnapshots()).resolves.toMatchObject({ success: true });
  expect(b.values.get('groups')).toEqual(groups);
});
