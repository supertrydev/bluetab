import { LOCAL_SITE, siteKey } from '@/services/stats-sites';
import { IS_FIREFOX } from './browser-target';

export interface StatsSiteTab {
  url?: string;
  title?: string;
  favicon?: string;
}

export function statsIconUrl(site: string, tabs: StatsSiteTab[], firefox = IS_FIREFOX): string | undefined {
  if (site === LOCAL_SITE) return undefined;
  if (firefox) {
    // URL-only icons may have been evicted from Firefox's cache. Embedded
    // images can be displayed without contacting the original host.
    return tabs.find(tab => siteKey(tab.url) === site
      && /^data:image\/(?:png|gif|webp|jpeg|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,]/i.test(tab.favicon ?? ''))?.favicon;
  }
  const pageUrl = tabs.find(tab => siteKey(tab.url) === site)?.url ?? `https://${site}/`;
  const favicon = new URL(chrome.runtime.getURL('_favicon/'));
  favicon.searchParams.set('pageUrl', pageUrl);
  favicon.searchParams.set('size', '32');
  return favicon.href;
}
