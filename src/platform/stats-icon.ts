import { LOCAL_SITE, siteKey } from '@/services/stats-sites';
import { IS_FIREFOX } from './browser-target';

export const STATS_ICONS_KEY = 'stats_site_icons';
export const MAX_STATS_ICONS = 200;
const MAX_ICON_LENGTH = 48_000;
export type StatsIconCache = Array<{ site: string; icon: string }>;

export function isEmbeddedStatsIcon(icon?: string): icon is string {
  return !!icon && icon.length <= MAX_ICON_LENGTH
    && /^data:image\/(?:png|gif|webp|jpeg|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,]/i.test(icon);
}

export async function rememberStatsIcon(site: string, icon: string): Promise<void> {
  if (site === LOCAL_SITE || site.length > 253 || !isEmbeddedStatsIcon(icon)) return;
  const stored = await chrome.storage.local.get(STATS_ICONS_KEY);
  const cache: StatsIconCache = stored[STATS_ICONS_KEY] ?? [];
  // Rewriting the whole list on every tab switch is wasteful: a known icon only
  // moves to the end when it is close to being dropped.
  const index = cache.findIndex(entry => entry.site === site);
  if (index >= 0 && cache[index].icon === icon && index >= cache.length - MAX_STATS_ICONS / 2) return;
  const next = [...cache.filter(entry => entry.site !== site), { site, icon }].slice(-MAX_STATS_ICONS);
  await chrome.storage.local.set({ [STATS_ICONS_KEY]: next });
}

export interface StatsSiteTab {
  url?: string;
  title?: string;
  favicon?: string;
}

export function statsIconUrl(site: string, tabs: StatsSiteTab[], firefox = IS_FIREFOX, cache: StatsIconCache = []): string | undefined {
  if (site === LOCAL_SITE) return undefined;
  if (firefox) {
    // URL-only icons may have been evicted from Firefox's cache. Embedded
    // images can be displayed without contacting the original host.
    return cache.find(entry => entry.site === site && isEmbeddedStatsIcon(entry.icon))?.icon
      ?? tabs.find(tab => siteKey(tab.url) === site && isEmbeddedStatsIcon(tab.favicon))?.favicon;
  }
  const pageUrl = tabs.find(tab => siteKey(tab.url) === site)?.url ?? `https://${site}/`;
  const favicon = new URL(chrome.runtime.getURL('_favicon/'));
  favicon.searchParams.set('pageUrl', pageUrl);
  favicon.searchParams.set('size', '32');
  return favicon.href;
}
