import { validateNewTabHome } from '@/config/new-tab';
import { QUICK_SEARCH_SETTINGS_KEY, validateQuickSearchSettings, type QuickSearchSettings } from '@/quick-search/preferences';
import type { BackupSavedData, BackupSection } from '@/types/productivity';
import type { PinSettings, Settings, TabGroup, TabItem, Tag } from '@/types/models';
import type { FlowSettings } from '@/types/flow';
import { getDefaultFlowSettings } from '@/types/flow';
import { DEFAULT_TEXT_SIZE_SETTINGS, isValidTextSize, type TextSizeSettings, type TextSizeOption } from '@/types/text-size';
import type { GroupMemoryData } from '@/utils/group-memory-storage';
import { ArchiveStorageService } from '@/utils/archive-storage';
import { ArchiveValidator } from '@/utils/archive-validator';
import { jsonEqual } from '@/utils/json-equal';
import { normalizeUrl } from '@/utils/normalize';
import { withInboxWriteLock } from '@/utils/brain-dump-lock';
import { Storage } from '@/utils/storage';
import { canAccessFeature } from '@/utils/feature-gate';
import { getFocusState, getHardFocusState } from '@/services/focus-state';
import { ReminderService } from '@/services/reminder-service';
import { RSSService } from '@/services/rss-service';
import { BACKUP_SETTINGS_KEYS } from './backup-payload';

const UPDATE_OPTIONS = { skipUnchanged: true, throwOnError: true };
const FOCUS_SETTINGS = new Set<keyof BackupSavedData>(['adhd_settings', 'focusSettings', 'pomodoroSettings']);

type RecordWithId = { id: string; modified?: number };
interface MergeOptions<T> {
  replaceMatching: boolean;
  now?: number;
  mergeMatch?: (current: T, saved: T) => T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function records<T extends RecordWithId>(value: T[] | undefined): T[] {
  if (!Array.isArray(value)) return [];
  const valid = value.filter(item => item && typeof item.id === 'string' && item.id);
  return [...new Map(valid.map(item => [item.id, item])).values()];
}

function mergeRecords<T extends RecordWithId>(current: T[], saved: T[], options: MergeOptions<T>) {
  const { now, replaceMatching, mergeMatch } = options;
  const byId = new Map(current.map(record => [record.id, record]));
  const changed: T[] = [];
  const addedIds = new Set<string>();
  for (const record of saved) {
    const existing = byId.get(record.id);
    if (existing && !replaceMatching && !mergeMatch) continue;
    const merged = existing && mergeMatch ? mergeMatch(existing, record) : record;
    const candidate = now === undefined ? merged : { ...merged, modified: existing?.modified };
    if (jsonEqual(existing, candidate)) continue;
    const next = now === undefined ? merged : { ...merged, modified: now };
    byId.set(record.id, next);
    changed.push(next);
    if (!existing) addedIds.add(record.id);
  }
  return { next: changed.length ? [...byId.values()] : current, changed, addedIds };
}

async function mergeList<T extends RecordWithId>(key: string, saved: T[], options: MergeOptions<T>) {
  let changed: T[] = [];
  let addedIds = new Set<string>();
  const next = await Storage.atomicUpdate<T[]>(key, current => {
    const merged = mergeRecords(current ?? [], saved, options);
    changed = merged.changed;
    addedIds = merged.addedIds;
    return merged.next;
  }, [], UPDATE_OPTIONS);
  return { next, changed, addedIds };
}

function mergeGroup(current: TabGroup, saved: TabGroup, replaceMatching: boolean): TabGroup {
  const currentTabs = current.tabs ?? [];
  const ids = new Map(currentTabs.map(tab => [tab.id, tab]));
  if (!replaceMatching) {
    const urls = new Set(currentTabs.map(tab => normalizeUrl(tab.url)));
    const missing: TabItem[] = [];
    for (const tab of saved.tabs) {
      const url = normalizeUrl(tab.url);
      if (ids.has(tab.id) || urls.has(url)) continue;
      urls.add(url);
      missing.push(tab);
    }
    return missing.length ? { ...current, tabs: [...currentTabs, ...missing] } : current;
  }

  // Reserve matching IDs before pairing the remaining tabs by URL.
  const savedIds = new Set(saved.tabs.map(tab => tab.id));
  const urls = new Set(saved.tabs.filter(tab => ids.has(tab.id)).map(tab => normalizeUrl(tab.url)));
  const byUrl = new Map<string, TabItem>();
  for (const tab of currentTabs) {
    if (savedIds.has(tab.id)) continue;
    const url = normalizeUrl(tab.url);
    if (!byUrl.has(url)) byUrl.set(url, tab);
    urls.add(url);
  }
  const matched = new Set<string>();
  const tabs: TabItem[] = [];
  for (const tab of saved.tabs) {
    const url = normalizeUrl(tab.url);
    const existing = ids.get(tab.id) ?? byUrl.get(url);
    if (existing && !matched.has(existing.id)) {
      matched.add(existing.id);
      tabs.push({ ...tab, id: existing.id });
    } else if (!urls.has(url)) {
      tabs.push(tab);
      urls.add(url);
    }
  }
  tabs.push(...currentTabs.filter(tab => !matched.has(tab.id)));
  return { ...saved, tabs, isPinned: current.isPinned, pinnedAt: current.pinnedAt };
}

async function mergeTags(saved: Tag[], replaceMatching: boolean): Promise<Map<string, string>> {
  const mapping = new Map<string, string>();
  if (!saved.length) return mapping;
  await Storage.atomicUpdate<Tag[]>('tags', current => {
    const previous = current ?? [];
    const byId = new Map(previous.map(tag => [tag.id, tag]));
    const valid = saved.filter(tag => typeof tag.name === 'string');
    // Apply ID matches first so renamed tags have their backed-up names during name matching.
    if (replaceMatching) for (const tag of valid) {
      if (byId.has(tag.id)) byId.set(tag.id, tag);
    }
    const byName = new Map<string, string>();
    for (const tag of byId.values()) {
      const name = tag.name.toLowerCase();
      if (!byName.has(name)) byName.set(name, tag.id);
    }
    for (const tag of valid) {
      const name = tag.name.toLowerCase();
      const matched = byId.has(tag.id) ? tag.id : byName.get(name);
      mapping.set(tag.id, matched ?? tag.id);
      if (matched === undefined) {
        byId.set(tag.id, tag);
        byName.set(name, tag.id);
      }
    }
    const next = [...byId.values()];
    return jsonEqual(previous, next) ? previous : next;
  }, [], UPDATE_OPTIONS);
  return mapping;
}

export interface BackupRestoreResult {
  updatedGroups: TabGroup[];
  updatedSettings?: Settings;
  updatedTextSize?: TextSizeOption;
  groupsImported: number;
  tabCount: number;
  archiveCount: number;
  archivesSkipped: number;
  flowRulesCount: number;
  groupMemoryCount: number;
  projectsCount: number;
  feedsCount: number;
  notesCount: number;
  remindersCount: number;
  focusSettingsKept: boolean;
  backupSettingsRestored: boolean;
  failedSections: BackupSection[];
}

export async function restoreBackupPayload(
  data: BackupSavedData, options: { restoreSettings: boolean; session?: boolean; replaceMatching?: boolean },
): Promise<BackupRestoreResult> {
  const result: BackupRestoreResult = {
    updatedGroups: [], groupsImported: 0, tabCount: 0, archiveCount: 0, archivesSkipped: 0,
    flowRulesCount: 0, groupMemoryCount: 0, projectsCount: 0, feedsCount: 0, notesCount: 0,
    remindersCount: 0, focusSettingsKept: false, backupSettingsRestored: false, failedSections: [],
  };
  const now = Date.now();
  const replaceMatching = options.replaceMatching === true;
  const attempt = async (section: BackupSection, restore: () => Promise<void>) => {
    try {
      await restore();
    } catch (error) {
      console.warn('[BlueTab][Backup] Could not restore section:', section, error);
      result.failedSections.push(section);
    }
  };

  let tagIds = new Map<string, string>();
  await attempt('tags', async () => { tagIds = await mergeTags(records(data.tags), replaceMatching); });
  const mapTags = (ids?: string[]) => Array.isArray(ids) ? ids.map(id => tagIds.get(id) ?? id) : undefined;
  const mapTagRecord = <T extends { tags?: string[] }>(record: T): T =>
    Array.isArray(record.tags) ? { ...record, tags: mapTags(record.tags) } : record;
  const mapGroup = (group: TabGroup): TabGroup => ({
    ...mapTagRecord(group),
    tabs: records(group.tabs).map(tab => ({ ...mapTagRecord(tab), groupId: group.id })),
  });

  // Projects go first, so a group from an incomplete file is not left in a project that does not exist.
  let projectIds: Set<string> | undefined;
  await attempt('projects', async () => {
    const { next, changed } = await mergeList('projects', records(data.projects), { replaceMatching, now });
    result.projectsCount = changed.length;
    projectIds = new Set(next.map(project => project.id));
  });
  const withKnownProject = (group: TabGroup): TabGroup =>
    group.projectId && projectIds && !projectIds.has(group.projectId) ? { ...group, projectId: undefined } : group;

  const groups = records(data.groups);
  let addedGroupIds = new Set<string>();
  if (groups.length) {
    const { next, changed, addedIds } = await mergeList('groups', groups.map(group => withKnownProject(mapGroup(group))), {
      replaceMatching, now, mergeMatch: (current, saved) => mergeGroup(current, saved, replaceMatching),
    });
    addedGroupIds = addedIds;
    result.updatedGroups = next;
    result.groupsImported = changed.length;
    result.tabCount = changed.reduce((count, group) => count + group.tabs.length, 0);
  } else if (!options.session) {
    result.updatedGroups = await Storage.get<TabGroup[]>('groups', { throwOnError: true }) ?? [];
  }

  const notes = records(data.brain_dump_inbox);
  if (notes.length) await attempt('brain_dump_inbox', async () => {
    const { changed } = await withInboxWriteLock(() => mergeList('brain_dump_inbox', notes, {
      replaceMatching,
      // Captures for the same page are appended to its note. Keep what was added after the backup.
      ...(replaceMatching && { mergeMatch: (current, saved) => current.text.startsWith(saved.text) ? current : saved }),
    }));
    result.notesCount = changed.length;
  });

  const reminders = records(data.reminders);
  if (reminders.length) await attempt('reminders', async () => {
    const { restored, failed } = await ReminderService.restoreBackup(reminders, { replaceMatching });
    result.remindersCount = restored;
    if (failed) result.failedSections.push('reminders');
  });

  const archives = data.archives ?? data.archivedGroups?.archives;
  if (isRecord(archives)) {
    for (const archive of Object.values(archives)) {
      try {
        let candidate = archive;
        if (archive && !archive.protection?.passwordProtected && typeof archive.originalGroup === 'object') {
          const originalGroup = mapGroup(archive.originalGroup);
          if (!jsonEqual(archive.originalGroup, originalGroup)) {
            const validation = await ArchiveValidator.validateArchivedGroup(archive);
            if (!validation.isValid) {
              result.archivesSkipped++;
              continue;
            }
            candidate = { ...archive, originalGroup, checksum: undefined };
          }
        }
        const status = await ArchiveStorageService.storeArchive(candidate, { overwrite: replaceMatching, restore: true });
        if (!status.success) result.archivesSkipped++;
        else if (status.affectedGroups?.length) result.archiveCount++;
      } catch (error) {
        console.warn('[BlueTab][Backup] Could not restore archive:', error);
        result.archivesSkipped++;
      }
    }
  }

  const flow = data.flowSettings;
  if (Array.isArray(flow?.rules)) await attempt('flowSettings', async () => {
    if (!(await canAccessFeature('flow')).allowed) return;
    const defaults = getDefaultFlowSettings();
    await Storage.atomicUpdate<FlowSettings>('flowSettings', current => {
      const previous = current ?? defaults;
      const rules = records(flow.rules).map(rule => rule.action ? { ...rule, action: mapTagRecord(rule.action) } : rule);
      const merged = mergeRecords(previous.rules ?? [], rules, { replaceMatching, now });
      result.flowRulesCount = merged.changed.length;
      const next = {
        ...previous,
        rules: merged.next,
        ...(options.restoreSettings && typeof flow.enabled === 'boolean' && { enabled: flow.enabled }),
        ...(options.restoreSettings && typeof flow.showRuleTest === 'boolean' && { showRuleTest: flow.showRuleTest }),
      };
      return jsonEqual(previous, next) ? previous : next;
    }, defaults, UPDATE_OPTIONS);
  });

  const memory = data.groupMemory;
  if (isRecord(memory?.groups)) await attempt('groupMemory', async () => {
    const defaults: GroupMemoryData = { groups: {}, urlIndex: {} };
    await Storage.atomicUpdate<GroupMemoryData>('groupMemory', current => {
      const previous = current ?? defaults;
      const groups = new Map(Object.entries(previous.groups));
      const restored = new Set<string>();
      for (const { integrationState: _integration, ...group } of records(Object.values(memory.groups))) {
        if (groups.has(group.id) && !replaceMatching) continue;
        const integrationState = groups.get(group.id)?.integrationState;
        const next = mapTagRecord({ ...group, integrationState });
        if (!jsonEqual(groups.get(group.id), next)) result.groupMemoryCount++;
        groups.set(group.id, next);
        restored.add(group.id);
      }
      const savedMappings = isRecord(memory.urlIndex)
        ? Object.entries(memory.urlIndex)
        : [...restored].flatMap(id => (groups.get(id)?.tabs ?? []).map(tab => [normalizeUrl(tab.url), id] as const));
      const retainedMappings = Object.entries(previous.urlIndex).filter(([, id]) => !replaceMatching || !restored.has(id));
      const urlIndex = new Map(retainedMappings);
      for (const [url, id] of savedMappings) {
        if (restored.has(id) && (replaceMatching || !urlIndex.has(url))) urlIndex.set(url, id);
      }
      const next = { groups: Object.fromEntries(groups), urlIndex: Object.fromEntries(urlIndex) };
      return jsonEqual(previous, next) ? previous : next;
    }, defaults, UPDATE_OPTIONS);
  });

  if (data.rss) await attempt('rss', async () => {
    result.feedsCount = await RSSService.importBackup(data.rss, { replaceMatching, session: options.session });
  });

  const mergeGroupFlags = <T>(current: Record<string, T>, saved: Record<string, T>) => Object.fromEntries([
    ...Object.entries(current).filter(([id]) => !addedGroupIds.has(id)),
    ...Object.entries(saved).filter(([id]) => addedGroupIds.has(id)),
  ]);
  if (addedGroupIds.size && isRecord(data.collapsedGroups)) await attempt('collapsedGroups', async () => {
    await Storage.atomicUpdate<Record<string, boolean>>('collapsedGroups', current => {
      const previous = current ?? {};
      const next = mergeGroupFlags(previous, data.collapsedGroups!);
      return jsonEqual(previous, next) ? previous : next;
    }, {}, UPDATE_OPTIONS);
  });
  if (addedGroupIds.size && isRecord(data.pinSettings?.pinnedGroups)) await attempt('pinSettings', async () => {
    const defaults: PinSettings = { pinnedGroups: {} };
    await Storage.atomicUpdate<PinSettings>('pinSettings', current => {
      const previous = current ?? defaults;
      const next = { ...previous, pinnedGroups: mergeGroupFlags(previous.pinnedGroups, data.pinSettings!.pinnedGroups) };
      return jsonEqual(previous, next) ? previous : next;
    }, defaults, UPDATE_OPTIONS);
  });

  const refs = records(data.bluet_shared_refs);
  if (refs.length) await attempt('bluet_shared_refs', async () => {
    await mergeList('bluet_shared_refs', refs, { replaceMatching });
  });

  if (!options.restoreSettings) return result;

  for (const key of BACKUP_SETTINGS_KEYS) {
    const value = data[key];
    if (value == null) continue;
    await attempt(key, async () => {
      if (FOCUS_SETTINGS.has(key)) {
        const states = await Promise.all([getFocusState(true), getHardFocusState(true)]);
        if (states.some(state => state.isActive)) {
          result.focusSettingsKept = true;
          return;
        }
      }
      if (key === 'textSettings') {
        const text = data.textSettings;
        if (typeof text?.textSize !== 'string' || !isValidTextSize(text.textSize)) return;
        const next = { ...DEFAULT_TEXT_SIZE_SETTINGS, ...text, textSize: text.textSize };
        const storageKey = 'bluetab_text_size_settings';
        await Storage.atomicUpdate<TextSizeSettings>(storageKey, current => current && jsonEqual(current, next) ? current : next, null, UPDATE_OPTIONS);
        result.updatedTextSize = text.textSize;
        if (chrome.storage.sync) {
          const legacy = await chrome.storage.sync.get(storageKey);
          if (!jsonEqual(legacy[storageKey], next)) await chrome.storage.sync.set({ [storageKey]: next });
        }
        return;
      }
      if (key === QUICK_SEARCH_SETTINGS_KEY) {
        const preferences = validateQuickSearchSettings(value);
        if (!preferences) throw new Error('Invalid Quick Search settings');
        await Storage.atomicUpdate<QuickSearchSettings>(key, current => current && jsonEqual(current, preferences) ? current : preferences, null, UPDATE_OPTIONS);
        return;
      }
      if (key === 'layoutMode') {
        if (typeof value === 'string') {
          await Storage.atomicUpdate(key, () => value, null, UPDATE_OPTIONS);
        }
        return;
      }
      if (!isRecord(value)) return;
      const clean: Record<string, unknown> = { ...value };
      if (key === 'settings') {
        if (clean.newTabHome !== undefined) clean.newTabHome = validateNewTabHome(clean.newTabHome);
        delete clean.autoBackup;
        delete clean.backupInterval;
      } else if (key === 'ai_settings') {
        delete clean.alwaysAllowIntegrationActions;
      } else if (key === 'brain_dump_prefs') {
        delete clean.destinationOverride;
      }
      const updated = await Storage.atomicUpdate<Record<string, unknown>>(key, current => {
        const previous = current ?? {};
        const next = { ...previous, ...clean };
        return jsonEqual(previous, next) ? previous : next;
      }, {}, UPDATE_OPTIONS);
      if (key === 'settings') {
        result.updatedSettings = updated as unknown as Settings;
      }
      if (key === 'backupSettings') result.backupSettingsRestored = true;
    });
  }
  return result;
}
