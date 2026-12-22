import { normalizeForSearch } from '@/utils/search-text';
import { httpAddress } from './query';
import type { SupportedLanguage } from '@/i18n';
import { defaultQuickLinks, isQuickKeyword, isQuickTemplate, type QuickLink } from './quick-links';

export const QUICK_SEARCH_SETTINGS_KEY = 'quickSearchSettings';
export const QUICK_SEARCH_ORDER_KEY = 'quickSearchOrder';
export const REFERENCE_LIMIT = 200;

export type OptionalSource = 'bookmarks' | 'history';
export interface QuickReference {
  key: string;
  title: string;
  favorite: boolean;
  shortName: string;
}

export interface QuickSearchSettings {
  links: QuickLink[];
  references: QuickReference[];
  bookmarks: boolean;
  history: boolean;
}

export function defaultQuickSearchSettings(language?: SupportedLanguage): QuickSearchSettings {
  return { links: defaultQuickLinks(language), references: [], bookmarks: false, history: false };
}

export function referenceKey(kind: string, ...parts: string[]): string {
  return kind + ':' + JSON.stringify(parts);
}

export function readReference(key: string): [string, ...string[]] | undefined {
  const colon = key.indexOf(':');
  const kind = key.slice(0, colon);
  if (key.length > 2200 || colon < 0) return;
  try {
    const parts: unknown = JSON.parse(key.slice(colon + 1));
    const numberOfParts = kind === 'saved' || kind === 'archivedTab' ? 2 : 1;
    if (!Array.isArray(parts) || parts.length !== numberOfParts || !parts.every(part => typeof part === 'string' && part.length)) return;
    if (['address', 'history'].includes(kind) ? httpAddress(parts[0]) : [
      'group', 'saved', 'project', 'note', 'archive', 'archivedTab', 'bookmark', 'command', 'link',
    ].includes(kind)) return [kind, ...parts];
  } catch {
    // Invalid reference.
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function validateQuickLink(value: unknown): value is QuickLink {
  const link = record(value);
  return !!link && typeof link.id === 'string' && !!link.id && link.id.length <= 100
    && typeof link.name === 'string' && !!link.name.trim() && link.name.length <= 100
    && typeof link.keyword === 'string' && isQuickKeyword(link.keyword)
    && typeof link.template === 'string' && link.template.length <= 2000 && isQuickTemplate(link.template)
    && typeof link.enabled === 'boolean';
}

export function validateQuickSearchSettings(value: unknown): QuickSearchSettings | undefined {
  const settings = record(value);
  if (!settings || !Array.isArray(settings.links) || settings.links.length > 100
    || !Array.isArray(settings.references) || settings.references.length > REFERENCE_LIMIT
    || typeof settings.bookmarks !== 'boolean' || typeof settings.history !== 'boolean') return;
  const ids = new Set<string>();
  const keywords = new Set<string>();
  const links: QuickLink[] = [];
  for (const link of settings.links) {
    if (!validateQuickLink(link)) return;
    const keyword = normalizeForSearch(link.keyword);
    if (ids.has(link.id) || keywords.has(keyword)) return;
    ids.add(link.id);
    keywords.add(keyword);
    links.push({ id: link.id, name: link.name, keyword: link.keyword, template: link.template, enabled: link.enabled });
  }
  const keys = new Set<string>();
  const names = new Set<string>();
  const references: QuickReference[] = [];
  for (const value of settings.references) {
    const item = record(value);
    if (!item || typeof item.key !== 'string' || !readReference(item.key) || keys.has(item.key)
      || typeof item.title !== 'string' || item.title.length > 300
      || typeof item.favorite !== 'boolean' || typeof item.shortName !== 'string'
      || (item.shortName && !isQuickKeyword(item.shortName))) return;
    const name = normalizeForSearch(item.shortName);
    if (name && names.has(name)) return;
    if (name) names.add(name);
    keys.add(item.key);
    references.push({ key: item.key, title: item.title, favorite: item.favorite, shortName: item.shortName });
  }
  return { links, references, bookmarks: settings.bookmarks, history: settings.history };
}

export function quickLinkErrors(link: QuickLink, settings: QuickSearchSettings) {
  const keyword = normalizeForSearch(link.keyword);
  const taken = settings.links.some(other => other.id !== link.id && normalizeForSearch(other.keyword) === keyword)
    || settings.references.some(ref => ref.shortName && normalizeForSearch(ref.shortName) === keyword);
  return {
    name: !link.name.trim() ? 'required' : '',
    keyword: !isQuickKeyword(link.keyword) ? 'invalidName' : taken ? 'taken' : '',
    template: !/^https?:\/\//i.test(link.template) ? 'http' : !link.template.includes('{query}') ? 'marker'
      : !isQuickTemplate(link.template) ? 'http' : '',
  };
}
