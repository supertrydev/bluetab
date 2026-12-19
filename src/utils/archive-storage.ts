import { matchesSearch, normalizeForSearch } from '@/utils/search-text';
import { ArchivedGroup, ArchiveStorage, ArchiveOperationResult, ArchiveFilters, ArchiveSearchIndex } from '../types/archive';
import { TabGroup } from '../types/models';
import { Storage } from './storage';
import { ArchiveValidator } from './archive-validator';
import { ArchiveErrorHandler } from './archive-error-handler';
import { CryptoService } from './crypto-service';
import { jsonEqual } from './json-equal';
import {
  SKIPPED_SYNC_ARCHIVES_KEY, isProtectedArchive, projectStorageValue, projectionDeltas,
  type ProjectedWrite, type ProjectionChange, type ProjectionStorageChange, type SyncArchive,
} from '@/services/sync-projection';

let archiveWrite: Promise<unknown> = Promise.resolve();

function withArchiveWrite<T>(write: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (locks) return locks.request('archivedGroups', write) as Promise<T>;
  const next = archiveWrite.catch(() => {}).then(write);
  archiveWrite = next;
  return next;
}

export class ArchiveStorageService {
  private static readonly ARCHIVES_KEY = 'archivedGroups';
  private static readonly SEARCH_INDEX_KEY = 'archiveSearchIndex';
  private static readonly QUOTA_WARNING_THRESHOLD = 0.8; // 80% of quota
  private static readonly MAX_STORAGE_BYTES = 5 * 1024 * 1024; // 5MB Chrome limit

  /**
   * Get all archived groups
   */
  static async getArchives(options?: { throwOnError: boolean }): Promise<ArchiveStorage> {
    try {
      const archives = await Storage.get<ArchiveStorage>(this.ARCHIVES_KEY, options);
      if (!archives) {
        return this.createEmptyArchiveStorage();
      }
      return archives;
    } catch (error) {
      if (options?.throwOnError) throw error;
      console.error('Failed to get archives:', error);
      return this.createEmptyArchiveStorage();
    }
  }

  /**
   * Get a specific archived group by ID
   */
  static async getArchive(archiveId: string): Promise<ArchivedGroup | null> {
    const context = { operation: 'getArchive', archiveId };

    try {
      if (!archiveId || typeof archiveId !== 'string') {
        ArchiveErrorHandler.handleError(
          new Error('Invalid archive ID provided'),
          context,
          'ArchiveStorageService'
        );
        return null;
      }

      const archives = await this.getArchives();
      const archive = archives.archives[archiveId];

      if (!archive) {
        ArchiveErrorHandler.handleError(
          new Error('Archive not found'),
          context,
          'ArchiveStorageService'
        );
        return null;
      }

      // Validate archive integrity when retrieved
      const validation = await ArchiveValidator.validateArchivedGroup(archive);
      if (!validation.isValid && validation.severity === 'critical') {
        ArchiveErrorHandler.handleError(
          new Error('Archive data is corrupted'),
          context,
          'ArchiveStorageService'
        );
        return null;
      }

      // SECURITY: Verify checksum if present to detect tampering/corruption
      if (archive.checksum) {
        try {
          const checksumData = ArchiveValidator.generateChecksumData(archive);
          const calculatedChecksum = await CryptoService.generateChecksum(checksumData);
          if (calculatedChecksum !== archive.checksum) {
            ArchiveErrorHandler.handleError(
              new Error('Archive checksum mismatch - data may be corrupted or tampered'),
              { ...context, operation: 'checksum_verification' },
              'ArchiveStorageService'
            );
            // Log but don't block - archive may still be usable
            console.warn('[BlueTab][Security] Checksum mismatch for archive:', archiveId);
          }
        } catch (checksumError) {
          console.warn('[BlueTab] Checksum verification failed:', checksumError);
        }
      }

      // Update access metadata
      await this.updateAccessMetadata(archiveId);

      return archive;
    } catch (error) {
      ArchiveErrorHandler.handleError(
        error instanceof Error ? error : new Error(String(error)),
        context,
        'ArchiveStorageService'
      );
      return null;
    }
  }

  /**
   * Store an archived group
   */
  static async storeArchive(
    archive: ArchivedGroup,
    options: { overwrite?: boolean; restore?: boolean } = {}
  ): Promise<ArchiveOperationResult> {
    const context = { operation: 'storeArchive', archiveId: archive.id };
    const overwrite = options.overwrite === true;

    try {
      return await withArchiveWrite(async () => {
        // Validate archive before storing
        const validation = await ArchiveValidator.validateArchivedGroup(archive, { restore: options.restore });
        if (!validation.isValid) {
          const errorDetails = validation.errors.map(e => e.message).join('; ');
          const archiveError = ArchiveErrorHandler.handleError(
            new Error(`Archive validation failed: ${errorDetails}`),
            context,
            'ArchiveStorageService'
          );
          return {
            success: false,
            error: archiveError.userMessage || archiveError.message
          };
        }

        const preserveEncrypted = options.restore && archive.protection.passwordProtected;
        const archiveToStore = preserveEncrypted ? archive : ArchiveValidator.sanitizeArchiveData(archive);

        let result: ArchiveOperationResult = { success: true, archiveId: archiveToStore.id, affectedGroups: [] };
        await Storage.atomicUpdate<ArchiveStorage>(this.ARCHIVES_KEY, async current => {
          const storage = current ?? this.createEmptyArchiveStorage();
          const existing = Object.prototype.hasOwnProperty.call(storage.archives, archiveToStore.id)
            ? storage.archives[archiveToStore.id] : undefined;
          if (existing && !overwrite) {
            if (!options.restore) result = { success: false, error: 'Archive already exists' };
            return storage;
          }
          if (options.restore) {
            if (existing?.protection.passwordProtected &&
              (existing.metadata.lastPasswordChange ?? 0) > (archive.metadata.lastPasswordChange ?? 0)) {
              result = { success: false, error: 'Archive password changed after the backup' };
              return storage;
            }
            const comparable = (item: ArchivedGroup) => {
              if (typeof item.originalGroup === 'string') return item;
              const { modified: _modified, ...group } = item.originalGroup;
              const { checksum: _checksum, ...rest } = item;
              return { ...rest, originalGroup: group };
            };
            if (existing && jsonEqual(comparable(existing), comparable(archiveToStore))) return storage;
            if (typeof archiveToStore.originalGroup !== 'string') {
              archiveToStore.originalGroup.modified = Date.now();
              archiveToStore.checksum = undefined;
            }
          }
          if (!preserveEncrypted && !archiveToStore.checksum) {
            archiveToStore.checksum = await CryptoService.generateChecksum(
              ArchiveValidator.generateChecksumData(archiveToStore),
            );
          }
          result = await this.checkStorageQuota(storage, archiveToStore, existing);
          if (!result.success) return storage;

          const archives = { ...storage.archives, [archiveToStore.id]: archiveToStore };
          const next = { archives, metadata: { ...storage.metadata, totalArchives: Object.keys(archives).length } };
          next.metadata.totalSizeBytes = await this.calculateTotalSize(next);
          result = { success: true, archiveId: archiveToStore.id, affectedGroups: [archiveToStore.id] };
          return next;
        }, this.createEmptyArchiveStorage(), { skipUnchanged: true, throwOnError: true });

        if (result.affectedGroups?.length) await this.updateSearchIndex(archiveToStore);
        return result;
      });
    } catch (error) {
      const archiveError = ArchiveErrorHandler.handleError(
        error instanceof Error ? error : new Error(String(error)),
        context,
        'ArchiveStorageService'
      );
      return {
        success: false,
        error: archiveError.userMessage || archiveError.message
      };
    }
  }

  /** Merge or reconcile unprotected archives with their local counters and derived data intact. */
  static async applySync(change: ProjectionChange, write: ProjectedWrite): Promise<void> {
    await withArchiveWrite(async () => {
      const current = await Storage.get<ArchiveStorage>(this.ARCHIVES_KEY, { throwOnError: true })
        ?? this.createEmptyArchiveStorage();
      const projected = projectStorageValue('archivedGroups', current);
      const versions = new Map(projected.map(item => [item.id, (item as SyncArchive).modified]));
      const archives = new Map(Object.entries(current.archives));
      const affected = new Set<string>();
      const skipped = await Storage.get<string[]>(SKIPPED_SYNC_ARCHIVES_KEY, { throwOnError: true }) ?? [];
      const skippedIds = new Set('snapshot' in change && !change.merge ? [] : skipped);
      let overQuota = false;
      const deltas = projectionDeltas(projected, change);
      // Reconciliation can free space before its additions are checked.
      if ('snapshot' in change) deltas.sort((a, b) => Number(b.entityOp === 'delete') - Number(a.entityOp === 'delete'));
      const buildStorage = async () => {
        const next = {
          archives: Object.fromEntries(archives),
          metadata: { ...current.metadata, totalArchives: archives.size, totalSizeBytes: 0 },
        };
        const bytes = await this.calculateTotalSize(next);
        next.metadata.totalSizeBytes = bytes + String(bytes).length - 1;
        return next;
      };

      for (const { entityId, entityOp, data } of deltas) {
        const existing = archives.get(entityId);
        if (existing && isProtectedArchive(existing)) continue;
        if (entityOp === 'delete') {
          skippedIds.delete(entityId);
          if (archives.delete(entityId)) affected.add(entityId);
          versions.delete(entityId);
          continue;
        }

        const incoming = data as SyncArchive | null;
        if (!incoming || incoming.id !== entityId || !incoming.originalGroup || typeof incoming.originalGroup !== 'object'
          || !incoming.metadata || !Number.isFinite(incoming.modified)
          || (versions.get(entityId) ?? 0) > incoming.modified) continue;
        const { archivedDate, archiveReason, restoredCount, lastRestored, lastPasswordChange } = incoming.metadata;
        const localGroup = typeof existing?.originalGroup === 'object' ? existing.originalGroup : undefined;
        const originalGroup = {
          ...incoming.originalGroup, accessCount: localGroup?.accessCount, lastAccessed: localGroup?.lastAccessed,
        };
        const archive: ArchivedGroup = {
          id: entityId, version: incoming.version, originalGroup,
          protection: { passwordProtected: false },
          metadata: {
            archivedDate, archiveReason, restoredCount, lastRestored, lastPasswordChange,
            accessCount: existing?.metadata.accessCount ?? 0,
            lastAccessed: existing?.metadata.lastAccessed,
          },
        };
        if (!(await ArchiveValidator.validateArchivedGroup(archive)).isValid) continue;
        const sanitized = ArchiveValidator.sanitizeArchiveData(archive);
        sanitized.checksum = await CryptoService.generateChecksum(ArchiveValidator.generateChecksumData(sanitized));
        if (jsonEqual(existing, sanitized)) {
          skippedIds.delete(entityId);
          continue;
        }
        archives.set(entityId, sanitized);
        if ((await buildStorage()).metadata.totalSizeBytes > this.MAX_STORAGE_BYTES) {
          if (existing) archives.set(entityId, existing);
          else archives.delete(entityId);
          skippedIds.add(entityId);
          overQuota = true;
          continue;
        }
        skippedIds.delete(entityId);
        versions.set(entityId, incoming.modified);
        affected.add(entityId);
      }

      if (overQuota) console.warn('[Sync] Skipped incoming archives that exceed local archive storage quota');
      const changes: ProjectionStorageChange[] = [];
      const nextSkipped = [...skippedIds];
      if (!jsonEqual(skipped, nextSkipped)) changes.push({ key: SKIPPED_SYNC_ARCHIVES_KEY, before: skipped, after: nextSkipped });
      if (affected.size > 0) {
        const index = await Storage.get<ArchiveSearchIndex[]>(this.SEARCH_INDEX_KEY, { throwOnError: true }) ?? [];
        const nextIndex = index.filter(entry => !affected.has(entry.archiveId));
        for (const id of affected) {
          const archive = archives.get(id);
          if (archive) nextIndex.push(this.searchIndexEntry(archive));
        }
        changes.push(
          { key: this.ARCHIVES_KEY, before: current, after: await buildStorage() },
          { key: this.SEARCH_INDEX_KEY, before: index, after: nextIndex },
        );
      }
      if (changes.length) await write(changes);
    });
  }

  /**
   * Remove an archived group
   */
  static async removeArchive(archiveId: string): Promise<ArchiveOperationResult> {
    try {
      return await withArchiveWrite(async () => {
        const archives = await this.getArchives();

        if (!archives.archives[archiveId]) {
          return {
            success: false,
            error: 'Archive not found'
          };
        }

        // Remove the archive
        delete archives.archives[archiveId];

        // Update metadata
        archives.metadata.totalArchives = Object.keys(archives.archives).length;
        archives.metadata.totalSizeBytes = await this.calculateTotalSize(archives);

        // Store updated archives
        await Storage.set(this.ARCHIVES_KEY, archives);

        // Remove from search index
        await this.removeFromSearchIndex(archiveId);

        return {
          success: true,
          archiveId,
          affectedGroups: [archiveId]
        };
      });
    } catch (error) {
      console.error('Failed to remove archive:', error);
      return {
        success: false,
        error: `Failed to remove archive: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }

  /**
   * Search archives with filters
   */
  static async searchArchives(filters: ArchiveFilters): Promise<ArchivedGroup[]> {
    try {
      const archives = await this.getArchives();
      let results = Object.values(archives.archives);

      // Apply date range filter
      if (filters.dateRange) {
        results = results.filter(archive =>
          archive.metadata.archivedDate >= filters.dateRange!.start &&
          archive.metadata.archivedDate <= filters.dateRange!.end
        );
      }

      // Apply protection status filter
      if (filters.protectionStatus && filters.protectionStatus !== 'all') {
        const isProtected = filters.protectionStatus === 'protected';
        results = results.filter(archive =>
          archive.protection.passwordProtected === isProtected
        );
      }

      // Apply search query filter
      if (filters.searchQuery) {
        const query = normalizeForSearch(filters.searchQuery);
        const searchIndex = await this.getSearchIndex();
        const matchingIds = new Set(searchIndex
          .filter(index =>
            matchesSearch(index.groupName, query) ||
            index.tabTitles.some(title => matchesSearch(title, query)) ||
            index.tabUrls.some(url => matchesSearch(url, query)) ||
            index.tags.some(tag => matchesSearch(tag, query))
          )
          .map(index => index.archiveId));

        results = results.filter(archive =>
          matchingIds.has(archive.id) ||
          Boolean(archive.metadata.archiveReason && matchesSearch(archive.metadata.archiveReason, query))
        );
      }

      // Apply sorting
      results.sort((a, b) => {
        let comparison = 0;

        switch (filters.sortBy) {
          case 'date':
            comparison = a.metadata.archivedDate - b.metadata.archivedDate;
            break;
          case 'name':
            // Extract group name for sorting (handle encrypted content)
            const nameA = typeof a.originalGroup === 'string' ? 'Protected Archive' : a.originalGroup.name;
            const nameB = typeof b.originalGroup === 'string' ? 'Protected Archive' : b.originalGroup.name;
            comparison = nameA.localeCompare(nameB);
            break;
          case 'size':
            const sizeA = JSON.stringify(a).length;
            const sizeB = JSON.stringify(b).length;
            comparison = sizeA - sizeB;
            break;
          case 'accessCount':
            comparison = a.metadata.accessCount - b.metadata.accessCount;
            break;
        }

        return filters.sortOrder === 'desc' ? -comparison : comparison;
      });

      return results;
    } catch (error) {
      console.error('Failed to search archives:', error);
      return [];
    }
  }

  /**
   * Update access metadata for an archive
   */
  static async updateAccessMetadata(archiveId: string): Promise<void> {
    try {
      await withArchiveWrite(async () => {
        const archives = await this.getArchives();
        const archive = archives.archives[archiveId];

        if (archive) {
          archive.metadata.accessCount++;
          archive.metadata.lastAccessed = Date.now();
          await Storage.set(this.ARCHIVES_KEY, archives);
        }
      });
    } catch (error) {
      console.error('Failed to update access metadata:', error);
    }
  }

  /**
   * Get storage usage statistics
   */
  static async getStorageStats(): Promise<{
    totalArchives: number;
    totalSizeBytes: number;
    quotaUsagePercent: number;
    nearQuotaLimit: boolean;
  }> {
    try {
      const archives = await this.getArchives();
      const quotaUsagePercent = (archives.metadata.totalSizeBytes / this.MAX_STORAGE_BYTES) * 100;

      return {
        totalArchives: archives.metadata.totalArchives,
        totalSizeBytes: archives.metadata.totalSizeBytes,
        quotaUsagePercent,
        nearQuotaLimit: quotaUsagePercent > this.QUOTA_WARNING_THRESHOLD * 100
      };
    } catch (error) {
      console.error('Failed to get storage stats:', error);
      return {
        totalArchives: 0,
        totalSizeBytes: 0,
        quotaUsagePercent: 0,
        nearQuotaLimit: false
      };
    }
  }

  /**
   * Clean up orphaned archives and optimize storage
   */
  static async cleanupStorage(): Promise<{
    cleaned: number;
    spaceFreedBytes: number;
  }> {
    try {
      return await withArchiveWrite(async () => {
        const archives = await this.getArchives();
        const beforeSize = archives.metadata.totalSizeBytes;
        let cleaned = 0;

        // Remove archives with invalid data
        for (const [archiveId, archive] of Object.entries(archives.archives)) {
          if (!archive.id || !archive.originalGroup || !archive.metadata) {
            delete archives.archives[archiveId];
            cleaned++;
          }
        }

        // Update metadata
        archives.metadata.totalArchives = Object.keys(archives.archives).length;
        archives.metadata.totalSizeBytes = await this.calculateTotalSize(archives);
        archives.metadata.lastCleanup = Date.now();

        await Storage.set(this.ARCHIVES_KEY, archives);

        // Rebuild search index
        await this.rebuildSearchIndex();

        return {
          cleaned,
          spaceFreedBytes: beforeSize - archives.metadata.totalSizeBytes
        };
      });
    } catch (error) {
      console.error('Failed to cleanup storage:', error);
      return { cleaned: 0, spaceFreedBytes: 0 };
    }
  }

  /**
   * Clear all unprotected archives permanently (keeps password-protected ones)
   */
  static async clearAllArchives(): Promise<boolean> {
    try {
      return await withArchiveWrite(async () => {
        const currentArchives = await this.getArchives();

        // Filter to keep only password-protected archives
        const protectedArchives: Record<string, ArchivedGroup> = {};
        for (const [id, archive] of Object.entries(currentArchives.archives)) {
          if (archive.protection?.passwordProtected) {
            protectedArchives[id] = archive;
          }
        }

        // Create new storage with only protected archives
        const newStorage: ArchiveStorage = {
          archives: protectedArchives,
          metadata: {
            totalArchives: Object.keys(protectedArchives).length,
            totalSizeBytes: await this.calculateTotalSize({ archives: protectedArchives, metadata: currentArchives.metadata }),
            version: currentArchives.metadata.version
          }
        };

        await Storage.set(this.ARCHIVES_KEY, newStorage);

        // Rebuild search index for remaining archives
        await this.rebuildSearchIndex();

        return true;
      });
    } catch (error) {
      console.error('Failed to clear archives:', error);
      return false;
    }
  }

  // Private helper methods

  private static createEmptyArchiveStorage(): ArchiveStorage {
    return {
      archives: {},
      metadata: {
        totalArchives: 0,
        totalSizeBytes: 0,
        version: '1.0.0'
      }
    };
  }

  private static async calculateTotalSize(archives: ArchiveStorage): Promise<number> {
    try {
      const jsonString = JSON.stringify(archives);
      return new Blob([jsonString]).size;
    } catch (error) {
      console.error('Failed to calculate total size:', error);
      return 0;
    }
  }

  private static async checkStorageQuota(
    archives: ArchiveStorage,
    newArchive: ArchivedGroup,
    existingArchive?: ArchivedGroup
  ): Promise<ArchiveOperationResult> {
    try {
      const newArchiveSize = new Blob([JSON.stringify(newArchive)]).size;
      const existingArchiveSize = existingArchive
        ? new Blob([JSON.stringify(existingArchive)]).size
        : 0;

      const totalSizeAfter = archives.metadata.totalSizeBytes - existingArchiveSize + newArchiveSize;

      if (totalSizeAfter > this.MAX_STORAGE_BYTES) {
        return {
          success: false,
          error: 'Storage quota exceeded. Please cleanup old archives before adding new ones.'
        };
      }

      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: `Failed to check storage quota: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }

  private static async getSearchIndex(): Promise<ArchiveSearchIndex[]> {
    try {
      return await Storage.get<ArchiveSearchIndex[]>(this.SEARCH_INDEX_KEY) || [];
    } catch (error) {
      console.error('Failed to get search index:', error);
      return [];
    }
  }

  private static searchIndexEntry(archive: ArchivedGroup): ArchiveSearchIndex {
    // Add new entry (only for unprotected archives or extract limited data)
    if (!archive.protection.passwordProtected && typeof archive.originalGroup !== 'string') {
      const group = archive.originalGroup as TabGroup;
      return {
        archiveId: archive.id,
        groupName: group.name,
        archivedDate: archive.metadata.archivedDate,
        tabTitles: group.tabs.map(tab => tab.title),
        tabUrls: group.tabs.map(tab => tab.url),
        tags: group.tags || [],
        isProtected: false
      };
    } else {
      // For protected archives, only store basic metadata
      return {
        archiveId: archive.id,
        groupName: 'Protected Archive',
        archivedDate: archive.metadata.archivedDate,
        tabTitles: [],
        tabUrls: [],
        tags: [],
        isProtected: true
      };
    }
  }

  private static async updateSearchIndex(archive: ArchivedGroup): Promise<void> {
    try {
      await Storage.atomicUpdate<ArchiveSearchIndex[]>(this.SEARCH_INDEX_KEY, current => [
        ...(current ?? []).filter(entry => entry.archiveId !== archive.id), this.searchIndexEntry(archive),
      ], []);
    } catch (error) {
      console.error('Failed to update search index:', error);
    }
  }

  private static async removeFromSearchIndex(archiveId: string): Promise<void> {
    try {
      const searchIndex = await this.getSearchIndex();
      const filteredIndex = searchIndex.filter(index => index.archiveId !== archiveId);
      await Storage.set(this.SEARCH_INDEX_KEY, filteredIndex);
    } catch (error) {
      console.error('Failed to remove from search index:', error);
    }
  }

  /** Rebuild derived search data after restoring raw archives; protected contents stay opaque. */
  static async rebuildSearchIndex(): Promise<void> {
    try {
      const archives = await this.getArchives();
      await Storage.set(this.SEARCH_INDEX_KEY, []);

      for (const archive of Object.values(archives.archives)) {
        await this.updateSearchIndex(archive);
      }
    } catch (error) {
      console.error('Failed to rebuild search index:', error);
    }
  }
}
