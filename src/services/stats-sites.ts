export const LOCAL_SITE = ':local';

const PUBLIC_SUFFIXES = new Set([
  'ac.uk', 'co.uk', 'gov.uk', 'org.uk', 'com.tr', 'net.tr', 'org.tr', 'com.br', 'net.br', 'org.br',
  'co.id', 'web.id', 'or.id', 'co.jp', 'co.nz', 'com.au', 'net.au', 'org.au', 'com.mx', 'co.in',
  'co.za', 'com.ar', 'com.co', 'com.sg', 'com.tw', 'com.hk', 'com.my', 'com.cn',
]);

const PRODUCTS = [
  ['X', 'x.com', 't.co', 'twitter.com'],
  ['YouTube', 'youtube.com', 'youtu.be'],
  ['Google Docs', 'docs.google.com'],
  ['Google Sheets', 'sheets.google.com'],
  ['Google Slides', 'slides.google.com'],
  ['Google Drive', 'drive.google.com'],
  ['Gmail', 'mail.google.com'],
  ['Google Meet', 'meet.google.com'],
  ['Google Calendar', 'calendar.google.com'],
  ['Google Maps', 'maps.google.com'],
  ['WhatsApp', 'web.whatsapp.com'],
  ['ChatGPT', 'chatgpt.com', 'chat.openai.com'],
  ['Claude', 'claude.ai'],
  ['Gemini', 'gemini.google.com'],
];
const productKeys = new Map(PRODUCTS.flatMap(([, key, ...aliases]) =>
  [key, ...aliases].map(alias => [alias, key] as const)));
const productNames = new Map(PRODUCTS.map(([name, key]) => [key, name]));

function domainParts(host: string): string[] {
  const labels = host.split('.');
  const suffix = labels.slice(-2).join('.');
  return labels.slice(suffix === 'github.io' || PUBLIC_SUFFIXES.has(suffix) ? -3 : -2);
}

export function siteKey(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const page = new URL(url);
    if (page.protocol === 'file:') return LOCAL_SITE;
    if (page.protocol !== 'https:' && page.protocol !== 'http:') return undefined;
    const host = page.hostname.replace(/\.$/, '').replace(/^(?:(?:www|m|mobile|amp)\.)+/, '');
    if (host === 'localhost' || host.endsWith('.localhost') || host.startsWith('[')
      || /^\d+(?:\.\d+){3}$/.test(host)) return LOCAL_SITE;
    const domain = domainParts(host).join('.');
    return productKeys.get(host) ?? productKeys.get(domain) ?? (domain || undefined);
  } catch {
    return undefined;
  }
}

export function siteName(key: string, title?: string): string {
  const brand = productNames.get(key);
  if (brand) return brand;
  const label = domainParts(key)[0];
  const exact = title?.split(/\s+(?:\||-|—|–|•|·|::)\s+/)
    .map(part => part.trim()).find(part => part.toLowerCase() === label);
  return exact || label.charAt(0).toUpperCase() + label.slice(1);
}

export function siteNameFromTabs(site: string, tabs: ReadonlyArray<{ url?: string; title?: string }>): string {
  const fallback = siteName(site);
  for (const tab of tabs) {
    if (tab.title && siteKey(tab.url) === site) {
      const spelling = siteName(site, tab.title);
      if (spelling !== fallback) return spelling;
    }
  }
  return fallback;
}
