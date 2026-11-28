import { StatsService, STATS_MESSAGE } from './stats-service';
import { Storage } from '@/utils/storage';
import type { DailyStats } from '@/types/stats';

jest.mock('@/utils/storage', () => ({
  Storage: { get: jest.fn() },
}));

function day(date: string, fields: Partial<DailyStats> = {}): DailyStats {
  return { date, tabsCreated: 0, tabsRemoved: 0, tabsActivated: 0, domainCounts: {}, groupsSaved: 0, ...fields };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 16, 12));
  (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue(undefined);
  (Storage.get as jest.Mock).mockResolvedValue(null);
});
afterEach(() => jest.useRealTimers());

it('reads pending statistics through the background writer', async () => {
  const value = { daily: [day('2026-03-16', { tabsCreated: 1 })], optOut: false, baselineComputed: false };
  (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue({ type: STATS_MESSAGE, value });
  await expect(StatsService.getState()).resolves.toEqual(value);
  expect(Storage.get).not.toHaveBeenCalled();
});

it('reads exactly the requested local days and ranks time without baseline counts', async () => {
  (Storage.get as jest.Mock).mockResolvedValue({
    daily: [
      day('2026-03-14', { tabsCreated: 10 }),
      day('2026-03-15', { domainCounts: { 'baseline.test': 5000 }, focusMinutes: 5 }),
      day('2026-03-16', {
        tabsCreated: 2, groupsSaved: 1, activeMs: 30000,
        activeBySite: { 'x.com': 10000, 'example.test': 20000 },
      }),
      day('2026-03-17', { tabsCreated: 50 }),
    ],
    optOut: false, baselineComputed: true,
  });
  await expect(StatsService.getAggregateStats(2)).resolves.toMatchObject({
    totalCreated: 2, totalGroupsSaved: 1, totalActiveMs: 30000, totalFocusMs: 300000,
    topSites: [{ site: 'example.test', activeMs: 20000 }, { site: 'x.com', activeMs: 10000 }],
  });
});

it('routes saves, opt-out and clear through the same background writer', async () => {
  await StatsService.recordGroupSaved(2);
  await StatsService.setOptOut(true);
  await StatsService.clear();
  expect(chrome.runtime.sendMessage).toHaveBeenNthCalledWith(1, {
    type: STATS_MESSAGE, command: { action: 'record', event: { kind: 'group', count: 2 }, at: Date.now() },
  });
  expect(chrome.runtime.sendMessage).toHaveBeenNthCalledWith(2, {
    type: STATS_MESSAGE, command: { action: 'optOut', value: true },
  });
  expect(chrome.runtime.sendMessage).toHaveBeenNthCalledWith(3, {
    type: STATS_MESSAGE, command: { action: 'clear' },
  });
});
