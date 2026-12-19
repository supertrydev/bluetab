import { createUncountedTab } from '@/services/stats-service';
import { restoreSavedTabWithBehavior } from '@/services/saved-tab-actions';
import { restoreSavedGroup } from '@/services/restore-saved-group';
import { isBrowserNewTabUrl, RESTRICTED_STORE_HOSTS } from '@/platform/extension-platform';
import type { Project, TabGroup, Tag } from '@/types/models';
import { GROUP_ACTIVITY_KEY, recordGroupActivity, type GroupActivityMap } from '@/utils/group-activity';
import { getGroupSearchMetadata } from '@/utils/group-search';
import { Storage } from '@/utils/storage';
import { mountQuickSearch } from './overlay';
import {
  QUICK_SEARCH_HOST, QUICK_SEARCH_OPEN, QUICK_SEARCH_PAGE, QUICK_SEARCH_VIEW, type SearchResponse, type SearchRow,
} from './protocol';

interface Opening {
  source: chrome.tabs.Tab;
  token: string;
  popupWindowId?: number;
  host?: chrome.runtime.Port;
  view?: chrome.runtime.Port;
  choosing?: boolean;
  ready: () => void;
}

function quickSearchUrls() {
  return {
    web: chrome.runtime.getURL(QUICK_SEARCH_PAGE),
    extension: new URL(QUICK_SEARCH_PAGE, chrome.runtime.getURL('/')).href,
  };
}

let opening: Opening | undefined;

function closeQuickSearch(target: Opening) {
  if (opening !== target) return;
  opening = undefined;
  target.ready();
  target.host?.disconnect();
  target.view?.disconnect();
  if (target.popupWindowId !== undefined) void chrome.windows.remove(target.popupWindowId).catch(() => {});
}

function canInject(url: string | undefined) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) && !RESTRICTED_STORE_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

export async function toggleQuickSearch(tab?: chrome.tabs.Tab, popupOnly = false) {
  if (opening) {
    closeQuickSearch(opening);
    return;
  }
  const source = tab ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (opening || source?.id === undefined) return;

  let ready = () => {};
  const connected = new Promise<void>(resolve => { ready = resolve; });
  const target: Opening = { source, token: crypto.randomUUID(), ready };
  opening = target;
  try {
    if (!popupOnly && canInject(source.url)) {
      const attached = await chrome.scripting.executeScript({
        target: { tabId: source.id },
        func: mountQuickSearch,
        args: [
          quickSearchUrls().web + '#' + target.token,
          chrome.i18n.getMessage('commandQuickSearch'),
          QUICK_SEARCH_HOST + target.token,
        ],
      }).then(results => results[0]?.result).catch(() => false);

      if (attached && opening === target && !target.view) {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([connected, new Promise<void>(resolve => { timeout = setTimeout(resolve, 900); })]);
        clearTimeout(timeout);
      }
      if (opening !== target || target.view) return;
      const host = target.host;
      target.host = undefined;
      host?.disconnect();
      // Any iframe still loading has lost its original credential.
      target.token = crypto.randomUUID();
    }

    const parent = await chrome.windows.get(source.windowId);
    if (opening !== target) return;
    const width = Math.min(618, parent.width ?? 618);
    const height = Math.min(450, parent.height ?? 450);
    const popup = await chrome.windows.create({
      type: 'popup', focused: true, incognito: Boolean(source.incognito),
      url: 'about:blank', width, height,
      ...(parent.left !== undefined && { left: parent.left + Math.round(((parent.width ?? width) - width) / 2) }),
      ...(parent.top !== undefined && { top: parent.top + Math.round(((parent.height ?? height) - height) / 2) }),
    });
    if (opening !== target || popup.id === undefined) {
      if (popup.id !== undefined) await chrome.windows.remove(popup.id);
      closeQuickSearch(target);
      return;
    }
    target.popupWindowId = popup.id;
    const popupTab = popup.tabs?.[0] ?? (await chrome.tabs.query({ windowId: popup.id }))[0];
    if (popupTab?.id === undefined) throw new Error('Quick Search popup has no tab');
    await chrome.tabs.update(popupTab.id, { url: quickSearchUrls().extension + '#' + target.token });
    setTimeout(() => { if (!target.view) closeQuickSearch(target); }, 5000);
  } catch {
    closeQuickSearch(target);
  }
}

async function loadSearchRows(source: chrome.tabs.Tab): Promise<SearchRow[]> {
  const [tabs, groups, tags, projects, activity] = await Promise.all([
    chrome.tabs.query({}),
    Storage.get<TabGroup[]>('groups', { throwOnError: true }),
    Storage.get<Tag[]>('tags'),
    Storage.get<Project[]>('projects'),
    Storage.get<GroupActivityMap>(GROUP_ACTIVITY_KEY),
  ]);
  const searchPages = new Set(Object.values(quickSearchUrls()));
  const open = tabs.flatMap((tab): SearchRow[] => {
    if (tab.id === undefined || !tab.url || Boolean(tab.incognito) !== Boolean(source.incognito)
      || tab.url === 'about:blank' || isBrowserNewTabUrl(tab.url) || searchPages.has(tab.url.split('#')[0])) return [];
    return [{
      kind: 'open', tabId: tab.id, title: tab.title || tab.url, detail: tab.url, url: tab.url,
      favicon: tab.favIconUrl, recent: (tab as chrome.tabs.Tab & { lastAccessed?: number }).lastAccessed ?? 0,
      current: tab.id === source.id,
    }];
  });
  const tagNames = new Map(tags?.map(tag => [tag.id, tag.name]));
  const projectNames = new Map(projects?.map(project => [project.id, project.name]));
  return [
    ...open,
    ...(groups ?? []).flatMap((group): SearchRow[] => [{
      kind: 'group', groupId: group.id, title: group.name, detail: projectNames.get(group.projectId ?? '') ?? '',
      extra: getGroupSearchMetadata(group, tagNames).join(' '), recent: Math.max(activity?.[group.id] ?? 0, group.modified ?? group.created),
    }, ...(!group.locked ? group.tabs.map((tab): SearchRow => ({
      kind: 'saved', groupId: group.id, savedId: tab.id, title: tab.title || tab.url, detail: group.name,
      url: tab.url, favicon: tab.favicon, recent: tab.timestamp,
    })) : [])]),
    ...(projects ?? []).map((project): SearchRow => ({
      kind: 'project', projectId: project.id, title: project.name, detail: '', recent: project.modified,
    })),
  ];
}

async function choose(row: SearchRow, restoreGroup: boolean, source: chrome.tabs.Tab): Promise<SearchResponse | undefined> {
  if (row.kind === 'open' && row.tabId !== undefined) {
    const tab = await chrome.tabs.get(row.tabId);
    if (Boolean(tab.incognito) !== Boolean(source.incognito)) return { type: 'failed' };
    await chrome.tabs.update(row.tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return;
  }

  const groups = row.groupId ? await Storage.get<TabGroup[]>('groups', { throwOnError: true }) ?? [] : [];
  const group = groups.find(candidate => candidate.id === row.groupId);
  if (row.kind === 'saved' && group && !group.locked) {
    const tab = group.tabs.find(candidate => candidate.id === row.savedId);
    if (tab) {
      const result = await restoreSavedTabWithBehavior({
        url: tab.url, tabId: tab.id, groupId: group.id, groups, windowId: source.windowId, memoryNotice: false,
      });
      if (result.failure) return { type: 'addresses', failures: [result.failure] };
      await chrome.windows.update(source.windowId, { focused: true });
      return;
    }
  }
  if (row.kind === 'group' && restoreGroup && group && !group.locked) {
    const result = await restoreSavedGroup(group, {
      windowId: source.windowId, incognito: source.incognito, memoryNotice: false,
    });
    if (result.failures.length) return { type: 'addresses', failures: result.failures, groupingFailed: result.groupingFailed };
    if (result.groupingFailed) return { type: 'groupingFailed' };
    return;
  }
  if ((row.kind === 'group' && group && !restoreGroup) || row.kind === 'project') {
    const url = new URL(chrome.runtime.getURL('src/options/index.html'));
    if (group) {
      url.searchParams.set('group', group.id);
      void recordGroupActivity(group.id);
    }
    if (row.projectId) url.hash = 'project=' + encodeURIComponent(row.projectId);
    await createUncountedTab({ windowId: source.windowId, url: url.href, active: true });
    await chrome.windows.update(source.windowId, { focused: true });
    return;
  }
  return { type: 'failed' };
}

export function registerQuickSearch(trackWork: (work: () => Promise<void>) => unknown) {
  chrome.runtime.onMessage.addListener((message, sender) => {
    // Help opens from its own top-level extension page.
    if (message?.action !== QUICK_SEARCH_OPEN || sender.id !== chrome.runtime.id || sender.frameId !== 0
      || sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('src/options/index.html')) return false;
    void trackWork(() => toggleQuickSearch(sender.tab, true));
    return false;
  });

  chrome.windows.onRemoved.addListener(windowId => {
    if (opening?.popupWindowId === windowId) closeQuickSearch(opening);
  });
  chrome.windows.onFocusChanged.addListener(windowId => {
    const target = opening;
    if (target?.view && target.popupWindowId !== undefined && target.popupWindowId !== windowId && !target.choosing) {
      closeQuickSearch(target);
    }
  });

  chrome.runtime.onConnect.addListener(port => {
    const target = opening;
    const sender = port.sender;
    if (!port.name.startsWith(QUICK_SEARCH_HOST) && !port.name.startsWith(QUICK_SEARCH_VIEW)) return;
    if (!target || sender?.id !== chrome.runtime.id) {
      port.disconnect();
      return;
    }

    if (port.name === QUICK_SEARCH_HOST + target.token && !target.host && target.popupWindowId === undefined
      && sender.tab?.id === target.source.id && sender.frameId === 0) {
      target.host = port;
      port.onDisconnect.addListener(() => {
        if (target.host === port) closeQuickSearch(target);
      });
      return;
    }

    const popup = target.popupWindowId !== undefined;
    const viewUrl = sender.url?.split('#')[0];
    const urls = quickSearchUrls();
    if (port.name !== QUICK_SEARCH_VIEW + target.token || target.view
      || (viewUrl !== urls.web && viewUrl !== urls.extension)
      || (popup ? sender.tab?.windowId !== target.popupWindowId || sender.frameId !== 0
        : !target.host || sender.tab?.id !== target.source.id || !sender.frameId)) {
      port.disconnect();
      return;
    }

    target.view = port;
    target.ready();
    port.onDisconnect.addListener(() => closeQuickSearch(target));
    const send = (message: SearchResponse) => {
      if (opening === target) port.postMessage(message);
    };
    send({ type: 'ready', sourceWindowId: target.source.windowId });
    let rows: SearchRow[] = [];
    void trackWork(async () => {
      try {
        const [loaded, commands] = await Promise.all([loadSearchRows(target.source), chrome.commands.getAll()]);
        rows = loaded;
        send({ type: 'rows', rows, shortcut: commands.find(command => command.name === 'quick-search')?.shortcut ?? '' });
      } catch {
        send({ type: 'failed' });
      }
    });

    port.onMessage.addListener(message => {
      if (message?.type === 'close') {
        closeQuickSearch(target);
      } else if (message?.type === 'choose' && Number.isInteger(message.index) && rows[message.index] && !target.choosing && opening === target) {
        target.choosing = true;
        void trackWork(async () => {
          try {
            const response = await choose(rows[message.index], message.restoreGroup === true, target.source);
            if (response) send(response);
            else closeQuickSearch(target);
          } catch {
            send({ type: 'failed' });
          } finally {
            target.choosing = false;
          }
        });
      }
    });
  });
}
