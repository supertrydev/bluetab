import type { TabGroup } from '@/types/models';
import { createBrowserTabGroup } from '@/platform/create-browser-tab-group';
import { GroupMemoryStorageService } from '@/utils/group-memory-storage';
import { Storage } from '@/utils/storage';
import { restoreBrowserTabs } from './restore-browser-tabs';
import { shouldShowGroupMemoryNotice, showGroupMemoryNotice } from './group-memory-notice';
import { restoreSavedGroup } from './restore-saved-group';
import { restoreSavedTabWithBehavior } from './saved-tab-actions';

jest.mock('./browser-tab-groups-for-save', () => ({ linkRestoredBrowserGroup: jest.fn() }));
jest.mock('./group-memory-notice', () => ({
  shouldShowGroupMemoryNotice: jest.fn().mockResolvedValue(false), showGroupMemoryNotice: jest.fn(),
}));
jest.mock('@/platform/create-browser-tab-group', () => ({ createBrowserTabGroup: jest.fn().mockResolvedValue(13) }));
jest.mock('@/utils/group-memory-storage', () => ({ GroupMemoryStorageService: { rememberGroup: jest.fn() } }));
jest.mock('@/utils/group-activity', () => ({ recordGroupActivity: jest.fn() }));
jest.mock('./restore-browser-tabs', () => ({
  ...jest.requireActual('./restore-browser-tabs'),
  restoreBrowserTabs: jest.fn(),
}));

const group: TabGroup = {
  id: 'group', name: 'Research', created: 1, modified: 1,
  tabs: [
    { id: 'opened', url: 'https://local.test', title: 'Opened', timestamp: 1, groupId: 'group' },
    { id: 'local', url: 'file:///tmp/local.html', title: 'File', timestamp: 1, groupId: 'group' },
  ],
};

afterEach(() => jest.restoreAllMocks());

it('restores into the source window, groups the opened tabs there and preserves failed addresses', async () => {
  jest.spyOn(Storage, 'get').mockImplementation(async key => key === 'settings'
    ? { restoreMode: 'currentWindow', restoreBehavior: 'removeFromList', tabGroupRestoreMode: 'browserGroups' }
    : [group]);
  const store = jest.spyOn(Storage, 'set').mockResolvedValue();
  jest.mocked(chrome.tabs.query).mockResolvedValue([]);
  const failures = [{ url: group.tabs[1].url, reason: 'fileAccess' as const }];
  jest.mocked(restoreBrowserTabs).mockResolvedValue({
    createdTabIds: [7], restoredIds: new Set(['opened']), failures, targetWindowId: undefined,
  });
  const result = await restoreSavedGroup(group, { windowId: 42 });
  expect(chrome.tabs.query).toHaveBeenCalledWith({ windowId: 42 });
  expect(restoreBrowserTabs).toHaveBeenCalledWith(group.tabs, expect.objectContaining({ newWindow: false, windowId: 42 }));
  expect(createBrowserTabGroup).toHaveBeenCalledWith({ tabIds: [7], createProperties: { windowId: 42 } }, { title: 'Research' });
  expect(GroupMemoryStorageService.rememberGroup).toHaveBeenCalledWith(group);
  expect(store).toHaveBeenCalledWith('groups', [{ ...group, tabs: [group.tabs[1]], modified: expect.any(Number) }]);
  expect(result.failures).toEqual(failures);
});

it('opens in front and leaves the one-time explanation for later when the background restores', async () => {
  jest.mocked(shouldShowGroupMemoryNotice).mockResolvedValue(true);
  jest.spyOn(Storage, 'get').mockImplementation(async key => key === 'settings' ? { restoreMode: 'newWindow' } : [group]);
  jest.spyOn(Storage, 'set').mockResolvedValue();
  jest.mocked(chrome.tabs.query).mockResolvedValue([]);
  jest.mocked(chrome.tabs.create).mockResolvedValue({ id: 8 } as never);
  jest.mocked(restoreBrowserTabs).mockResolvedValue({
    createdTabIds: [7], restoredIds: new Set(['opened', 'local']), failures: [], targetWindowId: 5,
  });
  await restoreSavedGroup(group, { memoryNotice: false });
  expect(restoreBrowserTabs).toHaveBeenLastCalledWith(group.tabs, expect.objectContaining({ focused: true }));
  await restoreSavedTabWithBehavior({
    url: group.tabs[0].url, tabId: 'opened', groupId: group.id, groups: [group], windowId: 42, memoryNotice: false,
  });
  expect(chrome.tabs.create).toHaveBeenLastCalledWith({ url: group.tabs[0].url, active: true, windowId: 42 });
  expect(showGroupMemoryNotice).not.toHaveBeenCalled();
});
