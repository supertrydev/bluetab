import { initI18n, t } from '@/i18n';
import { createUncountedTab, createUncountedWindow } from '@/services/stats-service';
import { getDuplicateBrowserTabs } from '@/utils/dedupe';
import { httpAddress } from './query';
import { lastAccessed, samePrivacy } from './sources';

const UNDO_MS = 7000;

interface ClosedTab {
  windowId: number;
  index: number;
  url: string;
  incognito: boolean;
  pinned: boolean;
  muted: boolean;
  active: boolean;
  groupId: number;
}

interface UndoEntry {
  tabs: ClosedTab[];
  sourceWindowId: number;
  incognito: boolean;
  notified?: boolean;
  until: number;
}

const undoEntries = new Map<string, UndoEntry>();

export function getPendingUndo(source: chrome.tabs.Tab) {
  for (const [token, entry] of [...undoEntries].reverse()) {
    if (entry.until >= Date.now() && entry.sourceWindowId === source.windowId && entry.incognito === Boolean(source.incognito)) {
      return { token, until: entry.until };
    }
  }
}

export async function duplicateTabs(source: chrome.tabs.Tab) {
  const tabs = await chrome.tabs.query({ windowId: source.windowId });
  return getDuplicateBrowserTabs(tabs.flatMap(tab => {
    const url = tab.url && httpAddress(tab.url);
    return url && tab.id !== undefined && samePrivacy(tab, source)
      ? [{ ...tab, id: tab.id, url, lastAccessed: lastAccessed(tab) }] : [];
  }));
}

export async function closeWithUndo(tabs: chrome.tabs.Tab[], source: chrome.tabs.Tab) {
  // Close the launcher host last so an in-flight close can still publish Undo.
  const ordered = [...tabs].sort((a, b) => Number(a.id === source.id) - Number(b.id === source.id));
  const closed: ClosedTab[] = [];
  for (const target of ordered) {
    if (target.id === undefined) continue;
    const tab = await chrome.tabs.get(target.id).catch(() => undefined);
    const url = tab?.url && httpAddress(tab.url);
    if (!tab || !url || !samePrivacy(tab, source) || tab.windowId !== target.windowId
        || url !== httpAddress(target.url ?? '')) continue;
    try {
      await chrome.tabs.remove(target.id);
      closed.push({ windowId: tab.windowId, url, index: tab.index, pinned: tab.pinned, muted: Boolean(tab.mutedInfo?.muted),
        active: tab.active, groupId: tab.groupId ?? -1, incognito: Boolean(tab.incognito) });
    } catch {
      // A tab may already have been closed by the user.
    }
  }
  if (!closed.length) return;
  const token = 'quick-search-undo:' + crypto.randomUUID();
  const until = Date.now() + UNDO_MS;
  undoEntries.set(token, { tabs: closed, until, sourceWindowId: source.windowId, incognito: Boolean(source.incognito) });
  setTimeout(() => {
    undoEntries.delete(token);
    chrome.notifications.clear(token, () => { void chrome.runtime.lastError; });
  }, UNDO_MS);

  return { token, until };
}

export function notifyUndo(token: string) {
  const entry = undoEntries.get(token);
  if (!entry || entry.notified || entry.until <= Date.now()) return;
  entry.notified = true;
  void initI18n({ manageDocumentMetadata: false }).then(() => {
    if (!undoEntries.has(token)) return;
    return chrome.notifications.create(token, {
      type: 'basic', title: t('quickSearch.action.undo'), message: t('quickSearch.tabsClosed'),
      iconUrl: chrome.runtime.getURL('src/assets/icon128.png'),
    });
  }).catch(() => {});
}

export async function undoClose(token: string): Promise<boolean> {
  const entry = undoEntries.get(token);
  if (!entry || entry.until < Date.now()) return false;
  undoEntries.delete(token);
  chrome.notifications.clear(token, () => { void chrome.runtime.lastError; });
  const destinations = new Map<number, number>();
  let restored = false;
  for (const tab of entry.tabs.sort((a, b) => a.index - b.index)) {
    let windowId = destinations.get(tab.windowId) ?? tab.windowId;
    const window = await chrome.windows.get(windowId).catch(() => undefined);
    try {
      if (!window || Boolean(window.incognito) !== tab.incognito) {
        const replacement = await createUncountedWindow({ incognito: tab.incognito, focused: tab.active });
        if (replacement.id === undefined) continue;
        windowId = replacement.id;
        destinations.set(tab.windowId, windowId);
        const placeholder = replacement.tabs?.[0]?.id;
        if (placeholder !== undefined) {
          await chrome.tabs.update(placeholder, { url: tab.url, pinned: tab.pinned, muted: tab.muted });
          restored = true;
          continue;
        }
      }
      const opened = await createUncountedTab({ windowId, url: tab.url, index: tab.index, pinned: tab.pinned, active: tab.active });
      if (tab.muted && opened.id !== undefined) await chrome.tabs.update(opened.id, { muted: true });
      // The browser group is gone if this was its last tab.
      if (tab.groupId >= 0 && opened.id !== undefined) {
        await chrome.tabs.group({ tabIds: opened.id, groupId: tab.groupId }).catch(() => {});
      }
      restored = true;
    } catch {
      // Allow the remaining tabs to be restored if a window disappears.
    }
  }
  return restored;
}
