import { tryOpenSavedAddress, type AddressFailure } from '@/platform/open-saved-address';
import { isHiddenGroupTitle } from './visible-tab-limit-service';
import { createUncountedTab, createUncountedWindow } from '@/services/stats-service';
import { createBrowserTabGroup } from '@/platform/create-browser-tab-group';
import { t } from '@/i18n';
import { formatDateTime } from '@/i18n/format';
import { Storage } from '@/utils/storage';
import type { TabGroup } from '@/types/models';
import type { BackupSession, BackupSessionAction, BackupTab, BackupTabGroup, BackupWindow } from '@/types/productivity';

// Far above real sessions; they only bound a hand-edited file.
const MAX_WINDOWS = 1000;
const MAX_TABS_PER_WINDOW = 10_000;
const MAX_SESSION_TABS = 20_000;
const MAX_URL_LENGTH = 65536;
const TAB_GROUP_COLORS: ReadonlySet<string> = new Set(['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isInteger(value: unknown, min = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
}

/** Web pages and local files are restorable. Internal pages, executable URLs and external app schemes are excluded. */
export function isBackupSessionUrl(value: string | undefined): value is string {
  if (!value || value.length > MAX_URL_LENGTH || !/^(https?:\/\/|file:\/\/\/)/i.test(value)) return false;
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return true;
    return url.protocol === 'file:' && url.hostname === '' && !url.pathname.startsWith('//')
      && !/%(?:2f|5c)/i.test(url.pathname);
  } catch {
    return false;
  }
}

function parseTab(value: unknown): BackupTab | null {
  if (!isRecord(value)) return null;
  const { url, title, pinned, groupId, index } = value;
  if (typeof url !== 'string' || typeof title !== 'string' || typeof pinned !== 'boolean'
      || !isInteger(groupId, -1) || !isInteger(index)) return null;
  return { url, title, pinned, groupId, index };
}

function parseTabGroup(value: unknown): BackupTabGroup | null {
  if (!isRecord(value)) return null;
  const { id, title, color, collapsed } = value;
  if (!isInteger(id) || (title !== undefined && typeof title !== 'string')
      || typeof color !== 'string' || !TAB_GROUP_COLORS.has(color) || typeof collapsed !== 'boolean') return null;
  return { id, title, color: color as BackupTabGroup['color'], collapsed };
}

export function parseBackupSession(value: unknown): { session: BackupSession; skippedTabs: number } | null {
  if (!isRecord(value)) return null;
  const { capturedAt, windows } = value;
  if (!isInteger(capturedAt) || capturedAt > 8.64e15 || !Array.isArray(windows) || windows.length > MAX_WINDOWS) return null;

  let totalTabs = 0;
  let totalGroups = 0;
  let skippedTabs = 0;
  const parsed: BackupWindow[] = [];
  for (const window of windows) {
    if (!isRecord(window)) return null;
    const { id, focused, tabs, tabGroups, incognito } = window;
    if (!isInteger(id) || typeof focused !== 'boolean' || (incognito !== undefined && incognito !== false)
        || !Array.isArray(tabs) || tabs.length > MAX_TABS_PER_WINDOW
        || !Array.isArray(tabGroups) || tabGroups.length > MAX_TABS_PER_WINDOW) return null;
    totalTabs += tabs.length;
    totalGroups += tabGroups.length;
    if (totalTabs > MAX_SESSION_TABS || totalGroups > MAX_SESSION_TABS) return null;

    const restoredTabs: BackupTab[] = [];
    for (const tab of tabs) {
      const record = parseTab(tab);
      if (!record) return null;
      if (isBackupSessionUrl(record.url)) restoredTabs.push(record);
      else skippedTabs++;
    }
    const restoredGroups: BackupTabGroup[] = [];
    const groupIds = new Set<number>();
    for (const group of tabGroups) {
      const record = parseTabGroup(group);
      if (!record || groupIds.has(record.id)) return null;
      groupIds.add(record.id);
      restoredGroups.push(record);
    }
    parsed.push({ id, focused, tabs: restoredTabs, tabGroups: restoredGroups });
  }
  return { session: { capturedAt, windows: parsed }, skippedTabs };
}

interface SessionRestoreResult {
  updatedGroups?: TabGroup[];
  groupsAdded: number;
  tabsSaved: number;
  windowsOpened: number;
  addressFailures: AddressFailure[];
}

/** Used by both file import and history restore. */
export async function restoreBackupSession(
  session: BackupSession, action: BackupSessionAction,
): Promise<SessionRestoreResult> {
  const result: SessionRestoreResult = { groupsAdded: 0, tabsSaved: 0, windowsOpened: 0, addressFailures: [] };
  if (action !== 'group' && action !== 'window') return result;

  const windows = session.windows.map(window => ({
    ...window,
    // Older snapshots can contain addresses that are no longer restorable.
    tabs: 'incognito' in window && window.incognito
      ? []
      : window.tabs.filter(tab => isBackupSessionUrl(tab.url)).sort((a, b) => a.index - b.index),
  }));

  if (action === 'group') {
    const now = Date.now();
    const name = `${t('settings.sessionBackup.title')} — ${formatDateTime(session.capturedAt)}`;
    const groups = windows.flatMap((window, index): TabGroup[] => {
      const baseId = `session-backup-${session.capturedAt}-${window.id}-${index}`;
      const nativeGroups = new Map(window.tabGroups.filter(group => !isHiddenGroupTitle(group.title))
        .map(group => [group.id, group]));
      const tabSets = new Map<number, BackupTab[]>();
      for (const tab of window.tabs) {
        const groupId = nativeGroups.has(tab.groupId) ? tab.groupId : -1;
        const tabs = tabSets.get(groupId) ?? [];
        tabs.push(tab);
        tabSets.set(groupId, tabs);
      }
      return [...tabSets].map(([groupId, tabs]) => {
        const nativeGroup = nativeGroups.get(groupId);
        const id = nativeGroup ? `${baseId}-${groupId}` : baseId;
        return {
          id, name: nativeGroup ? nativeGroup.title || t('sidepanel.tabsPanel.unnamedGroup') : name,
          created: now, modified: now,
          tabs: tabs.map((tab, tabIndex) => ({
            id: `${id}-${tabIndex}`, groupId: id, url: tab.url, title: tab.title, pinned: tab.pinned, timestamp: now,
          })),
        };
      });
    });
    if (groups.length) {
      result.updatedGroups = await Storage.atomicUpdate<TabGroup[]>('groups', current => {
        const previous = current ?? [];
        const ids = new Set(previous.map(group => group.id));
        const added = groups.filter(group => !ids.has(group.id));
        result.groupsAdded = added.length;
        result.tabsSaved = added.reduce((sum, group) => sum + group.tabs.length, 0);
        return added.length ? [...previous, ...added] : previous;
      }, [], { skipUnchanged: true, throwOnError: true });
    }
    return result;
  }

  for (const window of windows) {
    if (window.tabs.length === 0) continue;
    const opened = await createUncountedWindow({ focused: window.focused, incognito: false });
    const windowId = opened.id!;
    const placeholders = opened.tabs ?? await chrome.tabs.query({ windowId }) ?? [];
    const tabIdsByGroup = new Map<number, number[]>();
    let openedCount = 0;
    for (const tab of window.tabs) {
      const restored = await tryOpenSavedAddress(tab.url, () => createUncountedTab({
        url: tab.url, pinned: tab.pinned, windowId, index: openedCount, active: openedCount === 0,
      }));
      if (restored.failure) {
        result.addressFailures.push(restored.failure);
        continue;
      }
      openedCount++;
      const { id } = restored.opened;
      if (id === undefined || tab.pinned || tab.groupId === -1) continue;
      const ids = tabIdsByGroup.get(tab.groupId) ?? [];
      ids.push(id);
      tabIdsByGroup.set(tab.groupId, ids);
    }
    const placeholderIds = placeholders.flatMap(tab => tab.id === undefined ? [] : [tab.id]);
    if (placeholderIds.length) await chrome.tabs.remove(placeholderIds);
    for (const { id, title, color, collapsed } of window.tabGroups) {
      const tabIds = tabIdsByGroup.get(id);
      if (tabIds?.length) {
        await createBrowserTabGroup({ tabIds, createProperties: { windowId } }, { title, color, collapsed });
      }
    }
    if (openedCount) result.windowsOpened++;
  }
  return result;
}
