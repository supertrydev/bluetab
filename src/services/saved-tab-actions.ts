import { createUncountedTab, StatsService } from '@/services/stats-service';
import { shouldShowGroupMemoryNotice, showGroupMemoryNotice } from './group-memory-notice';
import { FlowService } from './flow-service';
import { Storage } from '../utils/storage';
import { getDefaultSettings } from '../utils/sorting';
import { filterDuplicatesBySettings, deduplicateTabs } from '../utils/dedupe';
import { normalizeUrl } from '../utils/normalize';
import { GroupMemoryStorageService, memoryPageKey } from '../utils/group-memory-storage';
import { recordGroupActivity } from '../utils/group-activity';
import { FlowStorageService } from '../utils/flow-storage';
import { autoRenameSavedGroupIfUntitled } from './smart-group-naming';
import type { RememberedGroup, Settings, TabGroup, TabItem } from '../types/models';

import { initI18n, t } from '../i18n';
import { resolveBrowserTabGroups } from './browser-tab-groups-for-save';
import { tryOpenSavedAddress, type AddressFailure } from '../platform/open-saved-address';

type SaveableBrowserTab = Pick<chrome.tabs.Tab, 'id' | 'title' | 'url' | 'favIconUrl' | 'pinned'>
    & Partial<Pick<chrome.tabs.Tab, 'index' | 'windowId' | 'groupId'>>;

export interface RestoreSavedTabOptions {
    url: string;
    tabId: string;
    groupId: string;
    groups: TabGroup[];
    active?: boolean;
    windowId?: number;
    keepSaved?: boolean;
    replaceTabId?: number;
    /** False where the one-time Group Memory explanation cannot be shown, such as the background. */
    memoryNotice?: boolean;
    settingsFallback?: Partial<Settings>;
}

export interface RestoreSavedTabResult {
    updatedGroups: TabGroup[];
    removedFromList: boolean;
    openedTabId?: number;
    failure?: AddressFailure;
}

export interface SaveTabsToBlueTabOptions {
    closeSourceTabs?: boolean;
    now?: number;
    projectId?: string;
    isPro?: boolean;
    mode?: 'auto_organize' | 'preserve_set';
    preserveBrowserGroups?: boolean;
    renameDefaultGroups?: boolean;
    defaultGroupForTab?: (tab: SaveableBrowserTab) => { key: string; name: string };
    onCloseError?: (error: unknown) => void;
}

export interface SaveTabsToBlueTabResult {
    processedCount: number;
    memoryRestoredCount: number;
    flowMatchedCount: number;
    defaultGroupedCount: number;
    closedCount: number;
    savedGroups: TabGroup[];
}

export interface AddTabToExistingGroupResult {
    addedTab: TabItem;
    targetGroup: TabGroup;
    updatedGroups: TabGroup[];
}

function isSavableUrl(url: string | undefined): url is string {
    if (!url) return false;

    return !url.startsWith('chrome-extension://')
        && !url.startsWith('chrome://')
        && !url.startsWith('edge://')
        && !url.startsWith('about:')
        && !url.startsWith('moz-extension://')
        && url !== 'about:blank';
}

function filterSavableTabs<T extends SaveableBrowserTab>(tabs: T[], settings: Settings): T[] {
    return tabs.filter(tab => isSavableUrl(tab.url) && (settings.pinnedTabsMode !== 'exclude' || !tab.pinned));
}

function mapTabsToItems(tabs: SaveableBrowserTab[], now: number): TabItem[] {
    return tabs.map((tab) => ({
        id: crypto.randomUUID(),
        url: tab.url || '',
        title: tab.title || '',
        favicon: tab.favIconUrl,
        timestamp: now,
        groupId: crypto.randomUUID(),
        pinned: tab.pinned || false,
    }));
}

export async function addTabToExistingGroup(
    currentTab: SaveableBrowserTab,
    groupId: string,
    now = Date.now(),
): Promise<AddTabToExistingGroupResult | null> {
    if (!isSavableUrl(currentTab.url)) return null;

    const storedSettings = await Storage.get<Settings>('settings');
    const settings = { ...getDefaultSettings(), ...(storedSettings || {}) };
    const url = currentTab.url;
    const normalizedUrl = normalizeUrl(url);
    const rememberedGroup = (await GroupMemoryStorageService.getMemory()).groups[groupId];
    let newTabItem: TabItem = {
        id: crypto.randomUUID(),
        url,
        title: currentTab.title || '',
        favicon: currentTab.favIconUrl,
        timestamp: now,
        groupId,
        pinned: currentTab.pinned || false,
    };

    let targetGroup: TabGroup | undefined;
    const updatedGroups = await Storage.atomicUpdate<TabGroup[]>('groups', current => {
        const groups = current ?? [];
        const group = groups.find(candidate => candidate.id === groupId);
        if (!group || group.locked || (settings.duplicateHandling === 'reject'
            && group.tabs.some(tab => normalizeUrl(tab.url) === normalizedUrl))) return groups;
        if (rememberedGroup) {
            [newTabItem] = restoreRememberedTabIds(groups, rememberedGroup, [newTabItem]);
        }
        targetGroup = group;
        return groups.map(candidate => candidate === group
            ? { ...group, tabs: [...group.tabs, newTabItem], modified: now } : candidate);
    }, [], { skipUnchanged: true, throwOnError: true });
    return targetGroup ? { addedTab: newTabItem, targetGroup, updatedGroups } : null;
}

function appendNewGroup(
    groups: TabGroup[],
    name: string,
    tabs: TabItem[],
    now: number,
    projectId?: string,
): TabGroup {
    const groupId = crypto.randomUUID();
    const group: TabGroup = {
        id: groupId,
        name,
        tabs: tabs.map(tab => ({ ...tab, groupId })),
        created: now,
        modified: now,
        ...(projectId ? { projectId } : {}),
    };
    groups.push(group);
    return group;
}

function restoreRememberedTabIds(
    groups: TabGroup[],
    remembered: RememberedGroup,
    tabs: TabItem[],
    batchAddresses?: ReadonlySet<string>,
): TabItem[] {
    const usedIds = new Set(groups.flatMap(group => group.tabs.map(tab => tab.id)));
    const rememberedTabs = remembered.tabs.map(tab => ({
        id: tab.originalId, exact: normalizeUrl(tab.url), page: memoryPageKey(tab.url),
    }));
    const matches = new Map<string, string>();
    // Reserve exact matches for the whole batch before a changed fragment can take an ID.
    for (const key of ['exact', 'page'] as const) {
        for (const tab of tabs) {
            if (matches.has(tab.id)) continue;
            const address = key === 'exact' ? normalizeUrl(tab.url) : memoryPageKey(tab.url);
            const match = rememberedTabs.find(item => item[key] === address && item.id && !usedIds.has(item.id)
                && (key === 'exact' || !batchAddresses?.has(item.exact)));
            if (!match) continue;
            usedIds.add(match.id);
            matches.set(tab.id, match.id);
        }
    }
    return tabs.map(tab => ({ ...tab, id: matches.get(tab.id) ?? tab.id, groupId: remembered.id }));
}

async function restoreGroupFromMemory(
    groups: TabGroup[],
    rememberedGroup: RememberedGroup,
    newTabs: TabItem[],
    now: number,
    batchAddresses: ReadonlySet<string>,
    browserTitle?: string,
): Promise<{ added: number; group: TabGroup; recreated: boolean }> {
    const index = groups.findIndex(group => group.id === rememberedGroup.id);
    if (index >= 0) {
        const existing = groups[index];
        const existingUrls = new Set(existing.tabs.map(tab => normalizeUrl(tab.url)));
        const missing = newTabs.filter(tab => !existingUrls.has(normalizeUrl(tab.url)));
        const additional = restoreRememberedTabIds(groups, rememberedGroup, missing, batchAddresses);
        if (additional.length || (browserTitle !== undefined && browserTitle !== existing.name)) {
            groups[index] = {
                ...existing, name: browserTitle ?? existing.name,
                tabs: [...existing.tabs, ...additional], modified: now,
            };
        }
        return { added: additional.length, group: groups[index], recreated: false };
    }

    const projectId = rememberedGroup.projectId && (await Storage.getProjects())
        .some(project => project.id === rememberedGroup.projectId) ? rememberedGroup.projectId : undefined;
    const group: TabGroup = {
        id: rememberedGroup.id,
        name: browserTitle ?? rememberedGroup.name,
        color: rememberedGroup.color,
        tags: rememberedGroup.tags,
        isPinned: rememberedGroup.isPinned,
        pinnedAt: rememberedGroup.pinnedAt,
        projectId,
        notes: rememberedGroup.notes,
        tabs: restoreRememberedTabIds(groups, rememberedGroup, newTabs, batchAddresses),
        created: rememberedGroup.created,
        modified: now,
    };
    groups.push(group);
    return { added: group.tabs.length, group, recreated: true };
}

export async function restoreSavedTabWithBehavior({
    url,
    tabId,
    groupId,
    groups,
    active = true,
    windowId,
    memoryNotice = true,
    keepSaved = false,
    replaceTabId,
    settingsFallback = {},
}: RestoreSavedTabOptions): Promise<RestoreSavedTabResult> {
    const storedSettings = await Storage.get<Settings>('settings');
    const settings = { ...getDefaultSettings(), ...settingsFallback, ...(storedSettings || {}) };
    const showNotice = memoryNotice && await shouldShowGroupMemoryNotice(settings);
    const result = await tryOpenSavedAddress(url, () => replaceTabId === undefined
        ? chrome.tabs.create({ url, active: active && !showNotice, ...(windowId !== undefined && { windowId }) })
        : chrome.tabs.update(replaceTabId, { url }));
    if (result.failure) return { updatedGroups: groups, removedFromList: false, failure: result.failure };
    const openedTab = result.opened;
    await recordGroupActivity(groupId);

    if (keepSaved || settings.restoreBehavior !== 'removeFromList') {
        return {
            updatedGroups: groups,
            removedFromList: false,
            openedTabId: openedTab.id,
        };
    }

    const group = groups.find((candidate) => candidate.id === groupId);
    if (group && settings.groupMemoryEnabled !== false && settings.groupMemoryAutoRemember !== false) {
        await GroupMemoryStorageService.rememberGroup(group);
    }

    const updatedGroups = groups
        .map((candidate) => (
            candidate.id === groupId
                ? {
                    ...candidate,
                    tabs: candidate.tabs.filter((tab) => tab.id !== tabId),
                    modified: Date.now(),
                }
                : candidate
        ))
        .filter((candidate) => candidate.tabs.length > 0);

    await Storage.set('groups', updatedGroups);
    if (group && memoryNotice) await showGroupMemoryNotice(settings);

    return {
        updatedGroups,
        removedFromList: true,
        openedTabId: openedTab.id,
    };
}

function tabsWithSavedAddresses<T extends SaveableBrowserTab>(tabs: T[], groups: TabGroup[]): T[] {
    const saved = new Set(groups.flatMap(group => group.tabs.map(tab => normalizeUrl(tab.url))));
    return tabs.filter(tab => tab.url !== undefined && saved.has(normalizeUrl(tab.url)));
}

export async function addBrowserTabsToExistingGroup<T extends SaveableBrowserTab>(
    tabs: T[],
    groupId: string,
    now = Date.now(),
) {
    const stored = await Storage.get<Settings>('settings');
    const settings = { ...getDefaultSettings(), ...stored };
    const eligible = filterSavableTabs(tabs, settings);
    const items = mapTabsToItems(eligible, now);
    let addedCount = 0;
    let targetName = '';
    const savedGroups = await Storage.atomicUpdate<TabGroup[]>('groups', current => {
        const groups = current ?? [];
        const target = groups.find(group => group.id === groupId);
        if (!target) return groups;
        const additions = deduplicateTabs(filterDuplicatesBySettings(items, groups, settings))
            .map(tab => ({ ...tab, groupId }));
        if (!additions.length) return groups;
        addedCount = additions.length;
        targetName = target.name;
        return groups.map(group => group === target
            ? { ...group, tabs: [...group.tabs, ...additions], modified: now }
            : group);
    }, [], { skipUnchanged: true, throwOnError: true });
    return addedCount ? { addedCount, targetName, savedSources: tabsWithSavedAddresses(eligible, savedGroups) } : null;
}

/** Recheck addresses because a tab can navigate while storage is being written. */
export async function unchangedBrowserTabs<T extends { id?: number; url?: string }>(
    tabs: T[],
): Promise<Array<T & { id: number }>> {
    if (!tabs.some(tab => tab.id !== undefined && tab.url)) return [];
    const live = new Map((await chrome.tabs.query({})).map(tab => [tab.id, tab]));
    return tabs.filter((tab): tab is T & { id: number } => {
        const current = live.get(tab.id);
        return tab.id !== undefined && Boolean(tab.url) && current !== undefined && current.url === tab.url
            && (!current.pendingUrl || current.pendingUrl === tab.url);
    });
}

export async function saveTabsToBlueTab(
    tabs: SaveableBrowserTab[],
    defaultGroupName: string,
    {
        closeSourceTabs = false,
        now = Date.now(),
        projectId,
        isPro = false,
        mode = 'auto_organize',
        preserveBrowserGroups = true,
        renameDefaultGroups = true,
        defaultGroupForTab,
        onCloseError,
    }: SaveTabsToBlueTabOptions = {},
): Promise<SaveTabsToBlueTabResult> {
    const storedSettings = await Storage.get<Settings>('settings');
    const settings = { ...getDefaultSettings(), ...(storedSettings || {}) };
    const filteredTabs = filterSavableTabs(tabs, settings);
    if (preserveBrowserGroups && filteredTabs.every(tab => tab.index !== undefined)) {
        filteredTabs.sort((a, b) => (a.windowId ?? 0) - (b.windowId ?? 0) || a.index! - b.index!);
    }
    const items = mapTabsToItems(filteredTabs, now);
    const browserGroups = await resolveBrowserTabGroups(preserveBrowserGroups ? filteredTabs : []);
    const sourceById = new Map(items.map((item, index) => [item.id, filteredTabs[index]]));

    let processedCount = 0;
    let memoryRestoredCount = 0;
    let flowMatchedCount = 0;
    let defaultGroupedCount = 0;
    let closedCount = 0;
    let groupsCreated = 0;
    const rename: Array<{ group: TabGroup; untitled?: boolean }> = [];
    const integrations: RememberedGroup[] = [];

    const savedGroups = await Storage.atomicUpdate<TabGroup[]>('groups', async current => {
        const existing = current ?? [];
        const dedupedTabs = deduplicateTabs(filterDuplicatesBySettings(items, existing, settings));
        processedCount = dedupedTabs.length;
        if (!processedCount) return existing;

        const groups = [...existing];
        const partitions = new Map<string, { title?: string; link?: { id: string; title: string }; tabs: TabItem[] }>();
        for (const item of dedupedTabs) {
            const browserGroup = browserGroups.get(sourceById.get(item.id)!);
            const key = browserGroup?.key ?? '';
            const bucket = partitions.get(key) ?? {
                title: browserGroup?.title, link: browserGroup?.link, tabs: [] as TabItem[],
            };
            bucket.tabs.push(item);
            partitions.set(key, bucket);
        }

        const batchAddresses = new Set(dedupedTabs.map(tab => normalizeUrl(tab.url)));
        const usedMemory = new Set<string>();
        for (const [key, bucket] of partitions) {
            const isBrowserGroup = key !== '';
            const useMemory = settings.groupMemoryEnabled !== false && (isBrowserGroup || mode === 'auto_organize');
            const memory = useMemory ? await GroupMemoryStorageService.partitionTabsByMemory(bucket.tabs) : undefined;
            if (isBrowserGroup) {
                const hasTitle = Boolean(bucket.title?.trim());
                if (!hasTitle) await initI18n({ manageDocumentMetadata: false });
                const title = hasTitle ? bucket.title! : t('sidepanel.tabsPanel.unnamedGroup');
                const linked = useMemory && bucket.link && !usedMemory.has(bucket.link.id)
                    ? (await GroupMemoryStorageService.getMemory()).groups[bucket.link.id]
                    : undefined;
                // Without a link, the user's own grouping wins over what single tabs remember:
                // a group with another name is never renamed or filled because one of its tabs is here.
                const matches = [...(memory?.buckets.values() ?? [])].filter(match => !usedMemory.has(match.group.id)
                    && (hasTitle ? match.group.name === bucket.title : memory?.remainingTabs.length === 0));
                const remembered = linked ?? (matches.length === 1 ? matches[0].group : undefined);
                // The saved name changes only when the user renamed the browser group after restoring it.
                const newName = linked && hasTitle && bucket.title !== bucket.link!.title ? title : undefined;
                let group: TabGroup;
                if (remembered) {
                    usedMemory.add(remembered.id);
                    const restored = await restoreGroupFromMemory(groups, remembered, bucket.tabs, now, batchAddresses, newName);
                    memoryRestoredCount += restored.added;
                    if (restored.recreated) integrations.push(remembered);
                    group = restored.group;
                } else {
                    group = appendNewGroup(groups, title, bucket.tabs, now, projectId);
                    defaultGroupedCount += group.tabs.length;
                    groupsCreated++;
                    if (!hasTitle) rename.push({ group, untitled: true });
                }
                continue;
            }

            let remainingTabs = memory?.remainingTabs ?? bucket.tabs;
            for (const { group, tabs: rememberedTabs } of memory?.buckets.values() ?? []) {
                const restored = await restoreGroupFromMemory(groups, group, rememberedTabs, now, batchAddresses);
                memoryRestoredCount += restored.added;
                if (restored.recreated) integrations.push(group);
            }
            if (mode === 'auto_organize' && remainingTabs.length) {
                const flowSettings = await FlowStorageService.getFlowSettings();
                if (flowSettings.enabled && flowSettings.rules.length > 0) {
                    // A failing rule must not stop the save: its tabs go to the default group.
                    const flowGroups = [...groups];
                    const flowResult = await FlowService.processTabs(remainingTabs, flowGroups);
                    if (flowResult.success) groups.splice(0, groups.length, ...flowGroups);
                    groupsCreated += flowResult.groupsCreated.length;
                    const matchedIds = new Set((flowResult.success ? flowResult.results : [])
                        .filter(result => result.actionTaken === 'added_to_group' || result.actionTaken === 'created_group')
                        .map(result => result.tabId));
                    flowMatchedCount = matchedIds.size;
                    remainingTabs = remainingTabs.filter(tab => !matchedIds.has(tab.id));
                }
            }

            const defaults = new Map<string, { name: string; tabs: TabItem[] }>();
            for (const item of remainingTabs) {
                const { key: defaultKey, name } = defaultGroupForTab?.(sourceById.get(item.id)!)
                    ?? { key: '', name: defaultGroupName };
                const fallback = defaults.get(defaultKey) ?? { name, tabs: [] };
                fallback.tabs.push(item);
                defaults.set(defaultKey, fallback);
            }
            for (const { name, tabs: fallbackTabs } of defaults.values()) {
                const group = appendNewGroup(groups, name, fallbackTabs, now, projectId);
                defaultGroupedCount += group.tabs.length;
                groupsCreated++;
                if (renameDefaultGroups) rename.push({ group });
            }
        }
        return groups;
    }, [], { skipUnchanged: true, throwOnError: true });

    for (const remembered of integrations) {
        await GroupMemoryStorageService.restoreIntegrationState(remembered.id, remembered.integrationState);
    }
    if (groupsCreated) await StatsService.recordGroupSaved(groupsCreated);

    if (closeSourceTabs && processedCount > 0) {
        try {
            const eligible = tabsWithSavedAddresses(filteredTabs, savedGroups);
            const closing = await unchangedBrowserTabs(eligible);
            if (closing.length) {
                if (mode === 'preserve_set' && !onCloseError) {
                    const managerUrl = chrome.runtime.getURL('src/options/index.html');
                    const currentWindowTabs = await chrome.tabs.query({ currentWindow: true });
                    if (currentWindowTabs.length <= closing.length
                        && !currentWindowTabs.some(tab => tab.url?.startsWith(managerUrl))) {
                        await createUncountedTab({ url: managerUrl });
                    }
                }
                await chrome.tabs.remove(closing.map(tab => tab.id));
                closedCount = closing.length;
            }
        } catch (error) {
            if (!onCloseError) throw error;
            onCloseError(error);
        }
    }

    for (const { group, untitled } of rename) {
        await autoRenameSavedGroupIfUntitled({
            groupId: group.id, initialName: group.name, tabs: group.tabs, isPro,
            ...(untitled && { untitled }),
        });
    }

    return {
        processedCount, memoryRestoredCount, flowMatchedCount, defaultGroupedCount, closedCount,
        savedGroups: (await Storage.get<TabGroup[]>('groups')) ?? savedGroups,
    };
}
