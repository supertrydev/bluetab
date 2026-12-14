import { compareLocalizedStrings } from '@/i18n/format';
import type { ArchivedGroup } from '@/types/archive';
import type { TabGroup, TabItem, Tag } from '@/types/models';
import { addLocalDays } from '@/utils/local-date';
import { matchesSearch } from '@/utils/search-text';

export interface ArchiveEntry {
    archive: ArchivedGroup;
    group?: TabGroup;
    tags: Tag[];
}

export type ArchiveActionKind = 'view' | 'restore' | 'delete';

export interface ArchiveTimelineActions {
    onAction: (kind: ArchiveActionKind, archive: ArchivedGroup, trigger: HTMLButtonElement) => void;
}

export const timeRanges = [
    { days: 7, label: 'archive.search.last7Days' },
    { days: 30, label: 'archive.search.last30Days' },
    { days: 90, label: 'archive.search.last90Days' },
] as const;

export const archiveSorts = [
    { value: 'newest', label: 'archive.search.newestFirst' },
    { value: 'oldest', label: 'archive.search.oldestFirst' },
    { value: 'name', label: 'archive.search.name' },
    { value: 'tabs', label: 'archive.search.mostTabs' },
    { value: 'size', label: 'archive.search.size' },
    { value: 'accessCount', label: 'archive.search.accessCount' },
] as const;

export type ArchiveSort = typeof archiveSorts[number]['value'];

export function matchesDate({ archive }: ArchiveEntry, days: number, now: number) {
    return days === 0 || (
        archive.metadata.archivedDate >= +addLocalDays(new Date(now), -days) && archive.metadata.archivedDate <= now
    );
}

export function sortArchives(entries: ArchiveEntry[], sort: ArchiveSort) {
    // Match ArchiveStorageService's size measure without serializing on every comparison.
    const sizes = sort === 'size' ? new Map(entries.map(entry => [entry, JSON.stringify(entry.archive).length])) : undefined;
    return [...entries].sort((a, b) => {
        const newestFirst = b.archive.metadata.archivedDate - a.archive.metadata.archivedDate;
        switch (sort) {
            case 'name':
                if (!a.group || !b.group) return Number(!a.group) - Number(!b.group) || newestFirst;
                return compareLocalizedStrings(a.group.name, b.group.name) || newestFirst;
            case 'tabs':
                return (b.group?.tabs.length ?? -1) - (a.group?.tabs.length ?? -1) || newestFirst;
            case 'size':
                return (sizes?.get(b) ?? 0) - (sizes?.get(a) ?? 0) || newestFirst;
            case 'accessCount':
                return b.archive.metadata.accessCount - a.archive.metadata.accessCount || newestFirst;
            case 'oldest':
                return -newestFirst;
            default:
                return newestFirst;
        }
    });
}

export function matchingTabs(entry: ArchiveEntry, query: string): TabItem[] {
    const { group, tags } = entry;
    if (!group) return [];
    if (matchesSearch(group.name, query) || tags.some(tag => group.tags?.includes(tag.id) && matchesSearch(tag.name, query))) {
        return group.tabs;
    }
    const matchingTagIds = new Set(tags.filter(tag => matchesSearch(tag.name, query)).map(tag => tag.id));
    return group.tabs.filter(tab => matchesSearch(tab.title, query) || matchesSearch(tab.url, query)
        || tab.tags?.some(id => matchingTagIds.has(id)));
}

export function matchesArchive(entry: ArchiveEntry, query: string) {
    return !query || (entry.group !== undefined && (
        matchesSearch(entry.group.name, query)
        || entry.tags.some(tag => matchesSearch(tag.name, query))
        || matchesSearch(entry.group.notes ?? '', query)
        || matchesSearch(entry.archive.metadata.archiveReason ?? '', query)
        || matchingTabs(entry, query).length > 0
    ));
}
