import type { SupportedLanguage } from '@/i18n';
import { normalizeForSearch } from '@/utils/search-text';
import { httpAddress } from './query';

export interface QuickLink {
  id: string;
  name: string;
  keyword: string;
  template: string;
  enabled: boolean;
}

export const defaultQuickLinks = (language: SupportedLanguage = 'en'): QuickLink[] => [
  { id: 'youtube', name: 'YouTube', keyword: 'yt', template: 'https://www.youtube.com/results?search_query={query}', enabled: true },
  { id: 'wikipedia', name: 'Wikipedia', keyword: 'wiki', template: `https://${language.slice(0, 2)}.wikipedia.org/w/index.php?search={query}`, enabled: true },
  { id: 'github', name: 'GitHub', keyword: 'gh', template: 'https://github.com/search?q={query}', enabled: true },
  { id: 'maps', name: 'Google Maps', keyword: 'maps', template: 'https://maps.google.com/maps?q={query}', enabled: true },
  { id: 'translate', name: 'Google Translate', keyword: 'translate', template: 'https://translate.google.com/?text={query}', enabled: true },
];

export const isQuickKeyword = (value: string) => /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,39}$/u.test(value);

export function isQuickTemplate(template: string): boolean {
  const marker = '{query}';
  const authority = /^https?:\/\/[^/?#]*/i.exec(template)?.[0];
  return Boolean(authority && !authority.includes(marker) && template.includes(marker)
    && !/[{}]/.test(template.split(marker).join('')) && httpAddress(template.split(marker).join('bluetab')));
}

export function quickLinkAddress(link: QuickLink, query: string): string | undefined {
  if (!link.enabled || !isQuickTemplate(link.template)) return;
  if (!query) return new URL(link.template).origin;
  // Replace lone surrogates before encoding an input truncated by the view.
  const encoded = new URLSearchParams({ query }).toString().slice(6).replace(/\+/g, '%20');
  return httpAddress(link.template.split('{query}').join(encoded));
}

export function splitQuickLinkQuery(text: string) {
  const match = /^(\S+)(?:\s+([\s\S]+))?$/.exec(text.trim());
  return { keyword: normalizeForSearch(match?.[1] ?? ''), query: match?.[2] ?? '' };
}
