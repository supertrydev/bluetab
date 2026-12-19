import type { TabGroup, TabItem } from '../types/models';
import { isSupportedSavedAddress, tryOpenSavedAddress, type AddressFailure } from '../platform/open-saved-address';
import { createUncountedTab, createUncountedWindow } from './stats-service';

const defaultApis = { createTab: createUncountedTab, createWindow: createUncountedWindow };

export interface RestoreBrowserTabsApis {
    createTab: (properties: chrome.tabs.CreateProperties) => Promise<{ id?: number }>;
    createWindow: (data: chrome.windows.CreateData) => Promise<{ id?: number; tabs?: Array<{ id?: number }> }>;
}

export async function restoreBrowserTabs(tabs: TabItem[], {
    newWindow = false,
    focused = true,
    active,
    windowId,
    incognito,
    apis = defaultApis,
    supportedOnly = false,
}: {
    newWindow?: boolean;
    focused?: boolean;
    active?: boolean;
    windowId?: number;
    incognito?: boolean;
    apis?: RestoreBrowserTabsApis;
    supportedOnly?: boolean;
} = {}) {
    const createdTabIds: number[] = [];
    const restoredIds = new Set<string>();
    const failures: AddressFailure[] = [];
    let targetWindowId: number | undefined;
    let windowCreated = false;

    for (const tab of tabs) {
        if (supportedOnly && !isSupportedSavedAddress(tab.url)) {
            failures.push({ url: tab.url, reason: 'address' });
            continue;
        }
        const result = await tryOpenSavedAddress(tab.url, async () => {
            if (newWindow && !windowCreated) {
                const window = await apis.createWindow({ url: tab.url, focused, ...(incognito && { incognito }) });
                targetWindowId = window.id;
                windowCreated = true;
                return window.tabs?.[0]?.id;
            }
            const destination = windowCreated ? targetWindowId : windowId;
            const opened = await apis.createTab({
                url: tab.url,
                ...(destination !== undefined && { windowId: destination }),
                ...(active !== undefined && { active }),
            });
            return opened.id;
        });
        if (result.failure) failures.push(result.failure);
        else {
            restoredIds.add(tab.id);
            if (result.opened !== undefined) createdTabIds.push(result.opened);
        }
    }
    return { createdTabIds, restoredIds, failures, targetWindowId };
}

export function removeRestoredTabs(groups: TabGroup[], groupId: string, restoredIds: Set<string>): TabGroup[] {
    if (restoredIds.size === 0) return groups;
    return groups.flatMap(group => {
        if (group.id !== groupId) return [group];
        const tabs = group.tabs.filter(tab => !restoredIds.has(tab.id));
        return tabs.length ? [{ ...group, tabs, modified: Date.now() }] : [];
    });
}
