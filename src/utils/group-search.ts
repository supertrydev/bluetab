import { matchesSearch, normalizeForSearch } from './search-text';
import type { TabGroup, TabItem, Tag } from '@/types/models';

const tabMatches = (tab: TabItem, query: string) =>
  matchesSearch(tab.title, query) || matchesSearch(tab.url, query);

export function getGroupSearchMetadata(group: TabGroup, tagNames: ReadonlyMap<string, string>): string[] {
  return [group.notes ?? '', ...(group.tags ?? []).flatMap(id => tagNames.get(id) ?? [])];
}

/** Name, note, tabs and tags: what a search in saved groups looks at. */
export function groupMatchesSearch(group: TabGroup, tags: Tag[], search: string): boolean {
  const query = normalizeForSearch(search);
  if (!query) return true;
  return matchesSearch(group.name, query)
    || getGroupSearchMetadata(group, new Map(tags.map(tag => [tag.id, tag.name]))).some(text => matchesSearch(text, query))
    || group.tabs.some((tab) => tabMatches(tab, query));
}

/** The tabs to list during a search; all of them when the group itself is what matched. */
export function getSearchVisibleTabs(group: TabGroup, search: string): TabItem[] {
  const query = normalizeForSearch(search);
  if (!query || matchesSearch(group.name, query)) return group.tabs;
  const matching = group.tabs.filter((tab) => tabMatches(tab, query));
  return matching.length > 0 ? matching : group.tabs;
}
