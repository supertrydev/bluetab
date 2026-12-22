import type { BrainDumpEntry } from '@/types/adhd';
import { splitBrainDumpText } from '@/utils/brain-dump-text';
import { normalizeUrl } from '@/utils/normalize';

export function normalizeBrainDumpLink(url: string | undefined | null): string | null {
  if (!url || !/^https?:\/\//i.test(url)) return null;

  return normalizeUrl(url.split('#', 1)[0]);
}

export function hasMatchingBrainDumpSite(
  currentUrl: string,
  entries: BrainDumpEntry[],
): boolean {
  return getBrainDumpSiteMatch(currentUrl, entries).count > 0;
}

/** Longest preview sent to the page; the bubble clamps it further with CSS. */
export const BRAIN_DUMP_PREVIEW_MAX_CHARS = 280;

/** Most thoughts sent to the page at once. */
export const BRAIN_DUMP_PAGE_NOTES = 5;

export interface BrainDumpPageNote {
  entryId: string;
  /** Whitespace-collapsed and capped. */
  text: string;
  /** Unknown for a thought in the middle of a note. */
  time?: number;
}

export interface BrainDumpSiteMatch {
  /** Thoughts about the page; several can share one note. */
  count: number;
  /** Newest first. */
  notes: BrainDumpPageNote[];
  entryId?: string;
}

export function getBrainDumpSiteMatch(
  currentUrl: string,
  entries: BrainDumpEntry[],
): BrainDumpSiteMatch {
  const matches = relatedEntries(entries, currentUrl);
  const notes = matches.flatMap(({ id, text, createdAt, updatedAt }) => splitBrainDumpText(text ?? '').map((part, index, parts) => ({
    entryId: id,
    text: preview(part),
    time: index === parts.length - 1 ? updatedAt ?? createdAt : index === 0 ? createdAt : undefined,
  })).reverse());
  return { count: notes.length, notes: notes.slice(0, BRAIN_DUMP_PAGE_NOTES), entryId: matches[0]?.id };
}

function preview(note: string): string {
  const text = note.replace(/\s+/g, ' ').trim();
  return text.length > BRAIN_DUMP_PREVIEW_MAX_CHARS
    ? `${text.slice(0, BRAIN_DUMP_PREVIEW_MAX_CHARS - 1).trimEnd()}…`
    : text;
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
