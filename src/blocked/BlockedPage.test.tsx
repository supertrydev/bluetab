/** @jest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18n } from '@/i18n';
import type { HardFocusState, PomodoroState } from '@/types/productivity';
import BlockedPage from './BlockedPage';

describe('BlockedPage End Focus confirmation', () => {
  const now = 1_000_000;
  const hardFocusState: HardFocusState = { isActive: true, activatedAt: now, domainMode: false };
  const runningPomodoro: PomodoroState = {
    isActive: true,
    isPaused: false,
    sessionType: 'work',
    endTime: now + 90_000,
    pausedRemaining: 0,
    sessionsCompleted: 0,
    preset: 'classic',
  };
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.assign(chrome.storage.local, { onChanged: chrome.storage.onChanged });
    await initI18n({ language: 'en' });
  });

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(now);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    jest.restoreAllMocks();
  });

  it.each<{ scenario: string; pomodoroState?: PomodoroState; confirmation: string }>([
    { scenario: 'Hard Focus alone', confirmation: 'Are you sure you want to end focus?' },
    {
      scenario: 'Hard Focus with a running Pomodoro',
      pomodoroState: runningPomodoro,
      confirmation: 'Are you sure? 1m 30s left in this session.',
    },
    {
      scenario: 'Hard Focus with Flowtime counting up',
      pomodoroState: { ...runningPomodoro, mode: 'flowtime', startTime: now, endTime: 0 },
      confirmation: 'Are you sure you want to end focus?',
    },
  ])('shows the appropriate confirmation for $scenario', async ({ pomodoroState, confirmation }) => {
    const stored: Record<string, unknown> = { hardFocusState, pomodoroState };
    jest.mocked(chrome.storage.local.get).mockImplementation((key, callback?: (items: typeof stored) => void) => {
      const items = { [String(key)]: stored[String(key)] };
      callback?.(items);
      return Promise.resolve(items);
    });

    await act(async () => root.render(<BlockedPage />));
    const endFocus = Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent === 'End Focus');
    if (!endFocus) throw new Error('End Focus button was not rendered');
    await act(async () => endFocus.click());

    expect(container.textContent?.replace(/[\u2066\u2069]/g, '')).toContain(confirmation);
  });
});
