import type { BrainDumpEntry } from '@/types/adhd';
import { normalizeUrl } from '@/utils/normalize';

export function normalizeBrainDumpLink(url: string | undefined | null): string | null {
  if (!url || !/^https?:\/\//i.test(url)) return null;

  try {
    return normalizeUrl(url);
  } catch {
    return null;
  }
}

export function hasMatchingBrainDumpSite(
  currentUrl: string,
  entries: BrainDumpEntry[],
): boolean {
  return getBrainDumpSiteMatch(currentUrl, entries).count > 0;
}

/** Longest preview sent to the page; the bubble clamps it further with CSS. */
export const BRAIN_DUMP_PREVIEW_MAX_CHARS = 280;

export interface BrainDumpSiteMatch {
  count: number;
  /** Text of the most recent matching entry, whitespace-collapsed and capped. */
  preview: string;
  entryId?: string;
}

export function getBrainDumpSiteMatch(
  currentUrl: string,
  entries: BrainDumpEntry[],
): BrainDumpSiteMatch {
  const matches = relatedEntries(entries, currentUrl);
  if (matches.length === 0) return { count: 0, preview: '' };

  const newest = matches[0];
  const text = (newest.text ?? '').replace(/\s+/g, ' ').trim();
  const preview = text.length > BRAIN_DUMP_PREVIEW_MAX_CHARS
    ? `${text.slice(0, BRAIN_DUMP_PREVIEW_MAX_CHARS - 1).trimEnd()}…`
    : text;

  return { count: matches.length, preview, entryId: newest.id };
}

function relatedEntries(entries: BrainDumpEntry[], currentUrl: string): BrainDumpEntry[] {
  const currentLink = normalizeBrainDumpLink(currentUrl);
  if (!currentLink) return [];
  return entries
    .filter((entry) => normalizeBrainDumpLink(entry.tabContext?.url) === currentLink)
    .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt));
}

export function orderBrainDumpEntries(entries: BrainDumpEntry[], currentUrl: string) {
  const related = relatedEntries(entries, currentUrl);
  const relatedIds = new Set(related.map((entry) => entry.id));
  const others = entries.filter((entry) => !relatedIds.has(entry.id)).sort((a, b) => b.createdAt - a.createdAt);
  return { notes: [...related, ...others], relatedIds };
}
