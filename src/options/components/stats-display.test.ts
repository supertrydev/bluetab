import { readFileSync } from 'node:fs';
import { buildChartSlots, chartScale, comparePeriods, getPeriods, totalsFor } from './stats-display';
import { MAX_STATS_ICONS, rememberStatsIcon, statsIconUrl, STATS_ICONS_KEY, type StatsIconCache } from '@/platform/stats-icon';
import type { DailyStats } from '@/types/stats';
import { addHourlyTime, forEachDay } from '@/utils/stats-time';

function day(date: string, fields: Partial<DailyStats> = {}): DailyStats {
  return { date, tabsCreated: 0, tabsRemoved: 0, tabsActivated: 0, domainCounts: {}, groupsSaved: 0, ...fields };
}

it('compares today with yesterday at exactly the same local time', () => {
  const now = new Date(2026, 10, 28, 11, 23);
  const yesterday = new Date(2026, 10, 27, 11, 23);
  const { previous } = getPeriods('day', now, 1);
  expect(new Date(previous.end)).toEqual(yesterday);
  const previousDay = day('2026-11-27', {
    tabsCreated: 2, tabOpenTimes: [+yesterday - 1, +yesterday + 1],
    groupsSaved: 1, groupSaveTimes: [+yesterday + 50],
    activeIntervals: [[+yesterday - 1000, +yesterday + 1000]], activeMs: 2000,
    focusIntervals: [[+yesterday - 500, +yesterday + 20]],
    sessionTimes: { pomodoro: [+yesterday - 1, +yesterday + 1], flowtime: [+yesterday - 2] },
  });
  expect(totalsFor([previousDay], previous)).toMatchObject({
    activeMs: 1000, focusMs: 500, created: 1, groups: 0, pomodoro: 1, flowtime: 1,
  });
});

it('compares matched calendar windows for week, month and year', () => {
  const now = new Date(2026, 10, 28, 11);
  const previous = (period: 'week' | 'month' | 'year') => getPeriods(period, now, 1).previous;
  expect(new Date(previous('week').end)).toEqual(new Date(2026, 10, 21, 11));
  expect(new Date(previous('month').end)).toEqual(new Date(2026, 9, 28, 11));
  expect(new Date(previous('year').end)).toEqual(new Date(2025, 10, 28, 11));

  const { current, comparable, previous: february } = getPeriods('month', new Date(2026, 2, 30, 11), 1);
  expect(new Date(february.end)).toEqual(new Date(2026, 2, 1));
  expect(new Date(comparable.end)).toEqual(new Date(2026, 2, 29));
  expect(comparable.end).toBeLessThan(current.end);
});

it('shows missing history and avoids a percentage when the prior value is zero', () => {
  expect(comparePeriods(5, 0, false)).toEqual({ kind: 'missing' });
  expect(comparePeriods(5, 0, true)).toEqual({ kind: 'zero' });
  expect(comparePeriods(5, 4, true)).toEqual({ kind: 'percent', value: 0.25 });
});

it.each([0, 1, 121_000, 3_600_000, 491_566_400])('gets a round scale above a peak of %d ms', peak => {
  const scale = chartScale(peak);
  expect(scale.max).toBeGreaterThanOrEqual(peak);
  expect(scale.ticks).toHaveLength(4);
  expect(scale.ticks[0]).toBe(0);
  expect(scale.ticks[3]).toBe(scale.max);
  expect(scale.ticks[2] - scale.ticks[1]).toBe(scale.ticks[1]);
});

it('uses extension URLs for Chrome and embedded icons or letters on Firefox', () => {
  const chromeIcon = new URL(statsIconUrl('example.com', [], false)!);
  expect(chromeIcon.protocol).toBe('chrome-extension:');
  expect(chromeIcon.pathname).toBe('/_favicon/');
  expect(chromeIcon.searchParams.get('pageUrl')).toBe('https://example.com/');
  const externalIcon = { url: 'https://example.com', favicon: 'https://example.com/icon.png' };
  const embeddedIcon = { url: 'https://example.com', favicon: 'data:image/png;base64,AAAAAAAA' };
  expect(statsIconUrl('example.com', [externalIcon], true)).toBeUndefined();
  expect(statsIconUrl('example.com', [embeddedIcon], true)).toBe(embeddedIcon.favicon);
  expect(statsIconUrl('example.com', [], true, [{ site: 'example.com', icon: embeddedIcon.favicon }])).toBe(embeddedIcon.favicon);
});

it('builds no third-party favicon service URL in the stats sources', () => {
  const sources = ['src/options/components/StatsDashboard.tsx', 'src/options/components/stats-display.ts',
    'src/platform/stats-icon.ts', 'src/services/stats-service.ts', 'src/background/stats-background.ts'];
  for (const path of sources) {
    expect(readFileSync(path, 'utf8')).not.toMatch(/google\.com\/s2|faviconkit|duckduckgo\.com\/ip3|favicons\?domain/i);
  }
});

it('uses local year buckets and splits midnight and DST in the current time zone', () => {
  jest.useFakeTimers();
  try {
    jest.setSystemTime(new Date(2026, 10, 28));
    const slots = buildChartSlots([day('2026-10-01', { activeMs: 70_000 })], 'year',
      getPeriods('year', new Date(), 1), 'en-US', String);
    expect(slots.slice(8, 10).map(slot => slot.value)).toEqual([0, 70_000]);

    const days: Array<[string, number]> = [];
    forEachDay(+new Date(2026, 9, 1, 23, 59), +new Date(2026, 9, 2, 0, 1),
      (date, [start, end]) => days.push([date, end - start]));
    expect(days).toEqual([['2026-10-01', 60_000], ['2026-10-02', 60_000]]);

    const springStart = new Date(2026, 2, 8, 1, 30);
    const springEnd = new Date(2026, 2, 8, 3, 30);
    const fallStart = new Date(2026, 10, 1, 0, 30);
    const fallEnd = new Date(2026, 10, 1, 2, 30);
    const spring = Array<number>(24).fill(0), fall = Array<number>(24).fill(0);
    addHourlyTime(spring, [+springStart, +springEnd]);
    addHourlyTime(fall, [+fallStart, +fallEnd]);
    const hour = 3_600_000;
    const springOffset = springEnd.getTimezoneOffset() - springStart.getTimezoneOffset();
    const fallOffset = fallEnd.getTimezoneOffset() - fallStart.getTimezoneOffset();
    expect(spring.slice(1, 4)).toEqual([hour / 2, hour + springOffset * 60_000, hour / 2]);
    expect(fall.slice(0, 3)).toEqual([hour / 2, hour + fallOffset * 60_000, hour / 2]);
  } finally {
    jest.useRealTimers();
  }
});

it('matches the calendar date across leap years and omits the extra day from comparisons', () => {
  const currentLeap = getPeriods('year', new Date(2028, 2, 1, 12), 1);
  expect(new Date(currentLeap.previous.end)).toEqual(new Date(2027, 2, 1, 12));
  const dayOfLeap = day('2028-02-29', { groupsSaved: 1 });
  expect(totalsFor([dayOfLeap], currentLeap.current).groups).toBe(1);
  expect(totalsFor([dayOfLeap], currentLeap.comparable).groups).toBe(0);

  const priorLeap = getPeriods('year', new Date(2029, 2, 1, 12), 1);
  expect(new Date(priorLeap.previous.end)).toEqual(new Date(2028, 2, 1, 12));
  expect(totalsFor([dayOfLeap], priorLeap.previous).groups).toBe(0);

  const leapDay = getPeriods('year', new Date(2028, 1, 29, 12), 1);
  expect(new Date(leapDay.previous.end)).toEqual(new Date(2027, 2, 1));
  expect(new Date(leapDay.comparable.end)).toEqual(new Date(2028, 1, 29));
});

it('starts the next date at its own midnight after a midnight DST jump', () => {
  const dates: Array<[string, number]> = [];
  forEachDay(+new Date(2026, 8, 6, 23, 59), +new Date(2026, 8, 7, 0, 1),
    (date, [start, end]) => dates.push([date, end - start]));
  expect(dates).toEqual([['2026-09-06', 60_000], ['2026-09-07', 60_000]]);
  const period = getPeriods('week', new Date(2026, 8, 9, 12), 1);
  expect(new Date(period.current.start)).toEqual(new Date(2026, 8, 7));
});

it('evicts the least recently seen icon and rejects external or oversized images', async () => {
  const embedded = 'data:image/png;base64,AAAA';
  let cache: StatsIconCache = Array.from({ length: MAX_STATS_ICONS }, (_, index) => ({
    site: `site${index}.test`, icon: embedded,
  }));
  jest.mocked(chrome.storage.local.get).mockImplementation((async () => ({ [STATS_ICONS_KEY]: cache })) as never);
  jest.mocked(chrome.storage.local.set).mockImplementation((async (value: Record<string, StatsIconCache>) => {
    cache = value[STATS_ICONS_KEY];
  }) as never);
  await rememberStatsIcon('site0.test', embedded);
  await rememberStatsIcon('new.test', embedded);
  await rememberStatsIcon('external.test', 'https://example.test/favicon.png');
  await rememberStatsIcon('big.test', embedded + 'A'.repeat(48_000));
  expect(cache).toHaveLength(MAX_STATS_ICONS);
  const writes = jest.mocked(chrome.storage.local.set).mock.calls.length;
  await rememberStatsIcon('site0.test', embedded);
  expect(chrome.storage.local.set).toHaveBeenCalledTimes(writes);
  expect(cache[0].site).toBe('site2.test');
  expect(cache.slice(-2).map(entry => entry.site)).toEqual(['site0.test', 'new.test']);
});
