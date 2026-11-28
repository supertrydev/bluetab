import { Storage } from '@/utils/storage';
import { addLocalDays, toLocalDateKey } from '@/utils/local-date';
import { focusMs, sumSites } from '@/utils/stats-time';
import type { DailyStats, StatsEvent, StatsState } from '@/types/stats';
import type { WrappedSnapshot } from '@/types/wrapped';

export const STATS_STORAGE_KEY = 'stats_state';
export const STATS_MESSAGE = 'bluetab:statistics';
export const WRAPPED_SNAPSHOTS_KEY = 'wrapped_snapshots';

export type StatsCommand =
  | { action: 'read' }
  | { action: 'record'; event: StatsEvent; at: number }
  | { action: 'optOut'; value: boolean }
  | { action: 'clear' }
  | { action: 'cacheWrapped'; snapshot: WrappedSnapshot }
  | { action: 'uncountedTab'; properties: chrome.tabs.CreateProperties }
  | { action: 'uncountedWindow'; properties: chrome.windows.CreateData };
type CommandResult = chrome.tabs.Tab | chrome.windows.Window | StatsState | undefined;

let backgroundHandler: ((command: StatsCommand) => Promise<CommandResult>) | undefined;

export function setStatsCommandHandler(handler: NonNullable<typeof backgroundHandler>): void {
  backgroundHandler = handler;
}

async function dispatch(command: StatsCommand): Promise<{ value?: CommandResult } | undefined> {
  if (backgroundHandler) return { value: await backgroundHandler(command) };
  const response = await chrome.runtime.sendMessage({ type: STATS_MESSAGE, command });
  if (response?.type !== STATS_MESSAGE) return undefined;
  if (response.error) throw new Error(response.error);
  return response;
}

function record(event: StatsEvent): Promise<void> {
  return dispatch({ action: 'record', event, at: Date.now() }).then(
    () => {},
    error => console.warn('[Bluetab] Statistics recording failed', error),
  );
}

export async function createUncountedTab(properties: chrome.tabs.CreateProperties): Promise<chrome.tabs.Tab> {
  // A background call needs the UI's current window explicitly.
  if (!backgroundHandler && properties.windowId === undefined && chrome.windows?.getCurrent) {
    const window = await chrome.windows.getCurrent();
    properties = { ...properties, windowId: window.id };
  }
  const result = await dispatch({ action: 'uncountedTab', properties });
  return result ? result.value as chrome.tabs.Tab : chrome.tabs.create(properties);
}

export async function createUncountedWindow(properties: chrome.windows.CreateData): Promise<chrome.windows.Window> {
  const result = await dispatch({ action: 'uncountedWindow', properties });
  const window = result ? result.value as chrome.windows.Window | undefined : await chrome.windows.create(properties);
  if (window?.id === undefined) throw new Error('Restored window is unavailable');
  return window;
}

export async function writeWrappedSnapshot(snapshot: WrappedSnapshot): Promise<void> {
  const existing = (await Storage.get<WrappedSnapshot[]>(WRAPPED_SNAPSHOTS_KEY)) ?? [];
  const updated = [...existing.filter(entry => entry.year !== snapshot.year), snapshot].slice(-5);
  await Storage.set(WRAPPED_SNAPSHOTS_KEY, updated);
}

export async function cacheWrappedSnapshot(snapshot: WrappedSnapshot): Promise<void> {
  const result = await dispatch({ action: 'cacheWrapped', snapshot });
  if (!result) await writeWrappedSnapshot(snapshot);
}

export class StatsService {
  static recordGroupSaved(count = 1): Promise<void> {
    return record({ kind: 'group', count });
  }

  static recordFocusInterval(start: number, end = Date.now()): Promise<void> {
    return record({ kind: 'focus', start, end });
  }

  static recordSession(mode: 'pomodoro' | 'flowtime'): Promise<void> {
    return record({ kind: 'session', mode });
  }

  static async getState(): Promise<StatsState> {
    const snapshot = await dispatch({ action: 'read' }).catch(() => undefined);
    return (snapshot?.value as StatsState | undefined) ?? (await Storage.get<StatsState>(STATS_STORAGE_KEY))
      ?? { daily: [], optOut: false, baselineComputed: false };
  }

  static async getDailyStats(days: number): Promise<DailyStats[]> {
    if (days < 1) return [];
    const now = Date.now();
    const cutoff = toLocalDateKey(addLocalDays(now, 1 - days));
    const today = toLocalDateKey(now);
    return (await this.getState()).daily.filter(day => day.date >= cutoff && day.date <= today);
  }

  static async getAggregateStats(days: number) {
    const entries = await this.getDailyStats(days);
    return {
      totalCreated: entries.reduce((sum, day) => sum + day.tabsCreated, 0),
      totalRemoved: entries.reduce((sum, day) => sum + day.tabsRemoved, 0),
      totalActivated: entries.reduce((sum, day) => sum + day.tabsActivated, 0),
      totalGroupsSaved: entries.reduce((sum, day) => sum + day.groupsSaved, 0),
      totalActiveMs: entries.reduce((sum, day) => sum + (day.activeMs ?? 0), 0),
      totalFocusMs: entries.reduce((sum, day) => sum + focusMs(day), 0),
      topSites: sumSites(entries).slice(0, 10),
    };
  }

  static async isOptedOut(): Promise<boolean> {
    return (await this.getState()).optOut;
  }

  static async setOptOut(value: boolean): Promise<void> {
    await dispatch({ action: 'optOut', value });
  }

  static async clear(): Promise<void> {
    await dispatch({ action: 'clear' });
  }
}
