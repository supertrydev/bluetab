import type { Settings, TabGroup } from '@/types/models';
import type { NewTabBackground } from '@/config/new-tab';
import { BRAIN_DUMP_PREFS_KEY } from '@/services/brain-dump-keys';
import type { BrainDumpPrefs } from '@/types/adhd';
import type { PomodoroState, Reminder } from '@/types/productivity';
import { GROUP_ACTIVITY_KEY, type GroupActivityMap } from '@/utils/group-recency';

type NewTabSettings = Pick<Settings, 'customNewTabEnabled' | 'theme' | 'language' | 'timeFormat' | 'newTabHome'>;
export interface HomeData {
  settings?: NewTabSettings;
  groups?: TabGroup[];
  [GROUP_ACTIVITY_KEY]?: GroupActivityMap;
  [BRAIN_DUMP_PREFS_KEY]?: BrainDumpPrefs;
  reminders?: Reminder[];
  pomodoroState?: PomodoroState;
}

const HOME_KEYS = ['settings', 'groups', GROUP_ACTIVITY_KEY, BRAIN_DUMP_PREFS_KEY, 'reminders', 'pomodoroState'] as const;

export function watchHome(update: (data: HomeData) => void): () => void {
  let data: HomeData = {};
  let disposed = false;
  const changed = new Set<string>();
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local') return;
    const updates = HOME_KEYS.filter(key => key in changes);
    if (!updates.length) return;
    for (const key of updates) changed.add(key);
    data = { ...data, ...Object.fromEntries(updates.map(key => [key, changes[key].newValue])) };
    if (loaded) update(data);
  };
  let loaded = false;
  chrome.storage.onChanged.addListener(listener);
  void chrome.storage.local.get([...HOME_KEYS]).catch(() => ({})).then(initial => {
    if (disposed) return;
    data = { ...Object.fromEntries(Object.entries(initial).filter(([key]) => !changed.has(key))), ...data };
    loaded = true;
    update(data);
  });
  return () => {
    disposed = true;
    chrome.storage.onChanged.removeListener(listener);
  };
}

export async function getLocalStorageValue<T>(key: string): Promise<T | null> {
  try {
    const result = await chrome.storage.local.get(key) as Record<string, T | undefined>;
    return result[key] ?? null;
  } catch {
    return null;
  }
}

/** Read by scripts/newtab-start.js, so the next new tab starts in the right colours. */
export const NEW_TAB_LOOK_KEY = 'bluetab-new-tab-look';

export function applyNewTabLook(theme: Settings['theme'], background: NewTabBackground): void {
  const dark = theme === 'dark' || (theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.dataset.newTabBackground = background;
  try {
    localStorage.setItem(NEW_TAB_LOOK_KEY, JSON.stringify({ theme, background }));
  } catch {
    // Only the first frame of the next new tab depends on it.
  }
}
