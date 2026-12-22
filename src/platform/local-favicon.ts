import { IS_FIREFOX } from './browser-target';
import { siteFaviconUrl } from './extension-platform';

export function localFaviconUrl(url?: string, favicon?: string) {
  if (favicon && /^data:image\/(?:png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,/i.test(favicon)) return favicon;
  if (!IS_FIREFOX && url && /^https?:/i.test(url)) return siteFaviconUrl(url, 16);
}
