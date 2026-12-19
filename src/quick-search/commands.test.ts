import { availableCommands } from './commands';

const tab = { id: 1, windowId: 1, url: 'https://tab.test/', pinned: true, mutedInfo: { muted: false } } as chrome.tabs.Tab;

it('shows the applicable side of each toggle', () => {
  const ids = availableCommands({ tab, focus: { isActive: true, source: 'manual' },
    timer: { isActive: true, isPaused: true }, theme: 'dark' });
  expect(ids).toEqual(expect.arrayContaining(['unpinTab', 'muteTab', 'stopFocus', 'resumePomodoro', 'stopPomodoro', 'lightTheme']));
  for (const id of ['pinTab', 'unmuteTab', 'startFocus', 'startPomodoro', 'pausePomodoro', 'darkTheme']) expect(ids).not.toContain(id);
});

it('protects managed Focus, Hard Focus and a running Flowtime timer', () => {
  const focus = { isActive: true, source: 'pomodoro' } as const;
  expect(availableCommands({ tab, focus })).not.toContain('stopFocus');
  const locked = availableCommands({ tab, focus, hardFocus: { isActive: true }, timer: { isActive: true, isPaused: false } });
  for (const id of ['stopFocus', 'startFocus', 'stopPomodoro', 'pausePomodoro']) expect(locked).not.toContain(id);
  expect(availableCommands({ tab, timer: { isActive: true, isPaused: false, mode: 'flowtime-break' } })).not.toContain('stopPomodoro');
});

it('limits private commands to live tab actions', () => {
  expect(availableCommands({ tab: { ...tab, incognito: true } })).toEqual([
    'closeDuplicates', 'suspendOthers', 'unpinTab', 'muteTab', 'copyTabAddress', 'copyTabMarkdown',
  ]);
});
