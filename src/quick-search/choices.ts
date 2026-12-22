import { closeNewTab, isNewTabPage } from '@/newtab/identity';
import { normalizeFocusSettings } from '@/config/focus-presets';
import { hasFocusSiteAccess } from '@/services/focus-site-access';
import type { FocusSettings } from '@/types/productivity';
import { ADHDService } from '@/services/adhd-service';
import { AutoSuspendService, canDiscardTab } from '@/services/auto-suspend-service';
import { ArchiveService } from '@/services/archive-service';
import { BrainDumpService } from '@/services/brain-dump-service';
import { requestManagerBrainDump } from '@/services/brain-dump-focus';
import { FocusService } from '@/services/focus-service';
import { PomodoroService } from '@/services/pomodoro-service';
import { restoreSavedGroup } from '@/services/restore-saved-group';
import { restoreSavedTabWithBehavior } from '@/services/saved-tab-actions';
import { createUncountedTab, createUncountedWindow } from '@/services/stats-service';
import { searchWithDefaultEngine } from '@/platform/extension-platform';
import { isSupportedSavedAddress, tryOpenSavedAddress } from '@/platform/open-saved-address';
import type { TabGroup } from '@/types/models';
import type { BrainDumpEntry } from '@/types/adhd';
import { ArchiveStorageService } from '@/utils/archive-storage';
import { recordGroupActivity } from '@/utils/group-activity';
import { Storage } from '@/utils/storage';
import { ThemeManager, type Theme } from '@/utils/theme';
import { COMMAND_SHORTCUTS, type CommandId } from './commands';
import { isQuickKeyword, quickLinkAddress } from './quick-links';
import { httpAddress } from './query';
import { getQuickSearchSettings, hasQuickSearchPermission, updateQuickReference } from './settings';
import { isVisibleTab, lastAccessed, loadCommands, publicArchiveGroup, readGroups, readProjects, samePrivacy } from './sources';
import { closeWithUndo, duplicateTabs } from './tab-actions';
import type { SearchAction, SearchResponse } from './protocol';
import type { SearchCandidate, Target } from './targets';

export interface QuickSearchProductActions {
  saveAll: (windowId: number) => Promise<void>;
  saveTab: (tab: chrome.tabs.Tab) => Promise<void>;
  saveLeft: (tab: chrome.tabs.Tab) => Promise<void>;
  saveRight: (tab: chrome.tabs.Tab) => Promise<void>;
  saveOthers: (tab: chrome.tabs.Tab) => Promise<void>;
  saveToGroup: (tab: chrome.tabs.Tab, groupId: string) => Promise<void>;
  saveLink: (url: string, title: string, windowId: number) => Promise<void>;
  restoreLast: (tab: chrome.tabs.Tab) => Promise<void>;
  noteAttachment?: (tab: chrome.tabs.Tab) => Promise<string | undefined>;
  capture: (text: string, tab: chrome.tabs.Tab, detached?: boolean) => Promise<void>;
}

interface ResolvedTarget {
  tab?: chrome.tabs.Tab & { id: number; url: string };
  group?: TabGroup;
  groups?: TabGroup[];
  note?: BrainDumpEntry;
  url?: string;
  title?: string;
  text?: string;
}

interface ChoiceOutcome {
  response?: SearchResponse;
  undo?: string;
  refresh?: boolean;
  learn?: boolean;
}

const failed: ChoiceOutcome = { response: { type: 'failed' } };
const done = (label: string): ChoiceOutcome => ({ response: { type: 'done', label }, learn: true });
const updated = (): ChoiceOutcome => ({ ...done('updated'), refresh: true });
const clipboard = (text: string): ChoiceOutcome => ({ response: { type: 'clipboard', text }, learn: true });

export async function currentSource(original: chrome.tabs.Tab) {
  if (original.id === undefined) return;
  const tab = await chrome.tabs.get(original.id).catch(() => undefined);
  return tab && samePrivacy(tab, original) && tab.windowId === original.windowId
    && (!isNewTabPage(original.url) || isNewTabPage(tab.pendingUrl || tab.url)) ? tab : undefined;
}

export async function resolveTarget(target: Target, source: chrome.tabs.Tab): Promise<ResolvedTarget | undefined> {
  if (source.incognito && !['open', 'address', 'calculator', 'command', 'web'].includes(target.kind)) return;
  switch (target.kind) {
    case 'open': {
      const tab = await chrome.tabs.get(target.tabId).catch(() => undefined);
      return tab && isVisibleTab(tab, source) ? { tab, url: tab.url, title: tab.title || tab.url } : undefined;
    }
    case 'saved':
    case 'group': {
      const groups = await readGroups();
      const group = groups.find(item => item.id === (target.kind === 'group' ? target.id : target.groupId));
      if (!group) return;
      if (target.kind === 'group') return { group, groups, title: group.name };
      if (group.locked) return;
      const tab = group.tabs.find(item => item.id === target.tabId);
      return tab && { group, groups, title: tab.title || tab.url, url: tab.url };
    }
    case 'project': {
      const project = (await readProjects()).find(item => item.id === target.id);
      return project && { title: project.name };
    }
    case 'note': {
      if (!await BrainDumpService.isEnabled()) return;
      const note = await BrainDumpService.getEntry(target.id);
      return note && { note, title: note.text, url: note.tabContext?.url } || undefined;
    }
    case 'archive':
    case 'archivedTab': {
      const group = publicArchiveGroup(await ArchiveStorageService.getArchive(target.kind === 'archive' ? target.id : target.archiveId));
      if (!group) return;
      if (target.kind === 'archive') return { group, title: group.name };
      const tab = group.tabs.find(item => item.id === target.tabId);
      return tab && { group, title: tab.title || tab.url, url: tab.url };
    }
    case 'bookmark': {
      if (!(await getQuickSearchSettings()).bookmarks || !await hasQuickSearchPermission('bookmarks')) return;
      const [node] = await chrome.bookmarks.get(target.id).catch(() => []);
      const url = node?.url && httpAddress(node.url);
      return url && await hasQuickSearchPermission('bookmarks') ? { url, title: node.title || url } : undefined;
    }
    case 'history': {
      if (!(await getQuickSearchSettings()).history || !await hasQuickSearchPermission('history')) return;
      const url = httpAddress(target.url);
      if (!url || !(await chrome.history.getVisits({ url }).catch(() => [])).length
        || !await hasQuickSearchPermission('history')) return;
      return { url };
    }
    case 'link': {
      const link = (await getQuickSearchSettings()).links.find(item => item.id === target.id);
      const url = link && quickLinkAddress(link, target.query);
      return url && link ? { url, title: link.name } : undefined;
    }
    case 'address': {
      const url = httpAddress(target.url);
      return url && { url, title: target.title } || undefined;
    }
    case 'command':
      return (await loadCommands(source)).includes(target.id) ? {} : undefined;
    case 'capture':
      return await BrainDumpService.isEnabled() ? { text: target.text } : undefined;
    case 'calculator':
    case 'web':
      return { text: target.text };
  }
}

export async function resolveCandidate(item: SearchCandidate, source: chrome.tabs.Tab) {
  const resolved = await resolveTarget(item.target, source);
  if (item.target.kind === 'open' && item.row.url !== undefined && item.row.url !== resolved?.url) return;
  return resolved;
}

function action(id: string, shortcut?: string, label?: string): SearchAction {
  return { id, ...(shortcut && { shortcut }), ...(label && { label }) };
}

export function actionsFor(item: SearchCandidate, resolved: ResolvedTarget, source: chrome.tabs.Tab,
  shortcuts: ReadonlyMap<string, string>): SearchAction[] {
  const tab = resolved.tab;
  const target = item.target;
  let actions: SearchAction[];
  switch (target.kind) {
    case 'open':
      actions = [action('switchTab'), action('copyAddress'), action('copyMarkdown'),
        ...(!source.incognito ? [action('save'), action('saveGroup')] : []),
        action(tab?.pinned ? 'unpin' : 'pin'), action(tab?.mutedInfo?.muted ? 'unmute' : 'mute'),
        ...(tab && canDiscardTab(tab) && httpAddress(tab.url) ? [action('suspend')] : []),
        action('moveWindow'),
        ...(resolved.url && httpAddress(resolved.url) ? [action('closeTab')] : [])];
      break;
    case 'saved':
      actions = [action('open'), action('openBackground'), action('copyAddress'), action('showGroup')];
      break;
    case 'group':
      actions = [action('showGroup'), ...(resolved.group?.locked ? [] : [action('restoreGroup'), action('copyGroup')])];
      break;
    case 'note':
      actions = [action('showNote'), action('copyNote')];
      if (resolved.url && httpAddress(resolved.url)) actions.push(action('openNotePage'));
      break;
    case 'archive':
      actions = [action('showArchive'), action('restoreArchive')];
      break;
    case 'archivedTab':
      actions = [action('open'), action('openBackground'), action('copyAddress'), action('showArchive')];
      break;
    case 'bookmark':
    case 'history':
      actions = [action('open'), action('openBackground'), action('copyAddress'), action('save')];
      break;
    case 'command':
      actions = [action('run', shortcuts.get(COMMAND_SHORTCUTS[target.id] ?? ''), 'command.' + target.id)];
      break;
    case 'calculator':
      actions = [action('copyResult')];
      break;
    case 'capture':
      actions = [action('saveNote')];
      break;
    case 'web':
      actions = [action('searchWeb')];
      break;
    default:
      actions = [action('open')];
      if (target.kind === 'address' || target.kind === 'link') actions.push(action('copyAddress'));
  }
  if (item.key && !source.incognito) actions.push(action(item.row.favorite ? 'removeFavorite' : 'addFavorite'), action('setShortName'));
  return actions;
}

function markdown(title: string, url: string) {
  const label = title.replace(/\s+/g, ' ').replace(/[\\[\]]/g, '\\$&');
  return '[' + label + '](<' + url.replace(/</g, '%3C').replace(/>/g, '%3E') + '>)';
}

async function openPage(source: chrome.tabs.Tab, path: string, parameters?: Record<string, string>, hash?: string) {
  const url = new URL(chrome.runtime.getURL(path));
  for (const [key, value] of Object.entries(parameters ?? {})) url.searchParams.set(key, value);
  if (hash) url.hash = hash;
  if (source.id !== undefined && isNewTabPage(source.url)) return chrome.tabs.update(source.id, { url: url.href });
  const tab = await createUncountedTab({ windowId: source.windowId, url: url.href, active: true });
  await chrome.windows.update(source.windowId, { focused: true });
  return tab;
}

const MANAGER = 'src/options/index.html';

/** The browser only opens its side panel during the user action, before the choice is checked. */
export function notePanelRequest(item: SearchCandidate, requested?: string): { entryId?: string } | undefined {
  if (item.target.kind === 'command' && item.target.id === 'brainDump' && (requested ?? 'run') === 'run') return {};
  if (item.target.kind === 'note' && (requested ?? 'showNote') === 'showNote') return { entryId: item.target.id };
}

async function openNote(source: chrome.tabs.Tab, panel?: Promise<void>, note?: BrainDumpEntry): Promise<ChoiceOutcome> {
  if (panel) {
    await panel;
    return { learn: true, ...(isNewTabPage(source.url) && { response: { type: 'opened' } }) };
  }
  const inManager = source.url?.split(/[?#]/, 1)[0] === chrome.runtime.getURL(MANAGER);
  if (inManager) await chrome.windows.update(source.windowId, { focused: true });
  const tab = inManager ? source : await openPage(source, MANAGER);
  if (tab?.id !== undefined) await requestManagerBrainDump(tab.id, { entryId: note?.id, requestedAt: Date.now() });
  return { learn: true };
}

async function openHttp(source: chrome.tabs.Tab, url: string, active: boolean, preferOpen = false) {
  if (active && source.id !== undefined && isNewTabPage(source.url)) {
    await chrome.tabs.update(source.id, { url });
    return;
  }
  if (preferOpen) {
    const tabs = await chrome.tabs.query({});
    const existing = tabs.filter(tab => isVisibleTab(tab, source) && httpAddress(tab.url) === url)
      .sort((a, b) => lastAccessed(b) - lastAccessed(a))[0];
    if (existing?.id !== undefined) {
      await chrome.tabs.update(existing.id, { active: true });
      await chrome.windows.update(existing.windowId, { focused: true });
      return;
    }
  }
  await chrome.tabs.create({ windowId: source.windowId, url, active });
  if (active) await chrome.windows.update(source.windowId, { focused: true });
}

async function suspend(tab: chrome.tabs.Tab, source: chrome.tabs.Tab) {
  const settings = await ADHDService.getSettings();
  const allowed = (current: chrome.tabs.Tab) => samePrivacy(current, source) && current.windowId === tab.windowId
    && canDiscardTab(current, settings.autoSuspend.whitelistDomains) && Boolean(httpAddress(current.url ?? ''));
  if (tab.id !== undefined && allowed(tab)) await AutoSuspendService.suspend(tab.id, allowed);
}

async function closeTabs(tabs: chrome.tabs.Tab[], source: chrome.tabs.Tab): Promise<ChoiceOutcome> {
  const undo = await closeWithUndo(tabs, source);
  return undo ? { response: { type: 'done', label: 'tabsClosed', undoUntil: undo.until }, undo: undo.token, refresh: true, learn: true }
    : done('nothingToClose');
}

async function runCommand(id: CommandId, source: chrome.tabs.Tab, product: QuickSearchProductActions,
  panel?: Promise<void>): Promise<ChoiceOutcome> {
  const tabId = source.id!;
  switch (id) {
    case 'saveAll':
      await product.saveAll(source.windowId);
      if (isNewTabPage(source.url)) return updated();
      break;
    case 'saveTab': await product.saveTab(source); break;
    case 'saveLeft': await product.saveLeft(source); break;
    case 'saveRight': await product.saveRight(source); break;
    case 'saveOthers': await product.saveOthers(source); break;
    case 'restoreLast': await product.restoreLast(source); await closeNewTab(source); break;
    case 'closeDuplicates': return closeTabs(await duplicateTabs(source), source);
    case 'suspendOthers': {
      const tabs = await chrome.tabs.query({ windowId: source.windowId });
      // The badge/content-script handshake can run concurrently for a small batch.
      const candidates = tabs.filter(tab => tab.id !== tabId && samePrivacy(tab, source) && canDiscardTab(tab));
      for (let i = 0; i < candidates.length; i += 8) {
        await Promise.allSettled(candidates.slice(i, i + 8).map(tab => suspend(tab, source)));
      }
      return updated();
    }
    case 'pinTab': case 'unpinTab': await chrome.tabs.update(tabId, { pinned: id === 'pinTab' }); return updated();
    case 'muteTab': case 'unmuteTab': await chrome.tabs.update(tabId, { muted: id === 'muteTab' }); return updated();
    case 'copyTabAddress': return clipboard(source.url!);
    case 'copyTabMarkdown': return clipboard(markdown(source.title || source.url!, source.url!));
    case 'startFocus': {
      const settings = normalizeFocusSettings(await Storage.get<FocusSettings>('focusSettings'));
      if (!FocusService.resolveBlockedDomains(settings).length && !FocusService.resolveBlockedPhrases(settings).length) {
        await openPage(source, MANAGER, undefined, 'settings');
        break;
      }
      if (!await hasFocusSiteAccess()) return { response: { type: 'done', label: 'focusAccess' } };
      if (!(await loadCommands(source)).includes('startFocus')) return failed;
      await Storage.atomicUpdate<FocusSettings>('focusSettings', current => normalizeFocusSettings({ ...current, enabled: true }));
      await FocusService.enable({ source: 'manual' });
      await FocusService.updateBadge();
      return updated();
    }
    case 'stopFocus': await FocusService.disable(); await FocusService.updateBadge(); return updated();
    case 'startPomodoro': await PomodoroService.start(); return updated();
    case 'pausePomodoro': await PomodoroService.pause(); return updated();
    case 'resumePomodoro': await PomodoroService.resume(); return updated();
    case 'stopPomodoro': await PomodoroService.stop(); return updated();
    case 'lightTheme': case 'darkTheme': case 'systemTheme':
      await ThemeManager.setStoredTheme(id.slice(0, -5) as Theme);
      if (isNewTabPage(source.url)) return updated();
      break;
    case 'manager': await openPage(source, MANAGER); break;
    case 'brainDump': return openNote(source, panel);
    case 'flow': await openPage(source, 'src/flow/index.html'); break;
    case 'archive': await openPage(source, MANAGER, { archive: '' }); break;
    case 'settings': await openPage(source, 'src/settings/index.html'); break;
    case 'searchSettings': await openPage(source, 'src/settings/index.html', undefined, 'quick-search'); break;
    case 'statistics': await openPage(source, MANAGER, undefined, id); break;
    case 'feeds': await openPage(source, 'src/feeds/index.html'); break;
    case 'newNote': return { response: { type: 'compose' } };
  }
  return { learn: true };
}

async function putArchiveInLibrary(id: string) {
  const archive = await ArchiveStorageService.getArchive(id);
  const group = publicArchiveGroup(archive);
  if (!group) return false;
  const result = await ArchiveService.restoreArchive({ archiveId: id, copyOnly: true });
  if (!result.success || !result.restoredGroup || result.restoredGroup.locked) return false;
  const restored = result.restoredGroup;
  let allowed = false;
  await Storage.atomicUpdate<TabGroup[]>('groups', current => {
    const groups = current ?? [];
    const existing = groups.find(item => item.id === restored.id);
    if (existing?.locked) return groups;
    allowed = true;
    if (!existing) return [...groups, restored];
    const known = new Set(existing.tabs.map(tab => tab.id));
    const missing = restored.tabs.filter(tab => !known.has(tab.id));
    if (!missing.length) return groups;
    return groups.map(item => item === existing ? { ...existing, tabs: [...existing.tabs, ...missing], modified: Date.now() } : item);
  }, [], { skipUnchanged: true, throwOnError: true });
  return allowed;
}

export async function performChoice(item: SearchCandidate, source: chrome.tabs.Tab, product: QuickSearchProductActions,
  shortcuts: ReadonlyMap<string, string>, requested?: string, value?: string, destination?: string,
  panel?: Promise<void>): Promise<ChoiceOutcome> {
  const live = await currentSource(source);
  if (!live) return failed;
  const target = item.target;
  const resolved = await resolveCandidate(item, live);
  if (!resolved) return failed;
  const actions = actionsFor(item, resolved, live, shortcuts);
  const id = requested ?? actions[0]?.id;
  const detached = target.kind === 'capture' && id === 'saveNoteWithoutPage';
  if (!detached && !actions.some(option => option.id === id)) return failed;
  const { tab, group, groups, note, url, title, text } = resolved;
  // The "remove from the list" setting applies here too, but it must not break a favourite or a short name.
  const inline = isNewTabPage(live.url);
  const keepSaved = Boolean(item.row.favorite || item.row.shortName);

  switch (id) {
    case 'run': return target.kind === 'command' ? runCommand(target.id, live, product, panel) : failed;
    case 'switchTab':
      if (!tab) return failed;
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      await closeNewTab(live);
      break;
    case 'copyAddress': return url ? clipboard(url) : failed;
    case 'copyMarkdown': return url ? clipboard(markdown(title || url, url)) : failed;
    case 'copyGroup': return group ? clipboard(group.tabs.map(entry => entry.url).join('\n')) : failed;
    case 'copyNote': return note ? clipboard(note.text) : failed;
    case 'copyResult': return text ? { response: { type: 'clipboard', text, number: true }, learn: true } : failed;
    case 'pin': case 'unpin':
      if (!tab) return failed;
      await chrome.tabs.update(tab.id, { pinned: id === 'pin' });
      return updated();
    case 'mute': case 'unmute':
      if (!tab) return failed;
      await chrome.tabs.update(tab.id, { muted: id === 'mute' });
      return updated();
    case 'suspend':
      if (!tab) return failed;
      await suspend(tab, live);
      return updated();
    case 'moveWindow':
      if (!tab) return failed;
      await createUncountedWindow({ tabId: tab.id, incognito: Boolean(live.incognito) });
      await closeNewTab(live);
      break;
    case 'closeTab': return tab ? closeTabs([tab], live) : failed;
    case 'save':
      if (tab) await product.saveTab(tab);
      else if (url) await product.saveLink(url, title || item.row.title || url, live.windowId);
      else return failed;
      if (inline) return updated();
      break;
    case 'saveGroup':
      if (!tab || !destination || !(await readGroups()).some(group => group.id === destination && !group.locked)) return failed;
      await product.saveToGroup(tab, destination);
      if (inline) return updated();
      break;
    case 'saveNoteWithoutPage':
    case 'saveNote':
      if (!text) return failed;
      if (detached || inline) await product.capture(text, live, true);
      else await product.capture(text, live);
      return { ...done('noteSaved'), refresh: true, learn: false };
    case 'searchWeb': {
      if (!text) return failed;
      if (inline) {
        await searchWithDefaultEngine(text, live.id!);
        break;
      }
      // Use a staging URL distinct from the browser's new tab page.
      const created = await chrome.tabs.create({ windowId: live.windowId, url: 'about:blank#bluetab-search' });
      if (created.id === undefined) return failed;
      try {
        await searchWithDefaultEngine(text, created.id);
      } catch (error) {
        await chrome.tabs.remove(created.id).catch(() => {});
        throw error;
      }
      await chrome.windows.update(live.windowId, { focused: true });
      break;
    }
    case 'showGroup':
      if (!group) return failed;
      await openPage(live, MANAGER, { group: group.id });
      void recordGroupActivity(group.id);
      break;
    case 'restoreGroup': {
      if (!group) return failed;
      const result = await restoreSavedGroup(group, { windowId: live.windowId, incognito: live.incognito,
        memoryNotice: false, keepSaved, supportedOnly: true });
      if (result.failures.length) return { response: { type: 'addresses', failures: result.failures, groupingFailed: result.groupingFailed } };
      if (result.groupingFailed) return { response: { type: 'groupingFailed' } };
      await closeNewTab(live);
      break;
    }
    case 'showNote': return openNote(live, panel, note);
    case 'showArchive':
      if (target.kind !== 'archive' && target.kind !== 'archivedTab') return failed;
      await openPage(live, MANAGER, { archive: target.kind === 'archive' ? target.id : target.archiveId });
      break;
    case 'restoreArchive':
      if (target.kind !== 'archive' || !await putArchiveInLibrary(target.id)) return failed;
      return { ...done('archiveRestored'), refresh: true };
    case 'openNotePage': case 'openBackground': case 'open': {
      if (target.kind === 'project') {
        await openPage(live, MANAGER, undefined, 'project=' + encodeURIComponent(target.id));
        break;
      }
      if (!url) return failed;
      const active = id !== 'openBackground';
      if (target.kind === 'saved' || target.kind === 'archivedTab') {
        if (!isSupportedSavedAddress(url)) return { response: { type: 'addresses', failures: [{ url, reason: 'address' }] } };
        const replaceTabId = inline && active ? live.id : undefined;
        const result = target.kind === 'saved' && groups
          ? await restoreSavedTabWithBehavior({ url, tabId: target.tabId, groupId: target.groupId, groups, active,
            windowId: live.windowId, memoryNotice: false, keepSaved, replaceTabId })
          : await tryOpenSavedAddress(url, () => replaceTabId === undefined
            ? chrome.tabs.create({ url, active, windowId: live.windowId })
            : chrome.tabs.update(replaceTabId, { url }));
        if (result.failure) return { response: { type: 'addresses', failures: [result.failure] } };
        if (active) await chrome.windows.update(live.windowId, { focused: true });
      } else {
        const address = httpAddress(url);
        if (!address) return failed;
        await openHttp(live, address, active, target.kind === 'address' && target.preferOpen);
      }
      if (!active) return { ...done('openedBackground'), refresh: target.kind === 'saved' && !keepSaved };
      break;
    }
    case 'addFavorite': case 'removeFavorite': case 'setShortName':
      if (!item.key || id === 'setShortName' && (value === undefined || value !== '' && !isQuickKeyword(value))) return failed;
      await updateQuickReference(item.key, title || item.row.title || item.row.label || '', id === 'setShortName'
        ? { shortName: value } : { favorite: id === 'addFavorite' });
      return { response: { type: 'done', label: 'updated' }, refresh: true };
    default: return failed;
  }
  return { learn: true };
}
