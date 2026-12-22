import { isNewTabPage } from '@/newtab/identity';
import { createBrowserTabGroup } from '@/platform/create-browser-tab-group';
import type { Settings, TabGroup } from '@/types/models';
import { recordGroupActivity } from '@/utils/group-activity';
import { GroupMemoryStorageService } from '@/utils/group-memory-storage';
import { getDefaultSettings } from '@/utils/sorting';
import { Storage } from '@/utils/storage';
import { linkRestoredBrowserGroup } from './browser-tab-groups-for-save';
import { shouldShowGroupMemoryNotice, showGroupMemoryNotice } from './group-memory-notice';
import { removeRestoredTabs, restoreBrowserTabs } from './restore-browser-tabs';

export async function restoreSavedGroup(group: TabGroup, { windowId, incognito, memoryNotice = true, keepSaved = false, supportedOnly = false }: {
  windowId?: number;
  incognito?: boolean;
  keepSaved?: boolean;
  supportedOnly?: boolean;
  /** False where the one-time Group Memory explanation cannot be shown, such as the background. */
  memoryNotice?: boolean;
} = {}) {
  const settings = await Storage.get<Settings>('settings') || getDefaultSettings();
  const showNotice = memoryNotice && await shouldShowGroupMemoryNotice(settings);
  const currentTabs = await chrome.tabs.query(windowId === undefined ? { currentWindow: true } : { windowId });
  const restoreMode = settings.restoreMode || 'smart';
  const newWindow = restoreMode === 'newWindow' || (restoreMode === 'smart' && currentTabs.some(tab =>
    tab.url && !isNewTabPage(tab.url) && !tab.url.includes('src/options/index.html') && !tab.url.includes('src/settings/index.html')
  ));

  const { createdTabIds, restoredIds, failures, targetWindowId } = await restoreBrowserTabs(group.tabs, {
    newWindow, supportedOnly, focused: !showNotice, active: false, windowId, incognito,
  });
  let groupingFailed = false;
  let updatedGroups: TabGroup[] | undefined;
  if (restoredIds.size) {
    if (settings.tabGroupRestoreMode === 'browserGroups' && createdTabIds.length) {
      try {
        await new Promise(resolve => setTimeout(resolve, 150));
        if (targetWindowId && !showNotice && newWindow) {
          await chrome.windows.update(targetWindowId, { focused: true });
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        const destination = targetWindowId ?? windowId;
        const browserGroupId = await createBrowserTabGroup({
          tabIds: createdTabIds, ...(destination !== undefined && { createProperties: { windowId: destination } }),
        }, { title: group.name });
        await linkRestoredBrowserGroup(browserGroupId, group);
      } catch (error) {
        console.error('Failed to create tab group:', error);
        groupingFailed = true;
      }
    }
    void recordGroupActivity(group.id);
    if (!keepSaved && (settings.restoreBehavior || 'removeFromList') === 'removeFromList') {
      if (settings.groupMemoryEnabled !== false && settings.groupMemoryAutoRemember !== false) {
        await GroupMemoryStorageService.rememberGroup(group);
      }
      updatedGroups = await Storage.atomicUpdate<TabGroup[]>('groups', current =>
        removeRestoredTabs(current ?? [], group.id, restoredIds), [], { skipUnchanged: true, throwOnError: true });
      if (!failures.length && memoryNotice) await showGroupMemoryNotice(settings);
    }
  }
  return { createdTabIds, restoredIds, failures, groupingFailed, updatedGroups };
}
