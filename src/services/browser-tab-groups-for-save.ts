import { Storage } from '../utils/storage';
import { isHiddenGroupTitle, VTL_TAB_METADATA_KEY, type VtlTabMeta } from './visible-tab-limit-service';

type GroupedTab = Partial<Pick<chrome.tabs.Tab, 'id' | 'groupId'>>;

const restoredGroupKey = (groupId: number) => `restored_native_group:${groupId}`;

interface RestoredGroupLink { id: string; title: string }

/** Remembers which saved group a browser group came from, and the title it was given. */
export async function linkRestoredBrowserGroup(groupId: number, saved: { id: string; name: string }): Promise<void> {
    try {
        const link: RestoredGroupLink = { id: saved.id, title: saved.name };
        await chrome.storage.session?.set({ [restoredGroupKey(groupId)]: link });
    } catch {
        // URL-based Group Memory still works if the browser cannot store the link.
    }
}

export async function resolveBrowserTabGroups<T extends GroupedTab>(tabs: T[]) {
    const resolved = new Map<T, { key: string; title?: string; link?: RestoredGroupLink }>();
    if (!chrome.tabGroups?.get) return resolved;

    const ids = new Set(tabs.flatMap(tab => tab.groupId !== undefined && tab.groupId >= 0 ? [tab.groupId] : []));
    const groups = new Map<number, chrome.tabGroups.TabGroup>();
    await Promise.all([...ids].map(async id => {
        try {
            const group = await chrome.tabGroups.get(id);
            if (group) groups.set(id, group);
        } catch {
            // The group may have disappeared between the tab query and the save.
        }
    }));

    let metadata: Record<number, VtlTabMeta> | null = null;
    const parents = new Map<number, chrome.tabGroups.TabGroup[]>();
    for (const group of groups.values()) {
        if (!isHiddenGroupTitle(group.title)) continue;
        metadata ??= await Storage.get<Record<number, VtlTabMeta>>(VTL_TAB_METADATA_KEY) ?? {};
        if (parents.has(group.windowId)) continue;
        let candidates: chrome.tabGroups.TabGroup[] | undefined;
        try {
            candidates = await chrome.tabGroups.query?.({ windowId: group.windowId });
        } catch {
            // Any parent already found among the selected tabs remains usable.
        }
        parents.set(group.windowId, candidates ?? [...groups.values()].filter(candidate => candidate.windowId === group.windowId));
    }
    const parentIds = [...parents.values()].flatMap(candidates => candidates.map(candidate => candidate.id));
    const linkKeys = [...new Set([...groups.keys(), ...parentIds])].map(restoredGroupKey);
    let links: Record<string, RestoredGroupLink> | undefined;
    if (linkKeys.length) {
        try {
            links = await chrome.storage.session?.get(linkKeys);
        } catch {
            // Older browsers may not expose session storage.
        }
    }
    for (const tab of tabs) {
        const group = tab.groupId === undefined ? undefined : groups.get(tab.groupId);
        if (!group) continue;
        if (!isHiddenGroupTitle(group.title)) {
            resolved.set(tab, {
                key: String(group.id), title: group.title,
                link: links?.[restoredGroupKey(group.id)],
            });
            continue;
        }
        const original = tab.id === undefined ? undefined : metadata?.[tab.id]?.originalGroup;
        if (!original || isHiddenGroupTitle(original.title)) continue;
        const parent = parents.get(group.windowId)?.find(candidate =>
            candidate.id === original.id && !isHiddenGroupTitle(candidate.title));
        const matchingParents = parents.get(group.windowId)?.filter(candidate =>
            candidate.title === original.title && candidate.color === original.color);
        const recovered = parent ?? (matchingParents?.length === 1 ? matchingParents[0] : undefined);
        resolved.set(tab, {
            key: recovered ? String(recovered.id) : original.id === undefined
                ? JSON.stringify([group.windowId, original.title, original.color])
                : JSON.stringify([group.windowId, original.id]),
            title: recovered ? recovered.title : original.title,
            link: links?.[restoredGroupKey(recovered?.id ?? original.id ?? -1)],
        });
    }
    return resolved;
}
