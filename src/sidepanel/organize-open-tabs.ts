import { createBrowserTabGroup, minimumBrowserGroupTabs } from '@/platform/create-browser-tab-group';
import { requestOrganizeCategories, requireOrganizeToken } from '@/services/ai-group-organizer';

export { AIGroupOrganizerError } from '@/services/ai-group-organizer';

const MAX_REQUEST_TABS = 1000;
const MAX_SEED_CATEGORIES = 20;
const GROUP_COLORS: chrome.tabGroups.ColorEnum[] = ['blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange', 'grey'];

type OpenTab = { id: number; title: string; url: string };
type OrganizeOpenTabsResult =
    | { status: 'too_few_tabs' }
    | { status: 'applied'; tabCount: number; groupCount: number; skippedSmallGroups: boolean };

type NativeTab = chrome.tabs.Tab & { splitViewId?: number };

function toOpenTab(tab: NativeTab): OpenTab | undefined {
    if (tab.id === undefined || tab.pinned || (tab.groupId ?? -1) !== -1) return;
    try {
        const url = new URL(tab.url ?? '');
        if (url.protocol === 'http:' || url.protocol === 'https:') {
            return { id: tab.id, title: tab.title ?? '', url: url.origin + url.pathname };
        }
    } catch {
        // Missing and invalid addresses are ineligible.
    }
}

async function getEligibleTabs(windowId: number, include?: (tab: OpenTab) => boolean): Promise<OpenTab[]> {
    const tabs: NativeTab[] = await chrome.tabs.query({ windowId });
    const candidates: Array<{ tab: OpenTab; splitViewId: number }> = [];
    const excludedSplitViews = new Set<number>();
    for (const nativeTab of tabs) {
        if (nativeTab.windowId !== windowId) continue;
        const tab = toOpenTab(nativeTab);
        const splitViewId = nativeTab.splitViewId ?? -1;
        if (tab && (!include || include(tab))) {
            candidates.push({ tab, splitViewId });
        } else if (splitViewId >= 0) {
            // Native grouping can move both tabs in a split view together.
            excludedSplitViews.add(splitViewId);
        }
    }
    return candidates.filter(({ splitViewId }) => !excludedSplitViews.has(splitViewId)).map(({ tab }) => tab);
}

function getSeedCategories(groups: chrome.tabGroups.TabGroup[]) {
    const seeds = new Map<string, string>();
    for (const { title } of groups) {
        if (!title?.trim()) continue;
        const key = title.trim().toLowerCase();
        if (!seeds.has(key)) seeds.set(key, title);
        if (seeds.size === MAX_SEED_CATEGORIES) break;
    }
    return [...seeds.values()];
}

async function requestCategories(
    windowId: number, tabs: OpenTab[], seedCategories: string[], token: string, moved: Set<number>,
) {
    const categories = new Map<string, { name: string; tabIds: number[] }>();

    let remaining = tabs;
    while (remaining.length >= 2) {
        // Leave two tabs for the final request if the cap would leave one.
        const size = remaining.length === MAX_REQUEST_TABS + 1 ? MAX_REQUEST_TABS - 1 : MAX_REQUEST_TABS;
        const batch = remaining.slice(0, size);
        const unassigned = new Set(batch.map(({ id }) => id));
        const response = await requestOrganizeCategories({ tabs: batch, seedCategories }, token);
        for (const category of response.categories) {
            if (typeof category?.name !== 'string' || !Array.isArray(category.tabIds)) continue;
            const name = category.name.trim();
            if (!name) continue;
            const ids = category.tabIds.filter((id) => unassigned.delete(id));
            if (ids.length === 0) continue;
            const key = name.toLowerCase();
            const existing = categories.get(key);
            if (existing) existing.tabIds.push(...ids);
            else categories.set(key, { name, tabIds: ids });
        }

        remaining = remaining.slice(size);
        if (remaining.length) {
            const remainingUrls = new Map(remaining.map(({ id, url }) => [id, url]));
            remaining = await getEligibleTabs(windowId, ({ id, url }) => !moved.has(id) && remainingUrls.get(id) === url);
        }
    }
    return categories.values();
}

export async function organizeOpenTabs(showNotice: () => Promise<void>): Promise<OrganizeOpenTabsResult> {
    const { id: windowId } = await chrome.windows.getCurrent();
    if (windowId === undefined || windowId < 0 || (await getEligibleTabs(windowId)).length < 2) {
        return { status: 'too_few_tabs' };
    }
    await showNotice();
    const token = await requireOrganizeToken();
    const seedCategories = getSeedCategories(await chrome.tabGroups.query({ windowId }));
    const tabs = await getEligibleTabs(windowId);
    if (tabs.length < 2) return { status: 'too_few_tabs' };

    const moved = new Set<number>();
    const trackMove = (tabId: number) => { moved.add(tabId); };
    chrome.tabs.onMoved.addListener(trackMove);
    chrome.tabs.onDetached.addListener(trackMove);
    const categories = await requestCategories(windowId, tabs, seedCategories, token, moved).finally(() => {
        chrome.tabs.onMoved.removeListener(trackMove);
        chrome.tabs.onDetached.removeListener(trackMove);
    });

    const createdColors = new Set<chrome.tabGroups.ColorEnum>();
    const sentUrls = new Map(tabs.map(({ id, url }) => [id, url]));
    let tabCount = 0;
    let groupCount = 0;
    let skippedSmallGroups = false;

    for (const { name, tabIds } of categories) {
        const requestedIds = new Set(tabIds);
        const key = name.toLowerCase();
        for (let attempt = 0; ; attempt += 1) {
            const groups = await chrome.tabGroups.query({ windowId });
            const existing = groups.find(group => group.title?.trim().toLowerCase() === key);
            const liveTabs = await getEligibleTabs(windowId, ({ id, url }) =>
                requestedIds.has(id) && !moved.has(id) && sentUrls.get(id) === url,
            );
            const ids = liveTabs.map(({ id }) => id);
            if (ids.length === 0) break;
            if (!existing && ids.length < minimumBrowserGroupTabs()) {
                skippedSmallGroups = true;
                break;
            }
            try {
                if (existing) {
                    await chrome.tabs.group({ groupId: existing.id, tabIds: ids });
                } else {
                    const usedColors = new Set([...createdColors, ...groups.map(group => group.color)]);
                    const color = GROUP_COLORS.find(candidate => !usedColors.has(candidate))
                        ?? GROUP_COLORS[groupCount % GROUP_COLORS.length];
                    await createBrowserTabGroup({ tabIds: ids, createProperties: { windowId } }, { title: name, color });
                    createdColors.add(color);
                }
                tabCount += ids.length;
                groupCount += 1;
                break;
            } catch (error) {
                // A tab or target group can disappear before the browser handles the grouping call.
                const message = String(error);
                const tabChanged = /(?:no|invalid) tab (?:with )?id|tabs must be in the same window/i.test(message);
                const groupDisappeared = existing && /(?:no|invalid) group (?:with )?id/i.test(message);
                if (attempt > 0 || (!tabChanged && !groupDisappeared)) throw error;
            }
        }
    }

    return { status: 'applied', tabCount, groupCount, skippedSmallGroups };
}
