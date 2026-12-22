import { normalizeForSearch } from '@/utils/search-text';
import type { SearchKind } from './protocol';

export const FILTERS = {
  tabs: ['open'],
  saved: ['saved'],
  groups: ['group'],
  projects: ['project'],
  notes: ['note'],
  archive: ['archive', 'archivedTab'],
  commands: ['command'],
  bookmarks: ['bookmark'],
  history: ['history'],
} as const satisfies Record<string, readonly SearchKind[]>;

export type Filter = keyof typeof FILTERS;

export function isFilter(value: unknown): value is Filter {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FILTERS, value);
}

export function parseQuickQuery(value: string, filter?: Filter) {
  const text = value.trim();
  if (!filter && text.startsWith('/')) return { mode: 'filters', text: normalizeForSearch(text.slice(1)) } as const;
  if (!filter && /^\+(?:\s|$)/.test(text)) return { mode: 'note', text: text.slice(1).trim() } as const;
  return { mode: 'search', text } as const;
}

export function httpAddress(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && url.hostname && !url.username && !url.password) return url.href;
  } catch {
    // Invalid address.
  }
}

export function typedAddress(value: string): string | undefined {
  if (/\s/.test(value)) return;
  if (/^https?:\/\//i.test(value)) return httpAddress(value);
  if (/^(?:localhost|[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[\p{L}]{2,}|(?:\d{1,3}\.){3}\d{1,3})(?=[:/?#]|$)/iu.test(value)) {
    return httpAddress('https://' + value);
  }
}
