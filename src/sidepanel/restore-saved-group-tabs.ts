import { linkRestoredBrowserGroup } from '@/services/browser-tab-groups-for-save';
import { restoreBrowserTabs, type RestoreBrowserTabsApis } from '@/services/restore-browser-tabs';
import { createBrowserTabGroup } from '@/platform/create-browser-tab-group';
import type { Settings, TabGroup } from '../types/models';

export interface RestoreSidepanelGroupTabsApis extends RestoreBrowserTabsApis {
  createGroup: (options: { tabIds: number[] }, properties: { title: string }) => Promise<number>;
}

interface RestoreSidepanelGroupTabsInput {
  group: TabGroup;
  settings: Pick<Partial<Settings>, 'restoreMode' | 'tabGroupRestoreMode'>;
  currentTabs: ReadonlyArray<{ url?: string }>;
  apis?: RestoreSidepanelGroupTabsApis;
  keepFocus?: boolean;
}

function shouldCreateNewWindow(
  restoreMode: Settings['restoreMode'] | undefined,
  currentTabs: ReadonlyArray<{ url?: string }>,
): boolean {
  switch (restoreMode ?? 'smart') {
    case 'newWindow':
      return true;
    case 'currentWindow':
      return false;
    case 'smart':
      return currentTabs.some(tab => (
        tab.url
        && !tab.url.includes('src/popup/')
        && !tab.url.includes('src/options/')
        && !tab.url.includes('src/settings/')
      ));
  }
}

export async function restoreSidepanelGroupTabs({
  group,
  settings,
  currentTabs,
  apis,
  keepFocus = false,
}: RestoreSidepanelGroupTabsInput) {
  const result = await restoreBrowserTabs(group.tabs, {
    newWindow: shouldCreateNewWindow(settings.restoreMode, currentTabs),
    focused: !keepFocus,
    active: keepFocus ? false : undefined,
    apis,
  });
  if (settings.tabGroupRestoreMode === 'browserGroups' && result.createdTabIds.length > 0) {
    try {
      const groupId = await (apis?.createGroup ?? createBrowserTabGroup)({ tabIds: result.createdTabIds }, { title: group.name });
      await linkRestoredBrowserGroup(groupId, group);
    } catch (groupingError) {
      return { ...result, groupingError };
    }
  }
  return { ...result, groupingError: undefined };
}
