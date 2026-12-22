import { isSidePanelInManager, keepsSidePanelInManager, openBrowserBrainDump } from '@/services/brain-dump-focus';
import { IS_FIREFOX } from '@/platform/browser-target';
import { actionsFor, currentSource, notePanelRequest, performChoice, resolveCandidate, type QuickSearchProductActions } from './choices';
import { getLocaleTag, getResolvedLanguage } from '@/i18n';
import { EMPTY_ORDER, quickQueryKey, type SearchOrder } from './order';
import { readReference, type QuickSearchSettings } from './preferences';
import { QUERY_LIMIT, type SearchResponse } from './protocol';
import { isFilter, parseQuickQuery, type Filter } from './query';
import {
  getQuickSearchOrder, getQuickSearchSettings, hasQuickSearchPermission, pruneQuickReferences, pruneQuickSearchOrder, recordQuickSearchChoice,
} from './settings';
import {
  commandCandidates, linkCandidates, loadCommands, loadCoreRows, loadHistory, loadLateRows, missingReferences, queryCandidates, readGroups,
} from './sources';
import { getPendingUndo, notifyUndo, undoClose } from './tab-actions';
import { candidate, type SearchCandidate } from './targets';

interface QuickSearchSessionOptions {
  source: chrome.tabs.Tab;
  send: (message: SearchResponse) => void;
  active: () => boolean;
  close: () => void;
  busy: (choosing: boolean) => void;
  trackWork: (work: () => Promise<void>) => unknown;
  product: QuickSearchProductActions;
  inline?: boolean;
}

export function createQuickSearchSession({ source, send, active, close, busy, trackWork, product, inline = false }: QuickSearchSessionOptions) {
  const shortcuts = new Map<string, string>();
  const allowed = new Map<number, SearchCandidate>();
  const baseIds = new Set<number>();
  let queryIds: number[] = [];
  let historyIds: number[] = [];
  let groupDestinations = new Map<string, string>();
  let groupSource: number | undefined;
  let nextIndex = 0;
  let generation = 0;
  let queryGeneration = 0;
  let query: { text: string; filter?: Filter; revision: number } | undefined;
  let settings: QuickSearchSettings | undefined;
  let addressRepresentatives = new Map<string, SearchCandidate>();
  let order: SearchOrder = EMPTY_ORDER;
  let decimal: '.' | ',' = '.';
  let notesEnabled = false;
  let browserPanel = false;
  let pageOpensSidebar = false;
  let historyReady = false;
  let painted = inline;
  let fileAccessFailed = false;
  let lateStarted = false;
  let choosing = false;
  const pending = inline ? undefined : getPendingUndo(source);
  let undo = pending?.token;
  let core: Awaited<ReturnType<typeof loadCoreRows>> | undefined;
  let historyTimer: ReturnType<typeof setTimeout> | undefined;

  function register(candidates: SearchCandidate[], reuse?: Map<string, number>) {
    const references = new Map(settings?.references.map(item => [item.key, item]));
    const usage = new Map(order.rows.map(item => [item.key, item]));
    return candidates.map(item => {
      const key = source.incognito ? undefined : item.key;
      const index = reuse?.get(JSON.stringify(item.target)) ?? nextIndex++;
      const ref = key && (item.row.kind !== 'open' || addressRepresentatives.get(key) === item) && references.get(key);
      const recent = key && usage.get(key);
      const row = { ...item.row, index, ...(!key && { transient: true }),
        ...(pageOpensSidebar && notePanelRequest(item) && { sidebar: true }),
        ...(ref ? { favorite: ref.favorite, shortName: ref.shortName } : {}),
        ...(recent ? { usage: { count: recent.count, last: recent.last } } : {}),
      };
      allowed.set(index, { ...item, key, row });
      return row;
    });
  }

  function appendBase(candidates: SearchCandidate[], replace = false) {
    const rows = register(candidates);
    for (const row of rows) baseIds.add(row.index);
    send({ type: 'rows', rows, replace, shortcut: shortcuts.get('quick-search') ?? '' });
  }

  function sendQuery() {
    if (!query) return;
    const text = quickQueryKey(query.text);
    const key = order.queries.find(entry => entry.text === text)?.key;
    const lastIndex = key && [...queryIds, ...historyIds, ...baseIds].find(index => allowed.get(index)?.key === key);
    const rows = [...queryIds, ...historyIds].flatMap(index => allowed.get(index)?.row ?? []);
    send({ type: 'queryRows', rows, revision: query.revision, lastIndex: typeof lastIndex === 'number' ? lastIndex : undefined });
  }

  function updateQuery(keepCurrentTargets = false) {
    clearTimeout(historyTimer);
    const version = ++queryGeneration;
    const reuse = new Map<string, number>();
    for (const id of keepCurrentTargets ? queryIds : []) {
      const item = allowed.get(id);
      if (item) reuse.set(JSON.stringify(item.target), id);
    }
    for (const id of [...queryIds, ...historyIds]) allowed.delete(id);
    queryIds = [];
    historyIds = [];
    const current = query;
    if (!current) return;
    queryIds = register(queryCandidates(current.text, current.filter, settings, notesEnabled, decimal), reuse).map(row => row.index);
    const searchHistory = historyReady && settings?.history && (!current.filter || current.filter === 'history')
      && parseQuickQuery(current.text, current.filter).mode === 'search' && current.text.trim();
    // In the history filter the first answer must include the delayed history
    // results. Otherwise an immediate Enter sends the query to the web.
    if (!searchHistory || current.filter !== 'history') sendQuery();
    if (!searchHistory) return;
    historyTimer = setTimeout(() => {
      void trackWork(async () => {
        const results = await loadHistory(current.text.trim());
        if (!active() || version !== queryGeneration) return;
        historyIds = register(results).map(row => row.index);
        sendQuery();
      });
    }, 180);
  }

  async function loadLate(version: number) {
    if (!core || lateStarted || !painted || !active()) return;
    lateStarted = true;
    const initial = core;
    const live = await currentSource(source);
    if (!live || version !== generation || !active()) return;
    const ids = await loadCommands(live, initial.groups);
    if (version !== generation || !active()) return;
    notesEnabled = ids.includes('newNote');
    const commands = commandCandidates(ids);
    appendBase(commands);
    updateQuery(true);
    if (!settings || source.incognito) return;

    const currentSettings = settings;
    const [late, history, attachment] = await Promise.all([
      loadLateRows(currentSettings, notesEnabled),
      currentSettings.history && hasQuickSearchPermission('history'),
      notesEnabled ? product.noteAttachment?.(live) : undefined,
    ]);
    if (!active() || generation !== version) return;
    send({ type: 'sources', bookmarks: late.bookmarksLoaded, history, attachment });
    const candidates = [...late.rows];
    const dead = missingReferences(currentSettings, initial, late, order.rows.map(row => row.key));
    const openKeys = new Set(initial.rows.filter(item => item.row.kind === 'open').map(item => item.key));
    for (const ref of currentSettings.references) {
      const parts = readReference(ref.key);
      if (!parts) continue;
      const [kind, id] = parts;
      if (kind === 'address' && !openKeys.has(ref.key)) candidates.push(candidate(
        { kind: 'address', url: id, title: ref.title, preferOpen: true }, ref.title || id, id, 0, { url: id }, ref.key));
    }
    appendBase(candidates);
    historyReady = history;
    updateQuery(true);

    if (history) {
      const references = currentSettings.references.filter(ref => readReference(ref.key)?.[0] === 'history');
      const available: SearchCandidate[] = [];
      const missing: string[] = [];
      for (let i = 0; i < references.length; i += 8) {
        await Promise.all(references.slice(i, i + 8).map(async ref => {
          const [, url] = readReference(ref.key)!;
          const visits = await chrome.history.getVisits({ url }).catch(() => undefined);
          if (visits?.length) available.push(candidate({ kind: 'history', url }, ref.title || url, url, 0, { url }, ref.key));
          else if (visits) missing.push(ref.key);
        }));
        if (!active() || generation !== version) return;
      }
      if (await hasQuickSearchPermission('history') && active() && generation === version) {
        if (available.length) { appendBase(available); sendQuery(); }
        dead.push(...missing);
      }
    }
    if (!active() || generation !== version || !dead.length) return;
    const deadKeys = new Set(dead);
    if (currentSettings.references.some(ref => deadKeys.has(ref.key))) await pruneQuickReferences(dead);
    await pruneQuickSearchOrder(dead);
  }

  function refresh() {
    const version = ++generation;
    ++queryGeneration;
    clearTimeout(historyTimer);
    allowed.clear();
    baseIds.clear();
    core = undefined;
    notesEnabled = false;
    historyReady = false;
    lateStarted = false;
    void trackWork(async () => {
      try {
        const [initial, commands, prefs, learned, language, inManager, setInManager] = await Promise.all([
          loadCoreRows(source), chrome.commands.getAll(), source.incognito ? undefined : getQuickSearchSettings(),
          source.incognito ? EMPTY_ORDER : getQuickSearchOrder(), getResolvedLanguage(), isSidePanelInManager(source.windowId), keepsSidePanelInManager(),
        ]);
        if (!active() || generation !== version) return;
        for (const command of commands) if (command.name && command.shortcut) shortcuts.set(command.name, command.shortcut);
        core = initial;
        settings = prefs;
        order = learned;
        browserPanel = !inManager;
        pageOpensSidebar = IS_FIREFOX && inline && !setInManager;
        decimal = new Intl.NumberFormat(getLocaleTag(language)).format(1.5).includes(',') ? ',' : '.';
        // An ungrouped address may match several open tabs. Star only the most recently used copy.
        const representative = new Map<string, SearchCandidate>();
        for (const item of initial.rows) {
          if (!item.key || item.row.kind !== 'open') continue;
          const previous = representative.get(item.key);
          if (!previous || Number(item.row.current) > Number(previous.row.current) || (!previous.row.current && item.row.recent > previous.row.recent)) {
            representative.set(item.key, item);
          }
        }
        addressRepresentatives = representative;
        appendBase([...initial.rows, ...(settings ? linkCandidates(settings) : [])], true);
        updateQuery();
        await loadLate(version);
        if (inline && active() && generation === version) send({ type: 'settled' });
      } catch {
        send({ type: 'failed' });
      }
    });
  }

  function permissionRemoved() {
    if (!active() || source.incognito) return;
    refresh();
  }

  function showActions(index: number) {
    const item = allowed.get(index);
    if (!item || choosing) return;
    void trackWork(async () => {
      try {
        const live = await currentSource(source);
        const resolved = live && await resolveCandidate(item, live);
        if (!active() || allowed.get(index) !== item) return;
        if (!live || !resolved) send({ type: 'failed' });
        else send({ type: 'actions', index, actions: actionsFor(item, resolved, live, shortcuts) });
      } catch {
        send({ type: 'failed' });
      }
    });
  }

  async function choose(index: number, item: SearchCandidate, action?: string, value?: string, panel?: Promise<void>) {
    const priorQuery = query?.text ?? '';
    const destination = action && groupSource === index ? groupDestinations.get(action) : undefined;
    if (action === 'saveGroup' && !destination) {
      const live = await currentSource(source);
      if (!live || live.incognito || item.target.kind !== 'open' || !await resolveCandidate(item, live)) {
        send({ type: 'failed' });
        return;
      }
      groupSource = index;
      groupDestinations = new Map();
      const groups = (await readGroups()).filter(group => !group.locked);
      const actions = groups.map((group, position) => {
        const id = 'destination-' + index + '-' + position;
        groupDestinations.set(id, group.id);
        return { id, title: group.name };
      });
      send({ type: 'actions', index, actions, level: 'groups' });
      return;
    }
    const result = await performChoice(item, source, product, shortcuts, destination ? 'saveGroup' : action, value, destination, panel);
    if (result.learn && item.key && !source.incognito) {
      await recordQuickSearchChoice(item.key, priorQuery).catch(() => {});
    }
    if (result.undo) {
      undo = result.undo;
      if (!active()) notifyUndo(undo);
    }
    fileAccessFailed = result.response?.type === 'addresses' && result.response.failures.some(f => f.reason === 'fileAccess');
    if (result.response) send(result.response);
    else close();
    if (result.refresh && active()) refresh();
  }

  function receive(message: unknown) {
    if (!message || typeof message !== 'object' || !active()) return;
    const request = message as Record<string, unknown>;
    switch (request.type) {
      case 'close':
        close();
        break;
      case 'fileSettings':
        if (!fileAccessFailed || choosing) break;
        void trackWork(async () => {
          try {
            if (!await currentSource(source) || !active()) return;
            const url = 'chrome://extensions/?id=' + chrome.runtime.id;
            if (inline) await chrome.tabs.update(source.id!, { url });
            else await chrome.tabs.create({ url, windowId: source.windowId });
            await chrome.windows.update(source.windowId, { focused: true });
            close();
          } catch { send({ type: 'failed' }); }
        });
        break;
      case 'painted':
        if (painted) break;
        painted = true;
        if (pending) send({ type: 'done', label: 'tabsClosed', undoUntil: pending.until });
        void trackWork(() => loadLate(generation).catch(() => { send({ type: 'failed' }); }));
        break;
      case 'query':
        if (typeof request.text !== 'string' || typeof request.revision !== 'number'
            || !Number.isSafeInteger(request.revision) || (query && request.revision <= query.revision)
            || (request.filter !== undefined && !isFilter(request.filter))) break;
        query = { text: request.text.slice(0, QUERY_LIMIT), filter: isFilter(request.filter) ? request.filter : undefined,
          revision: request.revision };
        updateQuery();
        break;
      case 'actions':
        if (typeof request.index === 'number' && Number.isSafeInteger(request.index)) showActions(request.index);
        break;
      case 'choose': {
        if (choosing || inline && request.revision !== query?.revision || typeof request.index !== 'number' || !Number.isSafeInteger(request.index)) break;
        const index = request.index;
        const item = allowed.get(index);
        const action = typeof request.action === 'string' ? request.action : undefined;
        const value = typeof request.value === 'string' ? request.value.trim() : undefined;
        if (!item || (value !== undefined && (action !== 'setShortName' || value.length > 40))) {
          // The list may have been replaced since the view drew it; it waits for an answer.
          send({ type: 'failed' });
          break;
        }
        choosing = true;
        busy(true);
        const note = (browserPanel || pageOpensSidebar && request.sidebar === true) && !source.incognito ? notePanelRequest(item, action) : undefined;
        const panel = note && openBrowserBrainDump(source.windowId, note.entryId);
        void trackWork(async () => {
          try {
            await choose(index, item, action, value, panel);
          } catch {
            send({ type: 'failed' });
          } finally {
            choosing = false;
            busy(false);
          }
        });
        break;
      }
      case 'undo': {
        if (!undo || choosing) break;
        const token = undo;
        undo = undefined;
        void trackWork(async () => {
          const restored = await undoClose(token);
          send(restored ? { type: 'done', label: 'tabsRestored' } : { type: 'failed' });
          if (restored) refresh();
        });
        break;
      }
    }
  }

  return { receive, refresh, permissionRemoved, dispose: () => {
    clearTimeout(historyTimer);
    if (undo) notifyUndo(undo);
  } };
}
