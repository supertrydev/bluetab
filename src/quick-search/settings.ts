import { hasHistoryPermission, requestHistoryPermission } from '@/services/history-permission';
import { getResolvedLanguage } from '@/i18n';
export { openShortcutSettings, SHORTCUTS_SETTINGS_LABEL } from '@/platform/extension-platform';
import { SHORTCUTS_SETTINGS_LABEL } from '@/platform/extension-platform';
import type { TabGroup } from '@/types/models';
import type { ArchiveStorage } from '@/types/archive';
import { Storage } from '@/utils/storage';
import { learnChoice, EMPTY_ORDER, type SearchOrder } from './order';
import {
  defaultQuickSearchSettings, readReference, QUICK_SEARCH_ORDER_KEY, QUICK_SEARCH_SETTINGS_KEY, validateQuickSearchSettings,
  type OptionalSource, type QuickReference, type QuickSearchSettings,
} from './preferences';
import type { QuickLink } from './quick-links';

const options = { skipUnchanged: true, throwOnError: true };

export async function getQuickSearchSettings(): Promise<QuickSearchSettings> {
  return validateQuickSearchSettings(await Storage.get(QUICK_SEARCH_SETTINGS_KEY, options))
    ?? defaultQuickSearchSettings(await getResolvedLanguage());
}

// A title stored before a group was locked must not reappear in Settings or its search index.
export async function visibleQuickReferences(references: QuickReference[]) {
  const [groups, archives] = await Promise.all([
    references.some(ref => ref.key.startsWith('saved:')) ? Storage.get<TabGroup[]>('groups') : undefined,
    references.some(ref => /^archive(dTab)?:/.test(ref.key)) ? Storage.get<ArchiveStorage>('archivedGroups') : undefined,
  ]);
  return references.filter(ref => {
    const parts = readReference(ref.key);
    if (!parts) return false;
    const [kind, id] = parts;
    if (kind === 'saved') return groups?.some(group => group.id === id && !group.locked);
    if (kind !== 'archive' && kind !== 'archivedTab') return true;
    const archive = archives?.archives[id];
    return archive && !archive.protection.passwordProtected && typeof archive.originalGroup !== 'string' && !archive.originalGroup.locked;
  });
}

async function updateSettings(update: (settings: QuickSearchSettings) => QuickSearchSettings) {
  const language = await getResolvedLanguage();
  return Storage.atomicUpdate<QuickSearchSettings>(QUICK_SEARCH_SETTINGS_KEY, current => {
    const next = update(validateQuickSearchSettings(current) ?? defaultQuickSearchSettings(language));
    const validated = validateQuickSearchSettings(next);
    if (!validated) throw new Error('Invalid Quick Search settings');
    return validated;
  }, null, options);
}

export function saveQuickLink(link: Omit<QuickLink, 'id'> & { id?: string }) {
  const next = { ...link, id: link.id ?? crypto.randomUUID() };
  return updateSettings(settings => ({
    ...settings,
    links: settings.links.some(item => item.id === next.id)
      ? settings.links.map(item => item.id === next.id ? next : item)
      : [...settings.links, next],
  }));
}

export function removeQuickLink(id: string) {
  return updateSettings(settings => ({ ...settings, links: settings.links.filter(link => link.id !== id) }));
}

export function setQuickLinkEnabled(id: string, enabled: boolean) {
  return updateSettings(settings => ({
    ...settings, links: settings.links.map(link => link.id === id ? { ...link, enabled } : link),
  }));
}

export function updateQuickReference(key: string, title: string, changes: Partial<Pick<QuickReference, 'favorite' | 'shortName'>>) {
  return updateSettings(settings => {
    const current = settings.references.find(ref => ref.key === key);
    const next = { favorite: false, shortName: '', ...current, key, title: title.slice(0, 300), ...changes };
    const references = settings.references.filter(ref => ref.key !== key);
    if (next.favorite || next.shortName) references.push(next);
    return { ...settings, references };
  });
}

export function removeQuickReference(key: string) {
  return updateSettings(settings => ({ ...settings, references: settings.references.filter(ref => ref.key !== key) }));
}

export function pruneQuickReferences(keys: readonly string[]) {
  const dead = new Set(keys);
  return updateSettings(settings => ({ ...settings, references: settings.references.filter(ref => !dead.has(ref.key)) }));
}

export async function hasQuickSearchPermission(source: OptionalSource): Promise<boolean> {
  try {
    return source === 'history' ? await hasHistoryPermission() : await chrome.permissions.contains({ permissions: [source] });
  } catch {
    return false;
  }
}

/** Call directly from a user gesture when enabling an optional browser source. */
export async function setQuickSearchSource(source: OptionalSource, enabled: boolean): Promise<boolean> {
  if (enabled) {
    const granted = await (source === 'history' ? requestHistoryPermission() : chrome.permissions.request({ permissions: [source] }))
      .catch(() => false);
    if (!granted) return false;
  }
  await updateSettings(settings => ({ ...settings, [source]: enabled }));
  return true;
}

export async function getQuickSearchShortcut() {
  const shortcut = (await chrome.commands.getAll()).find(command => command.name === 'quick-search')?.shortcut ?? '';
  return { shortcut, settingsLocation: SHORTCUTS_SETTINGS_LABEL };
}

export async function getQuickSearchOrder(): Promise<SearchOrder> {
  return await Storage.get<SearchOrder>(QUICK_SEARCH_ORDER_KEY) ?? EMPTY_ORDER;
}

export function resetQuickSearchOrder(): Promise<SearchOrder> {
  return Storage.atomicUpdate(QUICK_SEARCH_ORDER_KEY, () => EMPTY_ORDER, null, options);
}

export function recordQuickSearchChoice(key: string, query: string) {
  return Storage.atomicUpdate<SearchOrder>(QUICK_SEARCH_ORDER_KEY,
    current => learnChoice(current ?? EMPTY_ORDER, key, query, Date.now()), null, options);
}

export function pruneQuickSearchOrder(keys: readonly string[]) {
  const dead = new Set(keys);
  return Storage.atomicUpdate<SearchOrder>(QUICK_SEARCH_ORDER_KEY, current => {
    const order = current ?? EMPTY_ORDER;
    const rows = order.rows.filter(row => !dead.has(row.key));
    const queries = order.queries.filter(entry => !dead.has(entry.key));
    return rows.length === order.rows.length && queries.length === order.queries.length ? order : { rows, queries };
  }, EMPTY_ORDER, options);
}
