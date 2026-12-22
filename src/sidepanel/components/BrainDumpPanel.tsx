import { StatsService } from '@/services/stats-service';
import { matchesSearch, normalizeForSearch } from '@/utils/search-text';
/**
 * @module sidepanel/components/BrainDumpPanel
 *
 * WHY:  Phase 9 ADHD-23 — users need to see every thought they captured
 *       via the Brain Dump shortcut and triage each one: edit it, convert
 *       it into a saved group, set a reminder for it, or delete it. The
 *       Dump tab is the one surface that exposes the Inbox; without it,
 *       captures vanish into storage with no recall path.
 *
 * WHAT: Sidepanel tab content component. Renders:
 *       - Search input to filter entries by substring match
 *       - "Add thought" button that opens an inline dialog (same capture
 *         UX as the content-script modal, but local to the sidepanel —
 *         users already in the sidepanel do not need to leave it)
 *       - Empty state when the Inbox has zero entries (or no matches when
 *         a search query is active)
 *       - Feature-disabled state when Brain Dump is off
 *         (links into Settings). In practice, sidepanel/main.tsx already
 *         hides the Dump tab when the feature is off — this branch is
 *         defensive in case the panel is mounted from another surface.
 *       - A paginated list of BrainDumpEntry rows with per-entry
 *         3-dot menu actions and inline click-to-edit
 *       - ReminderQuickPicker mount for the convert-to-reminder flow
 *         (the dialog opens with a stub TabGroup built from the entry;
 *         linkless entries create notification-only reminders)
 *
 * HOW:  - Loads entries via BrainDumpService.list() on mount
 *       - Subscribes to chrome.storage.local.onChanged on the Inbox key
 *         so entries added via the content-script modal show up without
 *         a sidepanel reload
 *       - Subscribes to ADHDService changes so the feature-disabled
 *         state stays in sync when the user flips a toggle in settings
 *       - Convert-to-group maps: group name = tabContext.title (fallback
 *         URL hostname, final fallback "Saved from dump"); group note =
 *         thought text; group.tabs = [single tab built from tabContext].
 *         This replaces the earlier "name = first line of text" mapping
 *         which was wrong — the URL/title is the handle users will search
 *         by; the thought is the note attached to it.
 *       - Convert-to-reminder uses the capture URL for linked notes and
 *         points the notification back to Brain Dump for linkless notes.
 *       - Delete calls BrainDumpService.delete; the storage-change
 *         listener refreshes the list.
 *
 * NOT:  - Does not mount NewGroupModal — that modal is for grouping
 *         already-open Chrome tabs; convert-to-group here saves a
 *         Bluetab TabGroup directly.
 *       - Does not register the `brain-dump:restricted-toast` message
 *         listener here — that lives in sidepanel/main.tsx so it fires
 *         regardless of which tab is active.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Calendar, Check, Clock, Copy, FolderPlus, Plus, Search, Settings as SettingsIcon, SquareMousePointer, StickyNote, Trash2 } from 'lucide-react';
import { ConfirmModal } from '@/components/ConfirmModal';
import { formatDate } from '@/i18n/format';
import { toast } from '@/components/Toast';
import type { Reminder } from '@/types/productivity';
import { ReminderService } from '@/services/reminder-service';
import { DEFAULT_REMINDER_PRESET, REMINDER_PRESETS, isFutureReminderTime, isReminderPreset, type NoteReminderTiming, type ReminderPreset } from '@/utils/reminder-presets';
import { toLocalDateTimeInputValue } from '@/utils/local-date';
import { BrainDumpService, InvalidNoteReminderTime } from '@/services/brain-dump-service';
import { orderBrainDumpEntries } from '@/services/brain-dump-site-match';
import type { BrainDumpFocusRequest } from '@/services/brain-dump-focus';
import { useBrainDumpPageUrl } from '../hooks/useBrainDumpPageUrl';
import { Storage } from '@/utils/storage';
import {
  BRAIN_DUMP_INBOX_KEY,
  BRAIN_DUMP_PREFS_KEY,
  type BrainDumpEntry as BrainDumpEntryType,
} from '@/types/adhd';
import type { TabGroup, TabItem } from '@/types/models';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ReminderQuickPicker } from '@/options/components/ReminderQuickPicker';
import { BrainDumpEntry } from './BrainDumpEntry';
import { SearchBar } from './SearchBar';
import { cn } from '@/lib/utils';
// Plan 14-07 — Brain Dump destination picker (INTEG-11). Default destination
// is "Bluetab inbox" — no implicit auto-routing. Selecting a connected
// integration routes the saved entry to that integration via dispatchVerb.
import {
  dispatchVerb,
  getBrainDumpDestinations,
  routeBrainDumpToNotionDestination,
  type BrainDumpDestinationOption,
} from '@/services/integration-service';
import {
  getIntegrationUnavailableMessage,
  INTEGRATION_REGISTRY_MAP,
} from '@/services/integrations/registry';
import type { IntegrationId } from '@/services/integrations/registry';
import { useTranslation } from 'react-i18next';

const BLUETAB_INBOX_DEST = 'bluetab-inbox';
const NOTES_PER_PAGE = 50;

interface DestinationOverride {
  integrationId: string;
  accountId: string;
  target?: string | null;
}

/**
 * Derive a group name from an entry with a URL. Order:
 *   1. captured tab title (when present and non-empty after trim)
 *   2. URL hostname
 *   3. fallback literal
 *
 * Exported for direct unit testing — avoids having to render the panel
 * and drive its async load just to verify mapping choices.
 */
export function deriveGroupNameFromEntry(entry: BrainDumpEntryType): string {
  const { tabContext } = entry;
  const title = tabContext?.title?.trim();
  if (title) return title.slice(0, 120);
  if (tabContext?.url) {
    try {
      return new URL(tabContext.url).hostname || 'Saved from dump';
    } catch {
      return 'Saved from dump';
    }
  }
  return 'Saved from dump';
}

/**
 * Pure builder for the Bluetab TabGroup produced by convert-to-group.
 *
 * The source entry MUST have a tabContext.url — linkless entries hide the
 * convert-to-group action in the UI, and this builder will throw if one
 * slips through. The resulting group carries:
 *   - name: tabContext.title | URL hostname | "Saved from dump"
 *   - tabs: single tab built from the captured url/title/favicon
 *   - notes: the dump text (phase-2 group-notes field)
 *
 * Exported for unit testing.
 */
export function buildGroupFromEntry(
  entry: BrainDumpEntryType,
  ids: { groupId: string; tabId: string } = {
    groupId: crypto.randomUUID(),
    tabId: crypto.randomUUID(),
  },
  now: number = Date.now(),
): TabGroup {
  if (!entry.tabContext?.url) {
    throw new Error('buildGroupFromEntry requires entry.tabContext.url');
  }
  const { tabContext } = entry;
  const tab: TabItem = {
    id: ids.tabId,
    url: tabContext.url,
    title: tabContext.title,
    favicon: tabContext.favicon,
    timestamp: entry.createdAt,
    groupId: ids.groupId,
  };
  return {
    id: ids.groupId,
    name: deriveGroupNameFromEntry(entry),
    tabs: [tab],
    notes: entry.text,
    created: now,
    modified: now,
  };
}

/** One group with a tab per linked note; the notes' texts become the group's note. */
export function buildGroupFromEntries(entries: BrainDumpEntryType[], name: string): TabGroup {
  const groupId = crypto.randomUUID();
  const groups = entries.map((entry) => buildGroupFromEntry(entry, { groupId, tabId: crypto.randomUUID() }));
  return {
    ...groups[0],
    name,
    tabs: groups.flatMap((group) => group.tabs),
    notes: entries.map((entry) => entry.text).join('\n\n'),
  };
}

/** Plain text of the notes, each followed by its link. */
export function notesAsText(entries: BrainDumpEntryType[]): string {
  return entries.map(({ text, tabContext }) => tabContext?.url ? `${text}\n${tabContext.url}` : text).join('\n\n');
}

/**
 * Case-insensitive filter across the text + tabContext fields of an entry.
 *
 * Post-ship iteration round 2: the filter used to match only `entry.text`,
 * which meant that users searching for a page they had captured (by title
 * or domain) got zero hits unless they had typed those tokens into the
 * thought itself. Extending the match to `tabContext.title` and
 * `tabContext.url` lines search behaviour up with what users expect from a
 * capture-Inbox search surface.
 *
 * Exported so the helper test file can exercise the match rules without
 * rendering the panel.
 */
export function entryMatchesQuery(
  entry: BrainDumpEntryType,
  query: string,
): boolean {
  const q = normalizeForSearch(query);
  if (!q) return true;
  if (matchesSearch(entry.text, q)) return true;
  const title = entry.tabContext?.title;
  if (title && matchesSearch(title, q)) return true;
  const url = entry.tabContext?.url;
  if (url && matchesSearch(url, q)) return true;
  return false;
}

function buildStubGroupFromEntry(entry: BrainDumpEntryType, fallbackName: string): TabGroup {
  const now = Date.now();
  const groupId = crypto.randomUUID();

  if (entry.tabContext) {
    const tab: TabItem = {
      id: crypto.randomUUID(),
      url: entry.tabContext.url,
      title: entry.tabContext.title,
      favicon: entry.tabContext.favicon,
      timestamp: entry.createdAt,
      groupId,
    };
    return {
      id: groupId,
      name: deriveGroupNameFromEntry(entry),
      tabs: [tab],
      created: entry.createdAt,
      modified: now,
    };
  }

  return {
    id: groupId,
    name: entry.text.split('\n')[0].slice(0, 60) || fallbackName,
    tabs: [],
    created: entry.createdAt,
    modified: now,
  };
}

function openSettingsToBrainDump(): void {
  chrome.tabs
    .create({ url: chrome.runtime.getURL('src/settings/index.html#brain-dump') })
    .catch((err) => console.debug('[BlueTab][BrainDumpPanel] open-settings error', err));
}

export function BrainDumpPanel({ embedded = false, focusRequest, onFocusHandled }: {
  embedded?: boolean;
  focusRequest?: BrainDumpFocusRequest;
  onFocusHandled?: (requestedAt: number) => void;
}) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<BrainDumpEntryType[]>([]);
  const [featureActive, setFeatureActive] = useState<boolean>(true);
  const [reminderTarget, setReminderTarget] = useState<{ group: TabGroup; noteId: string } | null>(null);
  const [pendingNoteIds, setPendingNoteIds] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addDraft, setAddDraft] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const addingRef = useRef(false);
  const [remindMe, setRemindMe] = useState(false);
  const [rememberedPreset, setRememberedPreset] = useState<ReminderPreset>(DEFAULT_REMINDER_PRESET);
  const [selectedPreset, setSelectedPreset] = useState<string>();
  const [reminderDate, setReminderDate] = useState('');
  const [reminderInvalid, setReminderInvalid] = useState(false);
  const reminderErrorId = useId();
  const reminderDateRef = useRef<HTMLInputElement>(null);
  const reminderPreset = selectedPreset ?? rememberedPreset;
  const addTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Calendar-specific: date/time and duration for calendar destinations.
  // Default start = tomorrow at the same hour (YYYY-MM-DDTHH:MM for datetime-local).
  function tomorrowSameTime(): string {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  const [calendarStart, setCalendarStart] = useState(tomorrowSameTime);
  const [calendarDuration, setCalendarDuration] = useState(30);

  // Plan 14-07 — Brain Dump destination picker (INTEG-11). Value is
  // 'bluetab-inbox' or a BrainDumpDestination.key (e.g. "github:acc:owner/repo").
  const [destinationKey, setDestinationKey] = useState<string>(BLUETAB_INBOX_DEST);
  const [destinations, setDestinations] = useState<BrainDumpDestinationOption[]>([]);
  const [unavailableDestinationMessage, setUnavailableDestinationMessage] = useState<string | null>(null);

  const isCalendarDest = destinationKey.startsWith('google-calendar:') || destinationKey.startsWith('outlook-calendar:');

  // Load destinations + saved destinationOverride preference.
  useEffect(() => {
    let cancelled = false;
    async function reload() {
      const [list, prefs] = await Promise.all([
        getBrainDumpDestinations(),
        Storage.get<{ destinationOverride?: DestinationOverride | null }>(BRAIN_DUMP_PREFS_KEY),
      ]);
      if (cancelled) return;
      setDestinations(list);
      const override = prefs?.destinationOverride;
      if (override) {
        const savedKey = override.target
          ? `${override.integrationId}:${override.accountId}:${override.target}`
          : `${override.integrationId}:${override.accountId}`;
        const unavailableMessage = getIntegrationUnavailableMessage(override.integrationId);
        if (unavailableMessage) {
          setDestinationKey(savedKey);
          setUnavailableDestinationMessage(unavailableMessage);
          return;
        }
        if (list.some((d) => d.key === savedKey)) {
          setDestinationKey(savedKey);
          setUnavailableDestinationMessage(null);
          return;
        }
      }
      setDestinationKey(BLUETAB_INBOX_DEST);
      setUnavailableDestinationMessage(null);
    }
    reload();

    const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes.integration_tokens || changes.integration_settings) {
        getBrainDumpDestinations().then((list) => !cancelled && setDestinations(list));
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => {
      cancelled = true;
      chrome.storage.onChanged.removeListener(listener);
    };
  }, []);

  // Persist destinationOverride whenever the user changes it.
  const handleDestinationChange = useCallback(async (next: string) => {
    setDestinationKey(next);
    setUnavailableDestinationMessage(null);
    try {
      let nextOverride: DestinationOverride | null = null;
      if (next !== BLUETAB_INBOX_DEST) {
        const parts = next.split(':');
        const integrationId = parts[0];
        const accountId = parts[1];
        const target = parts.length > 2 ? parts.slice(2).join(':') : null;
        nextOverride = { integrationId, accountId, target };
      }
      await BrainDumpService.setPrefs({ destinationOverride: nextOverride });
    } catch (err) {
      console.debug('[BlueTab][BrainDumpPanel] destinationOverride persist could not complete', err);
    }
  }, []);

  // Load entries + first-class Brain Dump feature state on mount.
  useEffect(() => {
    let cancelled = false;
    Promise.all([BrainDumpService.list(), BrainDumpService.isEnabled(), BrainDumpService.getPrefs()]).then(
      ([inbox, active, prefs]) => {
        if (cancelled) return;
        setEntries(inbox);
        setFeatureActive(active);
        if (isReminderPreset(prefs.reminderPreset)) setRememberedPreset(prefs.reminderPreset);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // Refresh list on cross-surface Inbox changes (e.g. content-script modal save).
  useEffect(() => {
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (area !== 'local') return;
      const change = changes[BRAIN_DUMP_INBOX_KEY];
      if (!change) return;
      const next = (change.newValue as BrainDumpEntryType[] | undefined) ?? [];
      setEntries(next);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, []);

  // Refresh feature-active flag when Brain Dump settings change.
  useEffect(() => {
    const unsubscribe = BrainDumpService.subscribePrefs((prefs) => {
      setFeatureActive(prefs.enabled !== false);
      setRememberedPreset(isReminderPreset(prefs.reminderPreset) ? prefs.reminderPreset : DEFAULT_REMINDER_PRESET);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    let cancelled = false;
    let changed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = (reminders: Reminder[]) => {
      clearTimeout(timer);
      const now = Date.now();
      const ids = new Set<string>();
      let next = Infinity;
      for (const { noteId, fireAt } of reminders) {
        if (!noteId || fireAt <= now) continue;
        ids.add(noteId);
        next = Math.min(next, fireAt);
      }
      setPendingNoteIds(ids);
      if (Number.isFinite(next)) timer = setTimeout(() => update(reminders), Math.min(next - now, 2_147_483_647));
    };
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local' || !changes.reminders) return;
      changed = true;
      update(changes.reminders.newValue ?? []);
    };
    chrome.storage.onChanged.addListener(listener);
    void ReminderService.getAll().then(reminders => {
      if (!cancelled && !changed) update(reminders);
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      chrome.storage.onChanged.removeListener(listener);
    };
  }, []);

  // Focus the add-thought textarea when the dialog opens.
  useEffect(() => {
    if (addOpen) {
      // Radix dialog portals asynchronously; schedule focus after mount.
      const t = setTimeout(() => addTextareaRef.current?.focus(), 30);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [addOpen]);

  /** Saves the links of the notes as one group and takes those notes out of the Inbox. */
  const saveAsGroup = useCallback(async (notes: BrainDumpEntryType[]): Promise<boolean> => {
    const linked = notes.filter((entry) => entry.tabContext?.url);
    if (linked.length === 0) {
      toast.error(t(notes.length > 1 ? 'sidepanel.brainDumpPanel.noLinks' : 'components.brainDumpPanel.noLink'));
      return false;
    }
    const newGroup = linked.length === 1
      ? buildGroupFromEntry(linked[0])
      : buildGroupFromEntries(linked, t('contextMenu.generatedGroups.selected', { date: formatDate(Date.now()) }));

    try {
      await Storage.atomicUpdate<TabGroup[]>('groups', (current) => [...(current ?? []), newGroup], [], { throwOnError: true });
      await StatsService.recordGroupSaved();
      for (const [index, entry] of linked.entries()) {
        await ReminderService.moveNoteToGroup(entry.id, { ...newGroup, tabs: [newGroup.tabs[index]] });
      }
      // Remove the converted entries from the Inbox (triage is terminal).
      await BrainDumpService.deleteMany(linked.map((entry) => entry.id));
      toast.success(t('components.brainDumpPanel.savedAsGroup', { name: newGroup.name }));
      if (linked.length < notes.length) toast.info(t('sidepanel.brainDumpPanel.unlinkedKept'));
      return true;
    } catch (err) {
      console.error('[BlueTab][BrainDumpPanel] convert-to-group error', err);
      toast.error(t('components.brainDumpPanel.saveGroupFailed'));
      return false;
    }
  }, [t]);

  const handleConvertToGroup = useCallback((entry: BrainDumpEntryType) => { void saveAsGroup([entry]); }, [saveAsGroup]);

  const handleConvertToReminder = useCallback((entry: BrainDumpEntryType) => {
    setReminderTarget({
      group: buildStubGroupFromEntry(entry, t('components.brainDumpPanel.entryAria')),
      noteId: entry.id,
    });
  }, [t]);

  const handleReminderDialogChange = useCallback((open: boolean) => {
    if (!open) setReminderTarget(null);
  }, []);
  const createNoteReminder = useCallback((fireAt: number, recurring?: Reminder['recurring']) => {
    if (!reminderTarget) return Promise.reject(new Error('No Brain Dump note selected.'));
    return BrainDumpService.setNoteReminder(reminderTarget.noteId, fireAt, recurring, reminderTarget.group);
  }, [reminderTarget]);

  const handleDelete = useCallback(async (entry: BrainDumpEntryType) => {
    try {
      await BrainDumpService.delete(entry.id);
      // Storage-change listener refreshes the list — no explicit setEntries.
    } catch (err) {
      console.error('[BlueTab][BrainDumpPanel] delete error', err);
      toast.error(t('components.brainDumpPanel.deleteFailed'));
    }
  }, [t]);

  const handleSaveEdit = useCallback(
    async (entry: BrainDumpEntryType, nextText: string) => {
      try {
        await BrainDumpService.updateEntry(entry.id, { text: nextText });
        // Storage-change listener refreshes the list.
      } catch (err) {
        console.error('[BlueTab][BrainDumpPanel] update-entry error', err);
        toast.error(t('components.brainDumpPanel.saveEditFailed'));
      }
    },
    [t],
  );

  const pageUrl = useBrainDumpPageUrl(!embedded);
  const { notes, relatedIds } = useMemo(() => orderBrainDumpEntries(entries, pageUrl), [entries, pageUrl]);
  const filteredSorted = useMemo(
    () => query.trim() ? notes.filter((entry) => entryMatchesQuery(entry, query)) : notes,
    [notes, query],
  );
  const lastPage = Math.max(0, Math.ceil(filteredSorted.length / NOTES_PER_PAGE) - 1);
  const currentPage = Math.min(page, lastPage);
  const visibleEntries = filteredSorted.slice(currentPage * NOTES_PER_PAGE, (currentPage + 1) * NOTES_PER_PAGE);

  useEffect(() => {
    if (!focusRequest?.entryId) return;
    setQuery('');
    setSelectedIds(null);
    const index = notes.findIndex((entry) => entry.id === focusRequest.entryId);
    if (index >= 0) setPage(Math.floor(index / NOTES_PER_PAGE));
  }, [focusRequest, notes]);

  // --- Selecting several notes --------------------------------------------

  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string> | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const selecting = selectedIds !== null;
  // Notes can disappear meanwhile, for example deleted on another device.
  const selectedNotes = useMemo(() => notes.filter((entry) => selectedIds?.has(entry.id)), [notes, selectedIds]);
  const allSelected = filteredSorted.length > 0 && filteredSorted.every((entry) => selectedIds?.has(entry.id));

  const toggleSelected = useCallback((entry: BrainDumpEntryType) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (!next.delete(entry.id)) next.add(entry.id);
      return next;
    });
  }, []);

  const copySelected = async () => {
    try {
      await navigator.clipboard.writeText(notesAsText(selectedNotes));
      toast.success(t('sidepanel.brainDumpPanel.copied'));
    } catch {
      toast.error(t('sidepanel.brainDumpPanel.copyFailed'));
    }
  };

  const groupSelected = async () => {
    if (await saveAsGroup(selectedNotes)) setSelectedIds(null);
  };

  const deleteSelected = async () => {
    setConfirmDelete(false);
    try {
      await BrainDumpService.deleteMany(selectedNotes.map((entry) => entry.id));
      setSelectedIds(null);
    } catch (err) {
      console.error('[BlueTab][BrainDumpPanel] delete error', err);
      toast.error(t('components.brainDumpPanel.deleteFailed'));
    }
  };

  const goToPage = (nextPage: number) => {
    setPage(nextPage);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  const openAdd = () => {
    setAddDraft('');
    setRemindMe(false);
    setSelectedPreset(undefined);
    setReminderDate('');
    setReminderInvalid(false);
    setAddOpen(true);
  };

  const closeAdd = () => {
    setAddOpen(false);
    setAddDraft('');
    setCalendarStart(tomorrowSameTime());
    setCalendarDuration(30);
  };

  const commitAdd = async () => {
    const trimmed = addDraft.trim();
    if (trimmed.length === 0 || addingRef.current) return;
    let timing: NoteReminderTiming | undefined;
    if (remindMe) {
      if (isReminderPreset(reminderPreset)) {
        timing = { preset: reminderPreset };
      } else {
        const fireAt = new Date(reminderDate).getTime();
        if (!isFutureReminderTime(fireAt)) {
          setReminderInvalid(true);
          reminderDateRef.current?.focus();
          return;
        }
        timing = { fireAt };
      }
    }
    const selectedIntegrationId = destinationKey.split(':')[0];
    const unavailableMessage = getIntegrationUnavailableMessage(selectedIntegrationId);
    if (unavailableMessage) {
      toast.error(unavailableMessage);
      return;
    }

    addingRef.current = true;
    setIsAdding(true);
    try {
      const explicitNotionDestination = destinationKey.startsWith('notion:');
      const { entries: inboxAfter, reminderMissing } = await BrainDumpService.capture({
        text: trimmed,
        skipConfiguredRouting: explicitNotionDestination,
      }, timing);
      const savedId = inboxAfter[inboxAfter.length - 1]?.id;
      if (reminderMissing) toast.error(t('brainDumpModal.reminderMissing'));
      else toast.success(t('components.brainDumpPanel.added'));
      closeAdd();

      // Plan 14-07 — INTEG-11. After local save, route to the chosen
      // integration if a non-default destination is selected. This is
      // strictly fire-and-forget — the local Bluetab save always succeeds
      // first; integration push is best-effort and surfaces a toast.
      if (destinationKey !== BLUETAB_INBOX_DEST) {
        const parts = destinationKey.split(':');
        const integrationId = parts[0];
        const accountId = parts[1];
        const target = parts.length > 2 ? parts.slice(2).join(':') : null;
        const entry = INTEGRATION_REGISTRY_MAP.get(integrationId as IntegrationId);
        if (entry) {
          const verb = `push_brain_dump_to_${integrationId.replace('-', '_')}`;
          const args: Record<string, unknown> = { entryId: savedId, text: trimmed };
          // Calendar-specific: pass user-chosen start time and duration.
          if (calendarStart && (integrationId === 'google-calendar' || integrationId === 'outlook-calendar')) {
            args.start_iso = calendarStart;
            args.duration_minutes = calendarDuration;
          }
          if (integrationId === 'github' && target) {
            if (target === 'gist') {
              args.kind = 'gist';
            } else {
              const [owner, repo] = target.split('/');
              args.kind = 'issue';
              args.owner = owner;
              args.repo = repo;
            }
          }
          const operation = integrationId === 'notion'
            ? routeBrainDumpToNotionDestination({ accountId, text: trimmed })
            : dispatchVerb(integrationId as IntegrationId, verb, args, accountId);
          operation
            .then((res) => {
              if (res.success) {
                toast.success(t('notifications.quickSendSuccess', { integration: entry.display_name }));
              } else {
                toast.error(
                  t('options.groupMenu.sendToIntegrationFailed', {
                    integration: entry.display_name,
                    message: res.error ?? t('common.unknownError'),
                  }),
                );
              }
            })
            .catch((err) => {
              const msg = err instanceof Response
                ? `HTTP ${err.status}`
                : err instanceof Error ? err.message : t('common.unknownError');
              toast.error(t('options.groupMenu.sendToIntegrationFailed', {
                integration: entry.display_name,
                message: msg,
              }));
            });
        }
      }
    } catch (err) {
      if (err instanceof InvalidNoteReminderTime) {
        setReminderInvalid(true);
        return;
      }
      console.error('[BlueTab][BrainDumpPanel] add-entry error', err);
      toast.error({ key: 'sidepanel.brainDumpPanel.addError' });
    } finally {
      addingRef.current = false;
      setIsAdding(false);
    }
  };

  // --- Render ------------------------------------------------------------

  if (!featureActive) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-6 text-center gap-3">
        <StickyNote className="w-6 h-6 text-muted-foreground" />
        <p className="text-sm text-foreground">{t('sidepanel.brainDumpPanel.featureOffTitle')}</p>
        <p className="text-xs text-muted-foreground max-w-xs">
          {t('sidepanel.brainDumpPanel.featureOffDescription')}
        </p>
        <button
          type="button"
          onClick={openSettingsToBrainDump}
          className="inline-flex items-center gap-1.5 mt-2 px-3 py-1.5 rounded-full border border-border text-xs font-medium text-foreground hover:bg-accent transition-colors"
        >
          <SettingsIcon className="w-3.5 h-3.5" />
          {t('sidepanel.brainDumpPanel.openSettings')}
        </button>
      </div>
    );
  }

  const selectLabel = t(selecting ? 'sidepanel.actionBar.done' : 'sidepanel.brainDumpPanel.select');
  const bulkActions = [
    { label: t('common.copy'), icon: Copy, run: () => void copySelected() },
    { label: t('sidepanel.brainDumpPanel.saveLinksAsGroup'), icon: FolderPlus, run: () => void groupSelected() },
    { label: t('common.delete'), icon: Trash2, run: () => setConfirmDelete(true), danger: true },
  ];

  const controlBar = (
    <div className="sticky top-0 z-10 bg-glass-bg backdrop-blur-md border-b border-border-glass">
      <div className="flex items-center gap-2 p-2">
        <div className="min-w-0 flex-1">
          <SearchBar
            value={query}
            onChange={(value) => {
              setQuery(value);
              goToPage(0);
            }}
            placeholder={t('sidepanel.brainDumpPanel.searchPlaceholder')}
            autoFocus={false}
            ariaLabel={t('sidepanel.brainDumpPanel.searchAria')}
          />
        </div>
        <Button
          onClick={() => setSelectedIds(selecting ? null : new Set())}
          disabled={!selecting && entries.length === 0}
          variant="secondary"
          className="h-9 w-9 shrink-0 p-0"
          aria-pressed={selecting}
          aria-label={selectLabel}
          title={selectLabel}
        >
          {selecting ? <Check /> : <SquareMousePointer />}
        </Button>
        <Button
          onClick={openAdd}
          className="h-9 w-9 shrink-0 p-0"
          aria-label={t('sidepanel.brainDumpPanel.newDump')}
          title={t('sidepanel.brainDumpPanel.newDump')}
        >
          <Plus />
        </Button>
      </div>
      {selecting && (
        <div className="flex items-center gap-1.5 px-2 pb-2">
          <span role="status" className="min-w-0 truncate ps-1 text-xs text-muted-foreground">
            {t('sidepanel.actionBar.selectedCount', { count: selectedNotes.length })}
          </span>
          <Button
            onClick={() => setSelectedIds(allSelected ? new Set() : new Set([...selectedIds, ...filteredSorted.map((entry) => entry.id)]))}
            disabled={filteredSorted.length === 0}
            size="sm"
            variant="ghost"
            className="me-auto h-7 px-2"
          >
            {t(allSelected ? 'sidepanel.actionBar.clear' : 'sidepanel.brainDumpPanel.selectAll')}
          </Button>
          {bulkActions.map(({ label, icon: Icon, run, danger }) => (
            <Button
              key={label}
              onClick={run}
              disabled={selectedNotes.length === 0}
              size="sm"
              variant="secondary"
              className={cn('h-8 w-8 shrink-0 p-0', danger && 'text-danger')}
              aria-label={label}
              title={label}
            >
              <Icon />
            </Button>
          ))}
        </div>
      )}
    </div>
  );

  const addDialog = (
    <Dialog open={addOpen} onOpenChange={(open) => { if (!open && !addingRef.current) closeAdd(); }}>
      <DialogContent className="max-w-md" closeDisabled={isAdding}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <StickyNote className="w-5 h-5" />
            {t('sidepanel.brainDumpPanel.addToDump')}
          </DialogTitle>
          <DialogDescription>
            {t('brainDumpModal.hint')}
          </DialogDescription>
        </DialogHeader>

        {/* Plan 14-07 — Brain Dump destination picker (INTEG-11).
             Default is "Bluetab inbox". Connected integrations × accounts
             list below. Default behavior never auto-routes. */}
        {(destinations.length > 0 || unavailableDestinationMessage) && (
          <div className="mt-2 space-y-1">
            <label
              htmlFor="brain-dump-destination"
              className="text-xs font-medium text-foreground"
            >
              {t('brainDumpModal.saveTo')}
            </label>
            <select
              id="brain-dump-destination"
              value={destinationKey}
              onChange={(e) => void handleDestinationChange(e.target.value)}
              disabled={isAdding}
              className="w-full h-8 text-xs rounded-input border border-border-glass bg-glass-bg backdrop-blur-md px-3 py-1.5 text-foreground [&>option]:bg-[hsl(var(--bg-1))] [&>option]:text-foreground"
            >
              <option value={BLUETAB_INBOX_DEST}>{t('brainDumpModal.inbox')}</option>
              {unavailableDestinationMessage && (
                <option value={destinationKey} disabled>
                  {unavailableDestinationMessage}
                </option>
              )}
              {destinations.map((d) => {
                return (
                  <option
                    key={d.key}
                    value={d.key}
                  >
                    {d.label}
                  </option>
                );
              })}
            </select>
          </div>
        )}

        <div className="mt-2">
          <textarea
            ref={addTextareaRef}
            value={addDraft}
            onChange={(e) => setAddDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void commitAdd();
              } else if (e.key === 'Escape' && !addingRef.current) {
                e.preventDefault();
                closeAdd();
              }
            }}
            placeholder={t('brainDumpModal.textareaPlaceholder')}
            disabled={isAdding}
            aria-label={t('brainDumpModal.textareaAria')}
            className="w-full min-h-[120px] p-3 rounded-lg border border-field bg-bg-1 text-sm text-text-strong placeholder:text-text-muted resize-y"
          />
        </div>

        <div className="space-y-2 text-xs">
          <label className="flex w-fit cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={remindMe}
              disabled={isAdding}
              onChange={(e) => {
                setRemindMe(e.target.checked);
                setReminderInvalid(false);
              }}
            />
            {t('brainDumpModal.remindMe')}
          </label>
          {remindMe && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={t('brainDumpModal.reminderTime')}
                value={reminderPreset}
                disabled={isAdding}
                onChange={(e) => {
                  const value = e.target.value;
                  setSelectedPreset(value);
                  if (value === 'custom' && !reminderDate) {
                    setReminderDate(toLocalDateTimeInputValue(Date.now() + 60_000));
                  }
                  setReminderInvalid(value === 'custom' && !!reminderDate &&
                    !isFutureReminderTime(new Date(reminderDate).getTime()));
                }}
                className="rounded-md border border-field bg-bg-1 px-2 py-1 text-foreground"
              >
                {REMINDER_PRESETS.map(({ id, label }) => <option key={id} value={id}>{t(label)}</option>)}
                <option value="custom">{t('brainDumpModal.pickReminderTime')}</option>
              </select>
              {reminderPreset === 'custom' && (
                <input
                  ref={reminderDateRef}
                  type="datetime-local"
                  dir="ltr"
                  aria-label={t('brainDumpModal.reminderDateTime')}
                  aria-invalid={reminderInvalid}
                  aria-describedby={reminderInvalid ? reminderErrorId : undefined}
                  value={reminderDate}
                  disabled={isAdding}
                  onChange={(e) => {
                    setReminderDate(e.target.value);
                    setReminderInvalid(!isFutureReminderTime(new Date(e.target.value).getTime()));
                  }}
                  className="max-w-full rounded-md border border-field bg-bg-1 px-2 py-1 text-foreground"
                />
              )}
            </div>
          )}
          {remindMe && reminderPreset === 'custom' && reminderInvalid && (
            <p id={reminderErrorId} role="alert" className="text-danger">{t('brainDumpModal.reminderFutureError')}</p>
          )}
        </div>

        {/* Calendar-specific: date/time picker + duration when destination is a calendar */}
        {isCalendarDest && (
          <div className="mt-2 space-y-2 p-3 rounded-lg border border-border bg-bg-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <Calendar className="w-3.5 h-3.5" />
              {t('brainDumpModal.eventTiming')}
            </div>
            <div className="flex items-center gap-2">
              <div className="flex-1 space-y-1">
                <label htmlFor="cal-start" className="text-xs text-muted-foreground">{t('brainDumpModal.start')}</label>
                <input
                  id="cal-start"
                  type="datetime-local"
                  value={calendarStart}
                  onChange={(e) => setCalendarStart(e.target.value)}
                  disabled={isAdding}
                  className="w-full h-8 text-xs rounded-input border border-field bg-bg-1 px-3 py-1 text-foreground"
                />
              </div>
              <div className="w-24 space-y-1">
                <label htmlFor="cal-duration" className="text-xs text-muted-foreground flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {t('brainDumpModal.duration')}
                </label>
                <select
                  id="cal-duration"
                  value={calendarDuration}
                  onChange={(e) => setCalendarDuration(Number(e.target.value))}
                  disabled={isAdding}
                  className="w-full h-8 text-xs rounded-input border border-field bg-bg-1 px-3 py-1 text-foreground [&>option]:bg-[hsl(var(--bg-1))] [&>option]:text-foreground"
                >
                  <option value={15}>{t('brainDumpModal.duration15m')}</option>
                  <option value={30}>{t('brainDumpModal.duration30m')}</option>
                  <option value={45}>{t('brainDumpModal.duration45m')}</option>
                  <option value={60}>{t('brainDumpModal.duration1h')}</option>
                  <option value={90}>{t('brainDumpModal.duration1_5h')}</option>
                  <option value={120}>{t('brainDumpModal.duration2h')}</option>
                </select>
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 mt-3">
          <button
            type="button"
            onClick={closeAdd}
            disabled={isAdding}
            className="px-3 py-1.5 text-sm rounded-full border border-border text-foreground hover:bg-accent transition-colors disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void commitAdd()}
            disabled={isAdding || addDraft.trim().length === 0}
            className="px-3 py-1.5 text-sm font-medium rounded-full bg-primary text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {t('common.save')}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );

  if (entries.length === 0) {
    return (
      <div className="h-full flex flex-col">
        {controlBar}
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
          <StickyNote className="w-6 h-6 text-muted-foreground" />
          <p className="text-sm text-foreground">{t('sidepanel.brainDumpPanel.emptyTitle')}</p>
          <p className="text-xs text-muted-foreground max-w-xs">
            {t('sidepanel.brainDumpPanel.emptyDescription')}
          </p>
        </div>
        {addDialog}
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {controlBar}
      <div ref={listRef} className="flex-1 overflow-y-auto p-2 space-y-2">
        {filteredSorted.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-6 text-center gap-2">
            <Search className="w-6 h-6 text-muted-foreground opacity-60" />
            <p className="text-xs text-muted-foreground">
              {t('sidepanel.brainDumpPanel.noMatches', { query })}
            </p>
          </div>
        ) : (
          visibleEntries.map((entry) => (
            <BrainDumpEntry
              key={entry.id}
              entry={entry}
              relatedToPage={relatedIds.has(entry.id)}
              pendingReminder={pendingNoteIds.has(entry.id)}
              focusRequestedAt={focusRequest?.entryId === entry.id ? focusRequest.requestedAt : undefined}
              onFocusHandled={onFocusHandled}
              onConvertToGroup={handleConvertToGroup}
              onConvertToReminder={handleConvertToReminder}
              onDelete={handleDelete}
              onSave={handleSaveEdit}
              selected={selecting ? selectedIds.has(entry.id) : undefined}
              onToggleSelected={toggleSelected}
            />
          ))
        )}
      </div>
      {lastPage > 0 && (
        <div className="flex shrink-0 justify-between gap-2 border-t border-border p-2">
          <Button variant="outline" size="sm" onClick={() => goToPage(currentPage - 1)} disabled={currentPage === 0}>
            {t('sidepanel.brainDumpPanel.previousPage')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => goToPage(currentPage + 1)} disabled={currentPage === lastPage}>
            {t('sidepanel.brainDumpPanel.nextPage')}
          </Button>
        </div>
      )}

      {reminderTarget && (
        <ReminderQuickPicker
          open={reminderTarget !== null}
          onOpenChange={handleReminderDialogChange}
          group={reminderTarget.group}
          createReminder={createNoteReminder}
        />
      )}
      <ConfirmModal
        isOpen={confirmDelete}
        title={t('sidepanel.brainDumpPanel.deleteTitle')}
        message={t('sidepanel.brainDumpPanel.deleteMessage', { count: selectedNotes.length })}
        confirmText={t('common.delete')}
        onConfirm={() => void deleteSelected()}
        onCancel={() => setConfirmDelete(false)}
      />
      {addDialog}
    </div>
  );
}
