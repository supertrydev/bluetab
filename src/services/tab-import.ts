import { t } from '@/i18n';
import type { TabGroup } from '@/types/models';
import type { BackupSavedData, BackupSessionAction } from '@/types/productivity';
import { normalizeUrl } from '@/utils/normalize';
import { Storage } from '@/utils/storage';
import { parseChromeBookmarks, type BookmarkNode } from './bookmark-import-service';
import { isBackupSessionUrl } from './backup-session';
import { RSS_BACKUP_SECTIONS } from './backup-payload';
import { importBlueTabBackup } from './bluetab-backup-import-service';
import { analyzeImportFile, type ImportAnalysis } from './import-format-service';

export const IMPORT_FILE_EXTENSIONS = '.json,.html,.htm,.txt';

export async function readImportFile(file: File, options: Omit<Parameters<typeof analyzeImportFile>[0], 'fileName' | 'content'>) {
  let content: string;
  try {
    content = await file.text();
  } catch {
    return {
      format: 'unsupported', label: t('components.backupStatus.unsupported'),
      groupCount: 0, tabCount: 0, skippedInvalidUrls: [], skippedDuplicates: [],
      warnings: [], error: t('components.backupStatus.fileReadFailed'), errorKey: 'components.backupStatus.fileReadFailed',
    } satisfies ImportAnalysis;
  }
  return analyzeImportFile({ ...options, fileName: file.name, content });
}

export async function loadImportBookmarks() {
  // Firefox needs the permission request to start in the click handler.
  if (!await chrome.permissions.request({ permissions: ['bookmarks'] })) return null;
  return parseChromeBookmarks(await chrome.bookmarks.getTree());
}

export function collectBookmarkFolderIds(nodes: BookmarkNode[]): string[] {
  return nodes.flatMap(node => node.children ? [node.id, ...collectBookmarkFolderIds(node.children)] : []);
}

export function summarizeImportGroups(groups: TabGroup[]) {
  return { groupCount: groups.length, tabCount: groups.reduce((sum, group) => sum + group.tabs.length, 0) };
}

export function filterImportGroups(groups: TabGroup[], existing: TabGroup[] = [], backup = false) {
  const skippedInvalidUrls: string[] = [];
  const skippedDuplicates: string[] = [];
  const seen = new Set(existing.flatMap(group => group.tabs.map(tab => normalizeUrl(tab.url))));
  const filtered = groups.flatMap(group => {
    if (backup) seen.clear(); // Preserve the backup's separate groups and their identities.
    const tabs = (Array.isArray(group.tabs) ? group.tabs : []).filter(tab => {
      const address = tab?.url;
      if (typeof address !== 'string' || !isBackupSessionUrl(address)
        || (backup && typeof tab.id !== 'string')) {
        skippedInvalidUrls.push(address ?? '');
        return false;
      }
      // A backup returns every saved tab, as in Settings; only a repeated ID is skipped.
      const key = backup ? tab.id : normalizeUrl(address);
      if (seen.has(key)) {
        skippedDuplicates.push(address);
        return false;
      }
      seen.add(key);
      return true;
    });
    return tabs.length || (backup && group.tabs?.length === 0) ? [{ ...group, tabs }] : [];
  });
  return { groups: filtered, ...summarizeImportGroups(filtered), skippedInvalidUrls, skippedDuplicates };
}

export function prepareOnboardingFile(preview: ImportAnalysis, existing: TabGroup[]): ImportAnalysis {
  if (preview.format === 'bluetab-backup') {
    const data = preview.backupData as BackupSavedData;
    const groups = Array.isArray(data.groups) ? data.groups.filter(group => typeof group?.id === 'string') : [];
    const summary = filterImportGroups(groups, [], true);
    return { ...preview, ...summary, backupData: { ...data, ...(data.groups && { groups: summary.groups }) } };
  }
  const summary = filterImportGroups(preview.groups ?? [], existing);
  return {
    ...preview, ...summary,
    skippedInvalidUrls: [...preview.skippedInvalidUrls, ...summary.skippedInvalidUrls],
    skippedDuplicates: [...preview.skippedDuplicates, ...summary.skippedDuplicates],
  };
}

export async function hasSavedImportData() {
  const lists = ['groups', 'tags', 'projects', 'brain_dump_inbox', 'reminders', 'bluet_shared_refs', ...Object.values(RSS_BACKUP_SECTIONS)];
  const stored = await chrome.storage.local.get([...lists, 'groupMemory', 'flowSettings', 'archivedGroups']);
  return lists.some(key => Array.isArray(stored[key]) && stored[key].length > 0)
    || Object.keys(stored.groupMemory?.groups ?? {}).length > 0
    || Object.keys(stored.archivedGroups?.archives ?? {}).length > 0
    || (stored.flowSettings?.rules?.length ?? 0) > 0;
}

export async function appendImportedGroups(groups: TabGroup[], skipDuplicates = false) {
  let imported = summarizeImportGroups(groups);
  const updatedGroups = await Storage.atomicUpdate<TabGroup[]>('groups', current => {
    const existing = current ?? [];
    const additions = skipDuplicates ? filterImportGroups(groups, existing).groups : groups;
    imported = summarizeImportGroups(additions);
    return additions.length ? [...existing, ...additions] : existing;
  }, [], { skipUnchanged: true, throwOnError: true });
  return { updatedGroups, ...imported };
}

export function restoreImportedBackup(
  preview: ImportAnalysis, sessionAction: BackupSessionAction,
  options: { replaceMatching: boolean; restoreSettings: boolean },
) {
  return importBlueTabBackup(preview.backupData, sessionAction, options);
}
