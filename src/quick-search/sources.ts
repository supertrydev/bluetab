import { isNewTabPage } from '@/newtab/identity';
import { brainDumpLine } from '@/utils/brain-dump-text';
import { groupRecency } from '@/utils/group-recency';
import { ArchiveStorageService } from '@/utils/archive-storage';
import { BrainDumpService } from '@/services/brain-dump-service';
import { FocusService } from '@/services/focus-service';
import { HardFocusService } from '@/services/hard-focus-service';
import { PomodoroService } from '@/services/pomodoro-service';
import { isBrowserNewTabUrl } from '@/platform/extension-platform';
import type { Project, TabGroup, Tag } from '@/types/models';
import type { ArchivedGroup } from '@/types/archive';
import { GROUP_ACTIVITY_KEY, type GroupActivityMap } from '@/utils/group-activity';
import { Storage } from '@/utils/storage';
import { normalizeForSearch } from '@/utils/search-text';
import { calculate } from './calculator';
import { availableCommands } from './commands';
import { candidate, type SearchCandidate } from './targets';
import { parseQuickQuery, httpAddress, typedAddress, type Filter } from './query';
import { quickLinkAddress, splitQuickLinkQuery } from './quick-links';
import { readReference, referenceKey, type QuickSearchSettings } from './preferences';
import { hasQuickSearchPermission } from './settings';
import { QUICK_SEARCH_PAGE } from './protocol';

export const lastAccessed = (tab: chrome.tabs.Tab) => (tab as chrome.tabs.Tab & { lastAccessed?: number }).lastAccessed ?? 0;
export const samePrivacy = (a: chrome.tabs.Tab, b: chrome.tabs.Tab) => Boolean(a.incognito) === Boolean(b.incognito);
export const readGroups = async () => await Storage.get<TabGroup[]>('groups', { throwOnError: true }) ?? [];
export const readProjects = async () => await Storage.get<Project[]>('projects', { throwOnError: true }) ?? [];

export function isVisibleTab(tab: chrome.tabs.Tab, source: chrome.tabs.Tab): tab is chrome.tabs.Tab & { id: number; url: string } {
  return tab.id !== undefined && Boolean(tab.url && tab.url.split('#')[0] !== 'about:blank' && !isBrowserNewTabUrl(tab.url) && !isNewTabPage(tab.url) && !isNewTabPage(tab.pendingUrl)
    && !tab.url.split(/[?#]/)[0].endsWith('/' + QUICK_SEARCH_PAGE)) && samePrivacy(tab, source);
}

export async function loadCoreRows(source: chrome.tabs.Tab) {
  const [tabs, groups, tags, projects, activity] = await Promise.all([
    chrome.tabs.query({}),
    source.incognito ? [] : readGroups(),
    source.incognito ? [] : Storage.get<Tag[]>('tags'),
    source.incognito ? [] : readProjects(),
    source.incognito ? null : Storage.get<GroupActivityMap>(GROUP_ACTIVITY_KEY),
  ]);
  const rows = tabs.filter(tab => isVisibleTab(tab, source)).map(tab => {
    const url = httpAddress(tab.url);
    return candidate({ kind: 'open', tabId: tab.id }, tab.title || tab.url, tab.url, lastAccessed(tab),
      { url: tab.url, favicon: tab.favIconUrl, current: tab.id === source.id, pinned: tab.pinned, muted: tab.mutedInfo?.muted },
      !source.incognito && url ? referenceKey('address', url) : undefined);
  });
  const tagNames = new Map(tags?.map(tag => [tag.id, tag.name]));
  const projectNames = new Map(projects.map(project => [project.id, project.name]));
  for (const group of groups) {
    const { locked } = group;
    rows.push(candidate({ kind: 'group', id: group.id }, group.name, projectNames.get(group.projectId ?? '') ?? '',
      groupRecency(group, activity),
      locked ? { locked } : { tabCount: group.tabs.length, extra: [group.notes, ...(group.tags ?? []).map(id => tagNames.get(id))].filter(Boolean).join(' ') },
      referenceKey('group', group.id)));
    // A locked group can be shown in the Manager, but its tabs cannot be opened until it is unlocked.
    if (locked) continue;
    for (const tab of group.tabs) {
      rows.push(candidate({ kind: 'saved', groupId: group.id, tabId: tab.id }, tab.title || tab.url, group.name, tab.timestamp,
        { url: tab.url, favicon: tab.favicon }, referenceKey('saved', group.id, tab.id)));
    }
  }
  for (const project of projects) rows.push(candidate({ kind: 'project', id: project.id }, project.name, '', project.modified,
    {}, referenceKey('project', project.id)));
  return { rows, groups, projects };
}

export async function loadCommands(source: chrome.tabs.Tab, groups?: TabGroup[]) {
  const [focus, hardFocus, timer, settings, notes, saved] = source.incognito
    ? [undefined, undefined, undefined, undefined, false, []] as const
    : await Promise.all([
      FocusService.getState(), HardFocusService.getState(), PomodoroService.getState(), Storage.getSettings(),
      BrainDumpService.isEnabled(), groups ?? readGroups(),
    ]);
  const last = saved[saved.length - 1];
  return availableCommands({ tab: source, focus, hardFocus, timer, notes, lastGroup: Boolean(last && !last.locked), theme: settings?.theme ?? 'system', inline: isNewTabPage(source.url) });
}

export function publicArchiveGroup(archive: ArchivedGroup | null | undefined): TabGroup | undefined {
  if (!archive || archive.protection.passwordProtected || typeof archive.originalGroup === 'string' || archive.originalGroup.locked) return;
  return archive.originalGroup;
}

export async function loadLateRows(settings: QuickSearchSettings, showNotes = true) {
  const [notes, archives, bookmarks] = await Promise.all([
    BrainDumpService.list({ throwOnError: true }),
    ArchiveStorageService.getArchives({ throwOnError: true }).then(value => Object.values(value.archives)),
    settings.bookmarks ? loadBookmarks() : undefined,
  ]);
  const rows: SearchCandidate[] = [];
  for (const note of showNotes ? notes : []) rows.push(candidate({ kind: 'note', id: note.id }, brainDumpLine(note.text), note.tabContext?.title,
    note.updatedAt ?? note.createdAt, { extra: note.text, url: note.tabContext?.url }, referenceKey('note', note.id)));
  for (const archive of archives) {
    const group = publicArchiveGroup(archive);
    if (!group) continue;
    rows.push(candidate({ kind: 'archive', id: archive.id }, group.name, '', archive.metadata.archivedDate,
      { extra: group.notes }, referenceKey('archive', archive.id)));
    for (const tab of group.tabs) rows.push(candidate({ kind: 'archivedTab', archiveId: archive.id, tabId: tab.id },
      tab.title || tab.url, group.name, tab.timestamp, { url: tab.url, favicon: tab.favicon }, referenceKey('archivedTab', archive.id, tab.id)));
  }
  if (bookmarks) rows.push(...bookmarks);
  return { rows, notes, archives, bookmarksLoaded: bookmarks !== undefined };
}

async function loadBookmarks() {
  if (!await hasQuickSearchPermission('bookmarks')) return;
  const tree = await chrome.bookmarks.getTree().catch(() => undefined);
  if (!tree || !await hasQuickSearchPermission('bookmarks')) return;
  const results: SearchCandidate[] = [];
  const nodes = [...tree];
  while (nodes.length) {
    const node = nodes.pop()!;
    if (node.children) nodes.push(...node.children);
    const url = node.url && httpAddress(node.url);
    if (url) results.push(candidate({ kind: 'bookmark', id: node.id }, node.title || url, url, node.dateAdded, { url },
      referenceKey('bookmark', node.id)));
  }
  return results;
}

export async function loadHistory(text: string) {
  if (!text || !await hasQuickSearchPermission('history')) return [];
  const items = await chrome.history.search({ text, maxResults: 30, startTime: 0 }).catch(() => []);
  if (!await hasQuickSearchPermission('history')) return [];
  return items.flatMap(item => {
    const url = item.url && httpAddress(item.url);
    return url ? [candidate({ kind: 'history', url }, item.title || url, url, item.lastVisitTime, { url },
      referenceKey('history', url))] : [];
  });
}

export function commandCandidates(ids: ReturnType<typeof availableCommands>) {
  return ids.map(id => candidate({ kind: 'command', id }, '', '', 0,
    { label: 'command.' + id }, referenceKey('command', id)));
}

export function queryCandidates(raw: string, filter: Filter | undefined, settings: QuickSearchSettings | undefined, notesEnabled: boolean,
  decimal?: '.' | ',') {
  const { mode, text } = parseQuickQuery(raw, filter);
  if (!text || mode === 'filters') return [];
  const capture = candidate({ kind: 'capture', text }, text, '', 0, { label: 'capture' });
  if (mode === 'note') return notesEnabled ? [capture] : [];
  const rows: SearchCandidate[] = [];
  if (!filter) {
    const number = calculate(text, decimal);
    if (number !== undefined) rows.push(candidate({ kind: 'calculator', text: String(number) }, String(number)));
    const { keyword, query } = splitQuickLinkQuery(text);
    const link = settings?.links.find(item => normalizeForSearch(item.keyword) === keyword && item.enabled);
    const url = link && quickLinkAddress(link, query);
    if (link && url && (query || text !== link.keyword)) rows.push(candidate({ kind: 'link', id: link.id, query }, link.name, url, 0,
      { url, extra: text }, referenceKey('link', link.id)));
  }
  rows.push(candidate({ kind: 'web', text }, text, '', 0, { label: 'web' }));
  if (notesEnabled) rows.push(capture);
  const address = typedAddress(text);
  if (address) rows.push(candidate({ kind: 'address', url: address, title: text }, text, address, 0,
    { url: address, label: 'address' }, settings ? referenceKey('address', address) : undefined));
  return rows;
}

export function linkCandidates(settings: QuickSearchSettings) {
  return settings.links.flatMap(link => {
    const url = quickLinkAddress(link, '');
    return url ? [candidate({ kind: 'link', id: link.id, query: '' }, link.name, url, 0,
      { url, extra: link.keyword }, referenceKey('link', link.id))] : [];
  });
}

export function missingReferences(settings: QuickSearchSettings,
  core: Awaited<ReturnType<typeof loadCoreRows>>, late: Awaited<ReturnType<typeof loadLateRows>>, learnedKeys: string[] = []) {
  const groupIds = new Map(core.groups.map(group => [group.id, group]));
  const projectIds = new Set(core.projects.map(project => project.id));
  const noteIds = new Set(late.notes.map(note => note.id));
  const archiveIds = new Map(late.archives.map(archive => [archive.id, archive]));
  const bookmarkKeys = new Set(late.rows.filter(item => item.row.kind === 'bookmark').map(item => item.key));
  return [...new Set([...settings.references.map(ref => ref.key), ...learnedKeys])].flatMap(key => {
    const parts = readReference(key);
    if (!parts) return [];
    const [kind, id, tabId] = parts;
    const group = groupIds.get(id);
    const archive = archiveIds.get(id);
    const archiveGroup = publicArchiveGroup(archive);
    const dead = (kind === 'group' && !group)
      || (kind === 'saved' && (!group || !group.locked && !group.tabs.some(tab => tab.id === tabId)))
      || (kind === 'project' && !projectIds.has(id))
      || (kind === 'note' && !noteIds.has(id))
      || (kind === 'archive' && !archive)
      || (kind === 'archivedTab' && (!archive || archiveGroup && !archiveGroup.tabs.some(tab => tab.id === tabId)))
      || (kind === 'bookmark' && late.bookmarksLoaded && !bookmarkKeys.has(key))
      || (kind === 'link' && !settings.links.some(link => link.id === id));
    return dead ? [key] : [];
  });
}
