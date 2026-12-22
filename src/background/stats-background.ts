import { consumeReplacementRemoval, replacingNewTab } from './replace-new-tab';
import { isNewTabPage } from '@/newtab/identity';
import { IS_FIREFOX } from '@/platform/browser-target';
import { rememberStatsIcon, STATS_ICONS_KEY } from '@/platform/stats-icon';
import { ALARM_NAMES } from '@/config/alarms';
import { STATS_MESSAGE, STATS_STORAGE_KEY, WRAPPED_SNAPSHOTS_KEY, setStatsCommandHandler, writeWrappedSnapshot, type StatsCommand } from '@/services/stats-service';
import { runningFocusIntervals } from '@/utils/stats-time';
import type { HardFocusState, PomodoroState } from '@/types/productivity';
import type { StatsState } from '@/types/stats';
import { StatsTracker, type ActiveTab } from './stats-tracker';

const JOURNAL_KEY = 'stats_journal';
const SESSION_KEY = 'stats_browser_session';
const CHECKPOINT = ALARM_NAMES.STATS_CHECKPOINT;
const IDLE_SECONDS = 60;

function activeTab(tab?: chrome.tabs.Tab): ActiveTab | undefined {
  if (!tab || tab.id === undefined || !tab.active || (IS_FIREFOX && tab.incognito)) return undefined;
  return {
    tabId: tab.id, windowId: tab.windowId, url: tab.url ?? tab.pendingUrl, audible: tab.audible,
    ...(IS_FIREFOX && { favicon: tab.favIconUrl }),
  };
}

async function focusedTab(): Promise<ActiveTab | undefined> {
  const window = await chrome.windows.getLastFocused({ populate: true });
  return window.focused ? activeTab(window.tabs?.find(tab => tab.active)) : undefined;
}

function report(error: unknown): void {
  console.warn('[Bluetab] Statistics tracking failed', error);
}

export function registerStatistics(): void {
  let scheduled: number | undefined;
  let scheduleKnown = false;
  const tracker = new StatsTracker({
    read: async () => (await chrome.storage.local.get(STATS_STORAGE_KEY))[STATS_STORAGE_KEY] as StatsState | undefined,
    write: (state, clear) => chrome.storage.local.set({
      [STATS_STORAGE_KEY]: state,
      ...(clear && { [WRAPPED_SNAPSHOTS_KEY]: [], ...(IS_FIREFOX && { [STATS_ICONS_KEY]: [] }) }),
    }),
    ...(IS_FIREFOX && { rememberIcon: rememberStatsIcon }),
    readSession: async () => (await chrome.storage.session.get(JOURNAL_KEY))[JOURNAL_KEY],
    writeSession: journal => chrome.storage.session.set({ [JOURNAL_KEY]: journal }),
    getCandidate: () => focusedTab().catch(() => undefined),
    getIdle: () => new Promise((resolve, reject) => {
      chrome.idle.queryState(IDLE_SECONDS, state => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(state);
      });
    }),
    async scheduleCheckpoint(when) {
      if (scheduleKnown && scheduled === when) return;
      const existing = await chrome.alarms.get(CHECKPOINT);
      if (when === undefined) {
        if (existing) await chrome.alarms.clear(CHECKPOINT);
      } else if (!existing || existing.scheduledTime !== when) {
        await chrome.alarms.create(CHECKPOINT, { when });
      }
      scheduled = when;
      scheduleKnown = true;
    },
  });

  // Browser startup can restore windows before the worker receives onStartup.
  // The first inventory for this browser session identifies the pre-existing tabs.
  const startupTabs = new Set<number>();
  function rememberStartupTabs(tabs: chrome.tabs.Tab[]): void {
    for (const { id } of tabs) {
      if (id !== undefined) startupTabs.add(id);
    }
  }
  const firstInventory = Promise.all([chrome.storage.session.get(SESSION_KEY), chrome.tabs.query({})])
    .then(async ([session, tabs]) => {
      if (session[SESSION_KEY]) return;
      rememberStartupTabs(tabs);
      await chrome.storage.session.set({ [SESSION_KEY]: true });
    }).catch(report);
  let startupInventory = firstInventory;

  // Restores and automatic tab opens run in this context. An onCreated event can arrive
  // before its API promise resolves, so it waits for in-flight restores and
  // compares tab IDs. A simultaneous manual open of the same URL still counts.
  const openingUncounted = new Set<Promise<unknown>>();
  const uncountedIds = new Set<number>();
  const pendingClassification = new Set<number>();
  async function excludeFromOpenedCount<T>(operation: () => Promise<T>, mark: (value: T) => void | Promise<void>): Promise<T> {
    const creation = Promise.resolve().then(operation).then(async value => {
      await mark(value);
      return value;
    });
    openingUncounted.add(creation);
    try {
      return await creation;
    } finally {
      openingUncounted.delete(creation);
    }
  }

  const mark = (id?: number) => {
    if (id !== undefined) uncountedIds.add(id);
  };

  async function handle(command: StatsCommand) {
    switch (command.action) {
      case 'read': return tracker.snapshot();
      case 'record': await tracker.record(command.event, command.at); break;
      case 'optOut': {
        const at = Date.now();
        const focus = command.value ? chrome.storage.local.get(['pomodoroState', 'hardFocusState']).then(({ pomodoroState, hardFocusState }) =>
          runningFocusIntervals(at, 0, pomodoroState as PomodoroState | undefined, hardFocusState as HardFocusState | undefined)
        ).catch(() => []) : undefined;
        await tracker.setOptOut(command.value, at, focus);
        break;
      }
      case 'clear': await tracker.clear(); break;
      case 'cacheWrapped':
        await tracker.saveDerivedData(command.snapshot.statisticsClearedAt, () => writeWrappedSnapshot(command.snapshot));
        break;
      case 'uncountedTab':
        return excludeFromOpenedCount(() => chrome.tabs.create(command.properties), tab => mark(tab.id));
      case 'uncountedWindow':
        return excludeFromOpenedCount(() => chrome.windows.create(command.properties), async window => {
          if (!window?.id) return;
          const tabs = window.tabs ?? await chrome.tabs.query({ windowId: window.id });
          tabs.forEach(tab => mark(tab.id));
        });
    }
    return undefined;
  }

  setStatsCommandHandler(handle);
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== STATS_MESSAGE || sender.id !== chrome.runtime.id
      || !sender.url?.startsWith(chrome.runtime.getURL(''))) return;
    void handle(message.command).then(
      value => respond({ type: STATS_MESSAGE, value }),
      error => respond({ type: STATS_MESSAGE, error: String(error) }),
    );
    return true;
  });

  function refresh(candidate?: Promise<ActiveTab | undefined>, idle?: chrome.idle.IdleState): Promise<void> {
    return tracker.refresh(Date.now(), idle, candidate?.catch(() => undefined)).catch(report);
  }

  chrome.idle.setDetectionInterval(IDLE_SECONDS);
  chrome.idle.onStateChanged.addListener(state => refresh(undefined, state));
  chrome.runtime.onStartup.addListener(() => {
    const startup = chrome.tabs.query({});
    startupInventory = Promise.all([firstInventory, startup]).then(([, tabs]) => rememberStartupTabs(tabs)).catch(report);
    refresh();
  });
  chrome.runtime.onSuspend?.addListener(() => { void tracker.flush().catch(report); });

  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name !== CHECKPOINT) return;
    scheduleKnown = false;
    void tracker.checkpoint().catch(report);
  });

  chrome.tabs.onCreated.addListener(tab => {
    const at = Date.now();
    const { id } = tab;
    const pending = [...openingUncounted];
    if (id !== undefined) pendingClassification.add(id);
    void (async () => {
      await startupInventory;
      await Promise.allSettled(pending);
      if (id !== undefined) {
        const restored = uncountedIds.delete(id);
        const existing = startupTabs.delete(id);
        if (restored || existing) return;
      }
      await tracker.record({ kind: 'tab', event: 'created' }, at);
    })().catch(report).finally(() => {
      if (id !== undefined) pendingClassification.delete(id);
    });
  });
  chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
    const at = Date.now();
    const tab = chrome.tabs.get(tabId);
    const replacing = replacingNewTab(windowId);
    void tab.then(({ url, pendingUrl, incognito }) =>
      (IS_FIREFOX && incognito || replacing && isNewTabPage(pendingUrl || url)) ? undefined : tracker.record({ kind: 'tab', event: 'activated', url: url ?? pendingUrl }, at)).catch(() => {});
    refresh(Promise.all([tab, chrome.windows.get(windowId)]).then(([current, window]) =>
      window.focused ? activeTab({ ...current, active: true }) : focusedTab()));
  });
  chrome.tabs.onUpdated.addListener((_tabId, changes, tab) => {
    const iconUpdated = IS_FIREFOX && (changes.favIconUrl !== undefined || changes.status === 'complete');
    if (!tab.active || (!iconUpdated && changes.url === undefined && changes.audible === undefined)) return;
    refresh(chrome.windows.get(tab.windowId).then(window =>
      window.focused ? activeTab({
        ...tab,
        url: changes.url ?? tab.url,
        audible: changes.audible ?? tab.audible,
        favIconUrl: changes.favIconUrl ?? (changes.url === undefined ? tab.favIconUrl : undefined),
      }) : focusedTab()));
  });
  chrome.tabs.onRemoved.addListener((tabId, info) => {
    if (!pendingClassification.has(tabId)) {
      startupTabs.delete(tabId);
      uncountedIds.delete(tabId);
    }
    if (!consumeReplacementRemoval(tabId)) void tracker.record({ kind: 'tab', event: 'removed' }).catch(report);
    refresh(focusedTab().then(tab => tab?.tabId === tabId || (info.isWindowClosing && tab?.windowId === info.windowId)
      ? undefined : tab));
  });
  chrome.tabs.onReplaced?.addListener(() => refresh());
  chrome.windows.onFocusChanged.addListener(windowId => {
    refresh(windowId === chrome.windows.WINDOW_ID_NONE
      ? Promise.resolve(undefined)
      : chrome.tabs.query({ windowId, active: true }).then(([tab]) => activeTab(tab)));
  });
  chrome.windows.onRemoved.addListener(windowId => {
    void refresh(focusedTab().then(tab => tab?.windowId === windowId ? undefined : tab)).then(async () => {
      if ((await chrome.windows.getAll()).length === 0) await tracker.flush();
    }).catch(report);
  });

  refresh();
}
