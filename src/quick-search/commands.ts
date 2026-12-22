import type { FocusState, HardFocusState, PomodoroState } from '@/types/productivity';

export const COMMANDS = [
  'saveAll', 'saveTab', 'saveLeft', 'saveRight', 'saveOthers', 'restoreLast', 'closeDuplicates', 'suspendOthers',
  'pinTab', 'unpinTab', 'muteTab', 'unmuteTab', 'copyTabAddress', 'copyTabMarkdown',
  'startFocus', 'stopFocus', 'startPomodoro', 'pausePomodoro', 'resumePomodoro', 'stopPomodoro',
  'lightTheme', 'darkTheme', 'systemTheme', 'manager', 'brainDump', 'flow', 'archive', 'statistics', 'feeds', 'settings', 'searchSettings',
  'newNote',
] as const;

export type CommandId = typeof COMMANDS[number];

export const COMMAND_SHORTCUTS: Partial<Record<CommandId, string>> = {
  saveAll: 'save-all-tabs', saveTab: 'save-current-tab', restoreLast: 'restore-last-group', manager: 'open-manager',
};

const privateCommands: ReadonlySet<CommandId> = new Set([
  'closeDuplicates', 'suspendOthers', 'pinTab', 'unpinTab', 'muteTab', 'unmuteTab', 'copyTabAddress', 'copyTabMarkdown',
]);

const sourceTabCommands = new Set<CommandId>([
  'saveTab', 'saveLeft', 'saveRight', 'saveOthers', 'pinTab', 'unpinTab', 'muteTab', 'unmuteTab',
  'copyTabAddress', 'copyTabMarkdown',
]);

export function availableCommands({
  tab, focus, hardFocus, timer, notes, lastGroup, theme, inline,
}: {
  tab: chrome.tabs.Tab;
  focus?: Pick<FocusState, 'isActive' | 'source'>;
  hardFocus?: Pick<HardFocusState, 'isActive'>;
  timer?: Pick<PomodoroState, 'isActive' | 'isPaused' | 'mode'>;
  notes?: boolean;
  lastGroup?: boolean;
  theme?: string;
  inline?: boolean;
}): CommandId[] {
  return COMMANDS.filter(id => {
    if (inline && sourceTabCommands.has(id)) return false;
    if (tab.incognito && !privateCommands.has(id)) return false;
    const timerLocked = hardFocus?.isActive || (timer?.isActive && (timer.mode === 'flowtime' || timer.mode === 'flowtime-break'));
    switch (id) {
      case 'restoreLast': return lastGroup;
      case 'pinTab': return !tab.pinned;
      case 'unpinTab': return tab.pinned;
      case 'muteTab': return !tab.mutedInfo?.muted;
      case 'unmuteTab': return tab.mutedInfo?.muted;
      case 'copyTabAddress':
      case 'copyTabMarkdown': return Boolean(tab.url);
      case 'startFocus': return !focus?.isActive && !hardFocus?.isActive;
      case 'stopFocus': return focus?.isActive && (!focus.source || focus.source === 'manual') && !hardFocus?.isActive;
      case 'startPomodoro': return !timerLocked && !timer?.isActive;
      case 'pausePomodoro': return !timerLocked && timer?.isActive && !timer.isPaused;
      case 'resumePomodoro': return !timerLocked && timer?.isActive && timer.isPaused;
      case 'stopPomodoro': return !timerLocked && timer?.isActive;
      case 'brainDump':
      case 'newNote': return notes;
      case 'lightTheme': return theme !== 'light';
      case 'darkTheme': return theme !== 'dark';
      case 'systemTheme': return theme !== 'system';
      default: return true;
    }
  });
}
