import type { ArchivedGroup, ArchiveStorage } from '@/types/archive';
import { folderKey, RSS_STORAGE_KEYS, type RSSArticle, type RSSFeed, type RSSFolder } from '@/types/rss';
import { PROJECTED_SYNC_KEYS, type ArrayDeltaPayload, type ProjectedSyncKey } from '@/types/sync';
import { Storage } from '@/utils/storage';

export type ProjectedWriteSequences = Partial<Record<ProjectedSyncKey, Record<string, number>>>;

export type ProjectedEntity = Record<string, unknown> & { id: string };
export type SyncFeed = Pick<RSSFeed, 'id' | 'url' | 'title' | 'description' | 'siteUrl' | 'format'
  | 'isPinned' | 'notificationsEnabled' | 'pollIntervalMinutes' | 'addedAt'> & { folderName?: string };
export type SyncFolder = Pick<RSSFolder, 'id' | 'name'>;
export type SyncStar = Pick<RSSArticle, 'id' | 'guid' | 'title' | 'link' | 'description' | 'thumbnailUrl'
  | 'pubDate' | 'isStarred'> & { feedUrl: string };
export type SyncArchive = Pick<ArchivedGroup, 'id' | 'version'> & {
  originalGroup: Exclude<ArchivedGroup['originalGroup'], string>;
  metadata: Omit<ArchivedGroup['metadata'], 'accessCount' | 'lastAccessed'>;
  modified: number;
};

export type ProjectionStorageChange = { key: string; before: unknown; after: unknown };
export type ProjectedWrite = (changes: ProjectionStorageChange[]) => Promise<void>;

// Remote stars can arrive before their subscription, including across worker restarts.
export const PENDING_SYNC_STARS_KEY = 'rssPendingSyncStars';
export const SKIPPED_SYNC_ARCHIVES_KEY = 'syncSkippedArchiveIds';

export function ownWriteSequence(writes: ProjectedWriteSequences, key: ProjectedSyncKey, id: string): number {
  const seq = writes[key]?.[id];
  return typeof seq === 'number' ? seq : -1;
}

export type ProjectionChange =
  | { deltas: ArrayDeltaPayload[] }
  /** `fill` is for the first merge of a device: both sides were set up separately. */
  | { snapshot: unknown; merge: boolean; fill?: boolean };

export function isProjectedKey(key: string): key is ProjectedSyncKey {
  return PROJECTED_SYNC_KEYS.some(projected => projected === key);
}

export function isPrivateEntityKey(key: string): boolean {
  return isProjectedKey(key) && key !== 'archivedGroups';
}

export function projectedKeyForStorage(key: string): ProjectedSyncKey | undefined {
  if (key === RSS_STORAGE_KEYS.ARTICLES) return 'rssStarred';
  if (key !== 'rssStarred' && isProjectedKey(key)) return key;
}

export const starId = (feed: string, guid: string) => JSON.stringify([feed, guid]);

export function projectStar(feedUrl: string, article: Omit<SyncStar, 'id' | 'feedUrl'>): SyncStar {
  const { guid, title, link, description, thumbnailUrl, pubDate } = article;
  return { id: starId(feedUrl, guid), feedUrl, guid, title, link, description, thumbnailUrl, pubDate, isStarred: true };
}

const byId = (left: ProjectedEntity, right: ProjectedEntity) => left.id < right.id ? -1 : Number(left.id > right.id);

export function isProtectedArchive(archive: ArchivedGroup): boolean {
  return !!archive.protection?.passwordProtected || typeof archive.originalGroup === 'string';
}

/**
 * Article storage events use local feed IDs as references. The tracker resolves
 * only changed stars to URLs. Full reads always pass a feed ID to URL mapping.
 */
export function projectStorageValue(key: ProjectedSyncKey, value: unknown, feedUrls?: Map<string, string>): ProjectedEntity[] {
  switch (key) {
    case 'rssFolders':
      return ((value as RSSFolder[] | undefined) ?? []).map(({ name }): SyncFolder => ({
        id: folderKey(name), name: name.trim(),
      }));
    case 'rssFeeds':
      return ((value as RSSFeed[] | undefined) ?? []).map(({
        url, title, description, siteUrl, format, category, isPinned, notificationsEnabled, pollIntervalMinutes, addedAt,
      }): SyncFeed => ({
        id: url, url, title, description, siteUrl, format, folderName: category,
        isPinned, notificationsEnabled, pollIntervalMinutes, addedAt,
      }));
    case 'rssStarred': {
      const stars: SyncStar[] = [];
      for (const [feedId, articles] of Object.entries((value as Record<string, RSSArticle[]>) ?? {})) {
        const feedUrl = feedUrls ? feedUrls.get(feedId) : feedId;
        if (!feedUrl) continue;
        for (const article of articles) {
          if (!article.isStarred) continue;
          stars.push(projectStar(feedUrl, article));
        }
      }
      return stars;
    }
    case 'archivedGroups':
      return Object.values((value as ArchiveStorage | undefined)?.archives ?? {}).flatMap((archive): SyncArchive[] => {
        if (isProtectedArchive(archive) || typeof archive.originalGroup === 'string') return [];
        const { accessCount: _count, lastAccessed: _access, ...metadata } = archive.metadata;
        // Saved-data restore can replace the group; a protection transition can change the archive later.
        const modified = Math.max(
          archive.originalGroup.modified ?? 0, metadata.lastPasswordChange ?? 0,
          metadata.lastRestored ?? 0, metadata.archivedDate,
        );
        const { accessCount: _groupCount, lastAccessed: _groupAccess, ...originalGroup } = archive.originalGroup;
        return [{ id: archive.id, originalGroup, version: archive.version, metadata, modified }];
      });
  }
}

export async function readFeedUrls(): Promise<Map<string, string>> {
  const feeds = await Storage.get<RSSFeed[]>(RSS_STORAGE_KEYS.FEEDS, { throwOnError: true });
  return new Map((feeds ?? []).map(feed => [feed.id, feed.url]));
}

export async function readSyncValue(key: string): Promise<unknown> {
  if (!isProjectedKey(key)) return Storage.get(key);
  if (key !== 'rssStarred') {
    return projectStorageValue(key, await Storage.get(key, { throwOnError: true })).sort(byId);
  }
  const [articles, feeds, pending] = await Promise.all([
    Storage.get(RSS_STORAGE_KEYS.ARTICLES, { throwOnError: true }), readFeedUrls(),
    Storage.get<SyncStar[]>(PENDING_SYNC_STARS_KEY, { throwOnError: true }),
  ]);
  const stars = [...(pending ?? []), ...projectStorageValue(key, articles, feeds)];
  return [...new Map(stars.map(star => [star.id, star])).values()].sort(byId);
}

export function snapshotEntities(snapshot: unknown): ProjectedEntity[] {
  if (!Array.isArray(snapshot)) throw new Error('Invalid projected sync snapshot');
  return snapshot.filter((entity): entity is ProjectedEntity =>
    entity && typeof entity.id === 'string' && entity.id.length > 0);
}

/** The same feed was set up on two devices: keep the folder, pin and notifications either of them has. */
function fillFeed(local: SyncFeed, remote: SyncFeed): SyncFeed | undefined {
  const filled = {
    ...local,
    folderName: local.folderName || remote.folderName,
    isPinned: local.isPinned || remote.isPinned,
    notificationsEnabled: local.notificationsEnabled || remote.notificationsEnabled,
  };
  return filled.folderName === local.folderName && filled.isPinned === local.isPinned
    && filled.notificationsEnabled === local.notificationsEnabled ? undefined : filled;
}

export function projectionDeltas(local: ProjectedEntity[], change: ProjectionChange): ArrayDeltaPayload[] {
  if ('deltas' in change) return change.deltas;
  const remote = snapshotEntities(change.snapshot);
  const localById = new Map(local.map(item => [item.id, item]));
  const remoteIds = new Set(remote.map(item => item.id));
  const additions = remote.flatMap((item): ArrayDeltaPayload[] => {
    const existing = localById.get(item.id);
    if (!change.merge || !existing) return [{ entityId: item.id, entityOp: 'add', data: item }];
    const filled = change.fill && 'pollIntervalMinutes' in existing ? fillFeed(existing as SyncFeed, item as SyncFeed) : undefined;
    return filled ? [{ entityId: item.id, entityOp: 'update', data: filled }] : [];
  });
  if (!change.merge) {
    for (const { id } of local) {
      if (!remoteIds.has(id)) additions.push({ entityId: id, entityOp: 'delete', data: null });
    }
  }
  return additions;
}
