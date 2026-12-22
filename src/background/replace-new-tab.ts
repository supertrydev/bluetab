import type { NewTabFocus } from '@/config/new-tab';
import { NEW_TAB_PAGE, NEW_TAB_SEARCH_HASH, NEW_TAB_UPDATE_PAGE } from '@/newtab/identity';
import { IS_FIREFOX } from '@/platform/browser-target';
import { isBrowserNewTabUrl } from '@/platform/extension-platform';
import { createUncountedTab } from '@/services/stats-service';

function isNativeNewTab(tab: chrome.tabs.Tab): boolean {
  const url = tab.pendingUrl || tab.url;
  return IS_FIREFOX ? url === 'about:newtab' || url === 'about:home'
    : isBrowserNewTabUrl(url) || !tab.pendingUrl && url === 'about:blank';
}

const replacements = new Map<number, number>();
let replacementVersion = 0;
const syntheticRemovals = new Set<number>();

export function replacingNewTab(windowId: number): boolean {
  return replacements.has(windowId);
}

export const newTabReplacementVersion = () => replacementVersion;

export function consumeReplacementRemoval(tabId: number): boolean {
  return syntheticRemovals.delete(tabId);
}

async function removeReplacementTab(tabId: number) {
  syntheticRemovals.add(tabId);
  try {
    await chrome.tabs.remove(tabId);
  } catch (error) {
    syntheticRemovals.delete(tabId);
    throw error;
  }
}

/** Waits until a background tab has left its first blank page, for a moment at most. */
async function pageStarted(tabId: number) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if ((await chrome.tabs.get(tabId)).url !== 'about:blank') return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

type OpenMode = NewTabFocus | false;

export async function openCustomNewTab(tab: chrome.tabs.Tab, getMode: () => OpenMode | Promise<OpenMode>): Promise<void> {
  if (tab.id === undefined || tab.incognito || !isNativeNewTab(tab)) return;
  const mode = await getMode();
  if (!mode) return;
  const originalId = tab.id;
  const windowId = tab.windowId;
  const pageUrl = chrome.runtime.getURL(NEW_TAB_PAGE);
  const focusUrl = pageUrl + NEW_TAB_SEARCH_HASH;
  // Chromium's native NTP can retain Brave's footer after an in-place update.
  const updateUrl = IS_FIREFOX ? pageUrl : chrome.runtime.getURL(NEW_TAB_UPDATE_PAGE);
  const get = (id: number) => chrome.tabs.get(id).catch(() => undefined);
  const original = async () => {
    const current = await get(originalId);
    return current?.windowId === windowId && !current.incognito && isNativeNewTab(current) ? current : undefined;
  };

  async function updateOriginal() {
    if (await original()) await chrome.tabs.update(originalId, { url: updateUrl }).catch(() => {});
  }

  if (mode === 'addressBar') {
    await updateOriginal();
    return;
  }

  async function replace() {
    const current = await original();
    if (!current) return;
    let created: chrome.tabs.Tab;
    try {
      const { index, active, pinned, openerTabId } = current;
      // Firefox is still moving focus to the address bar of its own new tab. Switching
      // to a page that has already started is what puts the cursor in the page.
      created = await createUncountedTab({
        url: focusUrl, windowId, index, active: active && !IS_FIREFOX, pinned, openerTabId,
      });
      if (created.id === undefined) throw new Error('New tab unavailable');
    } catch {
      await updateOriginal();
      return;
    }

    const id = created.id;
    const provisional = async () => {
      const replacement = await get(id);
      const url = replacement?.pendingUrl || replacement?.url;
      // The page removes its one-time focus fragment when it starts.
      return replacement?.windowId === windowId && (url === focusUrl || url === pageUrl)
        ? replacement : undefined;
    };
    try {
      if (IS_FIREFOX) await pageStarted(id);
      if (current.groupId >= 0 && created.groupId !== current.groupId) {
        await chrome.tabs.group({ groupId: current.groupId, tabIds: [id] });
      }
      const [replacement, live] = await Promise.all([provisional(), original()]);
      if (replacement && live && live.groupId === current.groupId) {
        // Joining a group can shift the replacement to its end.
        const index = live.index - Number(replacement.index < live.index);
        if (replacement.index !== index) {
          await chrome.tabs.move(id, { index });
          if (!await provisional() || !await original()) throw new Error('Tab changed during replacement');
        }
        // Firefox goes to the successor as it closes the original, so both changes show at once.
        await Promise.all([
          IS_FIREFOX && chrome.tabs.update(originalId, { successorTabId: id } as chrome.tabs.UpdateProperties),
          removeReplacementTab(originalId),
        ]);
        return;
      }
    } catch {
      // The original can close or move while the native group is being updated.
    }
    const remaining = await chrome.tabs.query({ windowId }).catch(() => []);
    if (remaining.some(other => other.id !== id) && await provisional()) {
      await removeReplacementTab(id).catch(() => {});
      // The browser can put the original in a group at the same moment.
      await updateOriginal();
    }
  }

  replacementVersion++;
  replacements.set(windowId, (replacements.get(windowId) ?? 0) + 1);
  try { await replace(); } finally {
    replacementVersion++;
    const remaining = replacements.get(windowId)! - 1;
    if (remaining) replacements.set(windowId, remaining);
    else replacements.delete(windowId);
  }
}
