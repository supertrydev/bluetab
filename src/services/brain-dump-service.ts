import { findSearchMatch, normalizeForSearch } from '@/utils/search-text';
/**
 * @module services/brain-dump-service
 *
 * WHY:  Phase 9 ADHD-21..23 ship a zero-friction thought capture Inbox.
 *       Users press a shortcut, type a thought, hit Enter — the entry lands
 *       here. The service enforces the "text is the only required field"
 *       contract, preserves existing notes, stores the last attach/detach
 *       choice, and owns the Brain Dump feature gate.
 *
 * WHAT: Static BrainDumpService class with:
 *       - add({ text, tabContext? }) — trims, rejects empty/whitespace
 *         text, persists the capture, and returns the full new array
 *       - list() — returns the stored entries or []
 *       - delete(id) — filters, persists, returns the new array
 *       - getPrefs() — returns { enabled: true, tabContextDefault: true } when unset
 *       - setPrefs(partial) — merges and persists feature preferences
 *       - isEnabled() — returns the feature gate; default true
 *
 * HOW:  - Reads/writes chrome.storage.local via the existing Storage wrapper.
 *       - Serializes Inbox writes across the extension's worker and pages.
 *       - id generated via crypto.randomUUID() when available; falls back
 *         to Date.now() + Math.random() in contexts where randomUUID is
 *         missing (older service-worker runtimes, some jsdom shims).
 *
 * NOT:  Does not dispatch the shortcut or inject the content-script modal
 *         — the service worker does that (service-worker.ts handles
 *         chrome.commands.onCommand('brain-dump') and the
 *         chrome.scripting.executeScript injection).
 *       Does not validate with Zod — the shape is narrow and the TS
 *         contract covers the wire protocol.
 *       Does not sync Brain Dump preferences — destination overrides and
 *         integration choices stay device-local. Inbox entries sync through
 *         the encrypted normal sync pipeline when sync is enabled.
 */

import { withInboxWriteLock } from '@/utils/brain-dump-lock';
import { Storage } from '@/utils/storage';
import {
  BRAIN_DUMP_INBOX_KEY,
  BRAIN_DUMP_PREFS_KEY,
  type BrainDumpEntry,
  type BrainDumpPrefs,
} from '@/types/adhd';
import { getValidToken } from './integration-token-storage';
import { trackUpdateWork } from '@/utils/update-work';
import { getBrainDumpDestination, routeBrainDumpIfConfigured } from './integration-service';
import { executeProviderRequest } from './integrations/cloud-operation-client';
import { ReminderService } from './reminder-service';
import type { Reminder } from '@/types/productivity';
import type { TabGroup } from '@/types/models';
import { getReminderPresetTime, isFutureReminderTime, isReminderPreset, type NoteReminderTiming } from '@/utils/reminder-presets';

const LOG_PREFIX = '[BlueTab][BrainDumpService]';

const DEFAULT_PREFS: BrainDumpPrefs = {
  enabled: true,
  tabContextDefault: true,
  linkedPageIndicatorEnabled: true,
};

/**
 * Separator inserted between the existing text and the newly-captured
 * text when two captures on the same tabContext.url are merged. Picked
 * to read cleanly in the inline edit textarea: blank line, visual
 * divider, blank line. Exported for test assertions.
 */
export const BRAIN_DUMP_MERGE_SEPARATOR = '\n\n---\n\n';

function generateId(): string {
  const cryptoRef = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoRef?.randomUUID) return cryptoRef.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface AddBrainDumpInput {
  text: string;
  tabContext?: BrainDumpEntry['tabContext'];
  skipConfiguredRouting?: boolean;
}

export class InvalidNoteReminderTime extends Error {}

/**
 * The Settings "auto-route to Notion" toggle covers every capture, including
 * ones saved to "Bluetab inbox" (destination null) or to another integration.
 * Only an explicit Notion destination skips it so the entry is not written twice.
 */
export function skipsConfiguredRouting(
  destination: { integrationId?: string } | null | undefined,
): boolean {
  return destination?.integrationId === 'notion';
}

export interface BrainDumpSearchResult {
  id: string;
  snippet: string;
  createdAt: number;
  updatedAt?: number;
  tabTitle?: string;
  tabUrl?: string;
  fullText?: string;
}

export interface BrainDumpSearchResponse {
  results: BrainDumpSearchResult[];
  totalCount: number;
}

function normalizeSearchText(value: string): string {
  return normalizeForSearch(value)
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildSearchTokens(value: string): string[] {
  return normalizeSearchText(value)
    .split(' ')
    .map((token) => token.trim())
    .filter((token) => token.length >= 2);
}

function sharesTokenStem(left: string, right: string): boolean {
  let sharedPrefixLength = 0;
  const max = Math.min(left.length, right.length);
  while (sharedPrefixLength < max && left[sharedPrefixLength] === right[sharedPrefixLength]) {
    sharedPrefixLength += 1;
  }

  if (sharedPrefixLength >= 4) {
    return true;
  }

  return sharedPrefixLength >= 3 && Math.min(left.length, right.length) >= 5;
}

function matchesSearchQuery(entry: BrainDumpEntry, query: string): boolean {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return true;

  const haystack = [
    entry.text,
    entry.tabContext?.title ?? '',
    entry.tabContext?.url ?? '',
  ].join(' ');
  const normalizedHaystack = normalizeSearchText(haystack);
  if (normalizedHaystack.includes(normalizedQuery)) {
    return true;
  }

  const queryTokens = buildSearchTokens(query);
  if (queryTokens.length === 0) {
    return true;
  }

  const haystackTokens = buildSearchTokens(haystack);
  return queryTokens.some((queryToken) =>
    haystackTokens.some((haystackToken) =>
      (queryToken.length >= 3 && haystackToken.includes(queryToken))
      || sharesTokenStem(queryToken, haystackToken),
    ),
  );
}

function buildSnippet(text: string, query: string, maxLength: number = 180): string {
  if (!text) return '';
  if (!query.trim()) {
    return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}...`;
  }

  const match = findSearchMatch(text, query);
  if (!match) {
    return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}...`;
  }

  const start = Math.max(0, match.start - Math.floor((maxLength - (match.end - match.start)) / 2));
  const end = Math.min(text.length, start + maxLength);
  const raw = text.slice(start, end);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < text.length ? '...' : '';
  return `${prefix}${raw}${suffix}`;
}

export class BrainDumpService {
  /**
   * Append a new entry to the Inbox. Throws if `text` is empty or
   * whitespace-only — the thought text is the one required field
   * (ADHD-21). Returns the full new array so callers can render the
   * update without a round-trip read.
   *
   * Post-ship iteration round 2 — dedup-on-capture: when the new input has
   * a tabContext.url AND an existing entry in the Inbox already has the
   * same URL, the two are MERGED instead of a new row being added. The
   * merge rules are:
   *   - text: existing + BRAIN_DUMP_MERGE_SEPARATOR + new (append, not
   *     replace — the user is adding context on the same page, not
   *     overwriting the original thought)
   *   - createdAt: keep earliest (the existing entry's)
   *   - updatedAt: stamp to Date.now()
   *   - tabContext: keep existing (already-captured title/favicon tends
   *     to be better than re-captures, where favicon may be missing)
   * Linkless captures (no tabContext.url) never dedupe — two linkless
   * thoughts are assumed to be distinct. This is the Inbox-hygiene
   * version of "if you paste the same link twice, you probably meant to
   * add a second thought to the first capture, not double-up."
   */
  static async add(input: AddBrainDumpInput): Promise<BrainDumpEntry[]> {
    return (await this.capture(input)).entries;
  }

  static async capture(input: AddBrainDumpInput, timing?: NoteReminderTiming): Promise<{
    entries: BrainDumpEntry[];
    reminderMissing: boolean;
  }> {
    const trimmed = input.text.trim();
    if (trimmed.length === 0) {
      throw new Error('Brain Dump entry requires thought text.');
    }

    const { entries, reminderMissing } = await withInboxWriteLock(async () => {
      const selection = timing && typeof timing === 'object' ? timing : undefined;
      const preset = selection && 'preset' in selection && isReminderPreset(selection.preset) ? selection.preset : undefined;
      const fireAt = preset ? getReminderPresetTime(preset) : selection && 'fireAt' in selection ? selection.fireAt : NaN;
      if (timing && !isFutureReminderTime(fireAt)) throw new InvalidNoteReminderTime();

      const current = await BrainDumpService.list({ throwOnError: true });
      const newUrl = input.tabContext?.url;
      const existingIdx = newUrl ? current.findIndex((entry) => entry.tabContext?.url === newUrl) : -1;
      const existing = current[existingIdx];
      const entry: BrainDumpEntry = existing
        ? { ...existing, text: `${existing.text}${BRAIN_DUMP_MERGE_SEPARATOR}${trimmed}`, updatedAt: Date.now() }
        : { id: generateId(), text: trimmed, createdAt: Date.now(), ...(input.tabContext ? { tabContext: input.tabContext } : {}) };

      // Callers use the last entry for both new and merged captures.
      const updated = [...current];
      if (existing) updated.splice(existingIdx, 1);
      updated.push(entry);
      await Storage.set(BRAIN_DUMP_INBOX_KEY, updated);
      let reminderMissing = false;
      if (timing) {
        try {
          await ReminderService.createForNote(entry.id, trimmed, fireAt);
        } catch {
          reminderMissing = true;
        }
        if (preset && !reminderMissing) {
          await BrainDumpService.setPrefs({ reminderPreset: preset }).catch(() => {});
        }
      }
      return { entries: updated, reminderMissing };
    });
    console.log(`${LOG_PREFIX} captured entry (${entries.length})`);

    // Best-effort Notion auto-route. Off by default; only fires when the
    // user enabled the Settings checkbox + picked a destination. Errors
    // are swallowed so a Notion outage never blocks the local capture.
    if (!input.skipConfiguredRouting) {
      void trackUpdateWork(async () => {
        try {
          await routeBrainDumpIfConfigured(entries[entries.length - 1]);
        } catch {
          /* fire-and-forget */
        }
      });
    }

    return { entries, reminderMissing };
  }

  static async setNoteReminder(
    id: string, fireAt: number, recurring?: Reminder['recurring'], pageTarget?: Pick<TabGroup, 'id' | 'name'>,
  ): Promise<void> {
    await withInboxWriteLock(async () => {
      const entry = await this.getEntry(id);
      if (!entry) throw new Error('Brain Dump entry no longer exists.');
      if (pageTarget && entry.tabContext?.url) {
        await ReminderService.create({
          targetType: 'group',
          targetId: pageTarget.id,
          targetName: pageTarget.name,
          targetUrls: [entry.tabContext.url],
          noteId: id,
          fireAt,
          recurring,
        });
      } else {
        await ReminderService.createForNote(id, entry.text, fireAt, recurring);
      }
    });
  }

  /** Read the Inbox. Returns [] when storage is unset. */
  static async list(options?: { throwOnError: boolean }): Promise<BrainDumpEntry[]> {
    const stored = await Storage.get<BrainDumpEntry[]>(BRAIN_DUMP_INBOX_KEY, options);
    return stored ?? [];
  }

  /**
   * Search the Inbox by text, captured tab title, or captured tab URL.
   * Empty query returns newest entries first so callers can browse the inbox.
   */
  static async search(
    query: string,
    limit?: number,
    options: { includeFullText?: boolean } = {},
  ): Promise<BrainDumpSearchResponse> {
    const entries = await BrainDumpService.list();
    const browseAll = normalizeSearchText(query).length === 0;
    const normalizedLimit = Math.max(1, Math.min(limit ?? (browseAll ? 20 : 5), 20));

    const filtered = entries.filter((entry) => matchesSearchQuery(entry, query));
    const sorted = filtered
      .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt));
    const page = sorted.slice(0, normalizedLimit);

    return {
      totalCount: filtered.length,
      results: page.map((entry) => ({
        id: entry.id,
        snippet: buildSnippet(entry.text, query),
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
        tabTitle: entry.tabContext?.title,
        tabUrl: entry.tabContext?.url,
        ...(options.includeFullText ? { fullText: entry.text } : {}),
      })),
    };
  }

  /** Fetch a single Inbox entry by id for full-content reads. */
  static async getEntry(id: string): Promise<BrainDumpEntry | null> {
    const entries = await BrainDumpService.list();
    return entries.find((entry) => entry.id === id) ?? null;
  }

  /** Remove an entry by id. Returns the full new array. */
  static async delete(id: string): Promise<BrainDumpEntry[]> {
    return this.deleteMany([id]);
  }

  /** Remove several entries in one write. Returns the full new array. */
  static async deleteMany(ids: readonly string[]): Promise<BrainDumpEntry[]> {
    const { deleted, next } = await withInboxWriteLock(async () => {
      const current = await BrainDumpService.list({ throwOnError: true });
      const deleted = current.filter((e) => ids.includes(e.id));
      const next = current.filter((e) => !ids.includes(e.id));
      await Storage.set(BRAIN_DUMP_INBOX_KEY, next);
      for (const id of ids) await ReminderService.deletePendingForNote(id);
      return { deleted, next };
    });

    // Also delete from Notion if brain dump destination is configured. One at a
    // time: Notion limits how many requests it accepts per second.
    void trackUpdateWork(async () => {
      for (const entry of deleted) await BrainDumpService.deleteFromNotion(entry);
    });

    return next;
  }

  /**
   * Update an existing entry's text in place. Used by the Dump panel's
   * inline click-to-edit affordance. Preserves `createdAt` (ordering stays
   * stable) and stamps `updatedAt` so the UI can surface "edited" state
   * later if needed. Rejects empty / whitespace-only text the same way
   * `add` does — the text field is still the one required field.
   * Returns the full new array; no-op write if the id is not found (the
   * entry may have been deleted in another surface between load and save).
   */
  static async updateEntry(
    id: string,
    patch: { text: string },
  ): Promise<BrainDumpEntry[]> {
    const trimmed = patch.text.trim();
    if (trimmed.length === 0) {
      throw new Error('Brain Dump entry requires thought text.');
    }

    return withInboxWriteLock(async () => {
      const current = await BrainDumpService.list();
      let changed = false;
      const next = current.map((e) => {
        if (e.id !== id) return e;
        changed = true;
        return { ...e, text: trimmed, updatedAt: Date.now() };
      });
      if (!changed) return current;
      await Storage.set(BRAIN_DUMP_INBOX_KEY, next);
      return next;
    });
  }

  /**
   * Read the capture-modal preferences. Falls back to
   * `{ enabled: true, tabContextDefault: true }` on first use. Brain Dump
   * is now a first-class, default-on feature; the tab-context default
   * remains attached on first use (ADHD-22).
   */
  static async getPrefs(): Promise<BrainDumpPrefs> {
    const stored = await Storage.get<BrainDumpPrefs>(BRAIN_DUMP_PREFS_KEY);
    if (!stored) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...stored };
  }

  static async isEnabled(): Promise<boolean> {
    const prefs = await BrainDumpService.getPrefs();
    return prefs.enabled !== false;
  }

  /**
   * Persist Brain Dump preferences. Merges with the current stored value
   * so single-field callers do not accidentally drop destinationOverride
   * or the default-on feature gate.
   */
  static async setPrefs(prefs: Partial<BrainDumpPrefs>): Promise<void> {
    await Storage.withKeyLock(BRAIN_DUMP_PREFS_KEY, async () => {
      const current = await BrainDumpService.getPrefs();
      await Storage.set(BRAIN_DUMP_PREFS_KEY, { ...current, ...prefs });
    });
  }

  static subscribePrefs(listener: (prefs: BrainDumpPrefs) => void): () => void {
    const handleChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (area !== 'local') return;
      const change = changes[BRAIN_DUMP_PREFS_KEY];
      if (!change) return;
      listener({ ...DEFAULT_PREFS, ...(change.newValue as Partial<BrainDumpPrefs> | undefined) });
    };

    chrome.storage.onChanged.addListener(handleChange);
    return () => chrome.storage.onChanged.removeListener(handleChange);
  }

  /** Delete brain dump entry from Notion database if destination is configured */
  static async deleteFromNotion(entry: BrainDumpEntry): Promise<void> {
    try {
      const dest = await getBrainDumpDestination();
      if (!dest) return;

      const accessToken = await getValidToken('notion', dest.accountId);

      // Find the Notion page by title (first 100 chars of text)
      const title = entry.text.slice(0, 100);
      const query = {
        filter: {
          property: 'Name',
          title: { equals: title },
        },
        page_size: 10,
      };

      const response = await executeProviderRequest(
        accessToken,
        'notion.database.query',
        { databaseId: dest.databaseId, body: query },
        () => fetch(`https://api.notion.com/v1/databases/${dest.databaseId}/query`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'Notion-Version': '2022-06-28',
          },
          body: JSON.stringify(query),
        }),
      );

      if (!response.ok) return;

      const data = await response.json();
      const pages = data.results || [];

      // Archive matching pages
      for (const page of pages) {
        if (page.id) {
          await executeProviderRequest(
            accessToken,
            'notion.page.update',
            { pageId: page.id, body: { archived: true } },
            () => fetch(`https://api.notion.com/v1/pages/${page.id}`, {
              method: 'PATCH',
              headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
                'Notion-Version': '2022-06-28',
              },
              body: JSON.stringify({ archived: true }),
            }),
          );
        }
      }

      console.log(`[BlueTab][BrainDump] Deleted from Notion: ${title}`);
    } catch (err) {
      console.warn('[BlueTab][BrainDump] Notion delete did not complete:', err);
    }
  }
}
