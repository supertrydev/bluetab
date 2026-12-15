import { ALARM_NAMES } from '@/config/alarms';
import { UPDATE_FROM_MANAGER, WAITING_UPDATE_KEY } from '@/config/config';
import { IS_FIREFOX } from '@/platform/browser-target';
import { createUncountedTab } from '@/services/stats-service';
import { HARD_FOCUS_STATE_KEY } from '@/services/focus-state';
import { ReminderService } from '@/services/reminder-service';
import { hasPendingSyncDeltas } from '@/services/sync-engine';
import type { FocusState, HardFocusState, PomodoroState } from '@/types/productivity';
import { hasUpdateWork, updateWorkStarted, waitForUpdateWork } from '@/utils/update-work';

const ATTEMPTED_KEY = 'automatic_update_attempts';
const REOPEN_KEY = 'extension_update_reopen_manager';
const MANAGER_PATH = 'src/options/index.html';
const REOPEN_TAB_URL = 'about:blank#bluetab-update';

type ReopenManager = { from: string; to: string; hash: string; windowId: number; blankTabId?: number };

async function getWaitingVersion(): Promise<string | undefined> {
  const stored = await chrome.storage.session.get(WAITING_UPDATE_KEY);
  return stored[WAITING_UPDATE_KEY];
}

function isUserIdle(): Promise<boolean> {
  return new Promise(resolve => chrome.idle.queryState(60, state => {
    resolve(!chrome.runtime.lastError && state === 'idle');
  }));
}

async function canReload(): Promise<boolean> {
  const runtime = chrome.runtime as typeof chrome.runtime & {
    getContexts?: (filter: object) => Promise<{ contextType: string }[]>;
  };
  if (hasUpdateWork() || hasPendingSyncDeltas() || !runtime.getContexts || !await isUserIdle()) return false;

  // An offscreen parser can stay open after its work completes. Ask about work, not existence.
  const contexts = await runtime.getContexts({});
  if (contexts.some(({ contextType }) => contextType !== 'BACKGROUND' && contextType !== 'OFFSCREEN_DOCUMENT')) return false;
  if (contexts.some(({ contextType }) => contextType === 'OFFSCREEN_DOCUMENT') &&
      await chrome.runtime.sendMessage({ type: 'OFFSCREEN_UPDATE_BUSY' }) !== false) return false;

  const [state, tabs] = await Promise.all([
    chrome.storage.local.get(['pomodoroState', 'focusState', HARD_FOCUS_STATE_KEY]), chrome.tabs.query({}),
  ]);
  const timer = state.pomodoroState as PomodoroState | undefined;
  const focus = state.focusState as FocusState | undefined;
  const hardFocus = state[HARD_FOCUS_STATE_KEY] as HardFocusState | undefined;
  if (timer?.isActive || timer?.isPaused || focus?.isActive || hardFocus?.isActive) return false;
  // Also catch discarded extension tabs and drafts in web pages, which have no extension context.
  const extensionOrigin = chrome.runtime.getURL('');
  if (tabs.some(tab => [tab.url, tab.pendingUrl].some(url => url?.startsWith(extensionOrigin)))) return false;
  const drafts = await Promise.all(tabs.map(tab => {
    if (tab.id === undefined || tab.discarded || !/^(https?|file):/.test(tab.url ?? '')) return false;
    return chrome.tabs.sendMessage(tab.id, { type: 'BRAIN_DUMP_UPDATE_BUSY' }, { frameId: 0 }).catch(() => false);
  }));
  return !drafts.includes(true) && await isUserIdle() &&
    !hasUpdateWork() && !hasPendingSyncDeltas();
}

export function registerExtensionUpdates(): void {
  if (IS_FIREFOX) return;

  let queue = Promise.resolve();
  let reloading = false;
  let waitingForWork = false;
  function enqueue(run: () => Promise<void>): Promise<void> {
    queue = queue.then(run).catch(error => console.warn('[Bluetab] Extension update failed:', error));
    return queue;
  }

  async function retry(apply: boolean): Promise<void> {
    const version = await getWaitingVersion();
    if (!version) {
      await chrome.alarms.clear(ALARM_NAMES.EXTENSION_UPDATE);
      return;
    }
    if (!await chrome.alarms.get(ALARM_NAMES.EXTENSION_UPDATE)) {
      await chrome.alarms.create(ALARM_NAMES.EXTENSION_UPDATE, { periodInMinutes: 5 });
    }
    if (!apply || reloading || version === chrome.runtime.getManifest().version) return;
    const stored = await chrome.storage.local.get(ATTEMPTED_KEY);
    const attempted: string[] = stored[ATTEMPTED_KEY] ?? [];
    if (attempted.includes(version)) return;
    if (hasUpdateWork()) {
      // An alarm can wake a worker that is still initializing sync and replay.
      if (!waitingForWork) {
        waitingForWork = true;
        void waitForUpdateWork().then(() => {
          waitingForWork = false;
          return enqueue(() => retry(true));
        });
      }
      return;
    }
    if (!await canReload()) return;

    const workStarted = updateWorkStarted();
    await ReminderService.saveAlarmsForUpdate();
    await chrome.storage.local.set({ [ATTEMPTED_KEY]: [...attempted, version] });
    // Storage yields to other handlers, including reminders firing since the snapshot.
    const stillSafe = await canReload().catch(() => false);
    if (!stillSafe || workStarted !== updateWorkStarted()) {
      await chrome.storage.local.set({ [ATTEMPTED_KEY]: attempted });
      await ReminderService.clearUpdateAlarmSnapshot();
      return;
    }
    chrome.runtime.reload();
  }

  chrome.runtime.onUpdateAvailable.addListener(({ version }) => enqueue(async () => {
    if (version === chrome.runtime.getManifest().version) return;
    await chrome.storage.session.set({ [WAITING_UPDATE_KEY]: version });
    await retry(true);
  }));
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === ALARM_NAMES.EXTENSION_UPDATE) return enqueue(() => retry(true));
  });

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    const windowId = sender.tab?.windowId;
    if (message?.type !== UPDATE_FROM_MANAGER || !sender.url || windowId === undefined) return;
    const url = new URL(sender.url);
    const manager = new URL(chrome.runtime.getURL(MANAGER_PATH));
    if (url.protocol !== manager.protocol || url.host !== manager.host || url.pathname !== manager.pathname) return;
    void enqueue(async () => {
      const to = await getWaitingVersion();
      const from = chrome.runtime.getManifest().version;
      if (!to || to === from || reloading) return;
      const hash = typeof message.hash === 'string' && message.hash.startsWith('#') ? message.hash : '';
      const reopen: ReopenManager = { from, to, hash, windowId };
      const tabs = await chrome.tabs.query({ windowId });
      const extensionOrigin = chrome.runtime.getURL('');
      if (tabs.every(tab => (tab.pendingUrl ?? tab.url)?.startsWith(extensionOrigin))) {
        // Keep the window alive if reload will close all its tabs.
        const blank = await createUncountedTab({ url: REOPEN_TAB_URL, windowId, active: false });
        reopen.blankTabId = blank.id;
      }
      await ReminderService.saveAlarmsForUpdate();
      await chrome.storage.local.set({ [REOPEN_KEY]: reopen });
      reloading = true;
      chrome.runtime.reload();
    }).then(() => respond(false));
    return true;
  });

  let startingBrowser = false;
  chrome.runtime.onStartup.addListener(() => {
    startingBrowser = true;
    return enqueue(async () => { await chrome.storage.local.remove(REOPEN_KEY); });
  });
  chrome.runtime.onInstalled.addListener(details => enqueue(async () => {
    const stored = await chrome.storage.local.get(REOPEN_KEY);
    const reopen: ReopenManager | undefined = stored[REOPEN_KEY];
    if (!reopen) return;
    await chrome.storage.local.remove(REOPEN_KEY);
    if (startingBrowser || details.reason !== 'update' || details.previousVersion !== reopen.from ||
        chrome.runtime.getManifest().version !== reopen.to) return;
    // A restored browser window has a new Chromium session ID.
    const window = await chrome.windows.get(reopen.windowId).catch(() => null);
    if (!window || startingBrowser) return;
    const url = chrome.runtime.getURL(MANAGER_PATH) + reopen.hash;
    if (reopen.blankTabId !== undefined) {
      const blank = await chrome.tabs.get(reopen.blankTabId).catch(() => null);
      if (blank?.windowId === reopen.windowId && (blank.pendingUrl ?? blank.url) === REOPEN_TAB_URL) {
        await chrome.tabs.update(reopen.blankTabId, { url, active: true });
        return;
      }
    }
    await createUncountedTab({ url, windowId: reopen.windowId });
  }));

  void enqueue(() => retry(false));
}
