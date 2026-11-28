import type { HardFocusState, PomodoroState } from '@/types/productivity';
import type { DailyStats, StatsInterval } from '@/types/stats';
import { startOfLocalDay, toLocalDateKey } from './local-date';

export function forEachDay(start: number, end: number, visit: (key: string, range: StatsInterval) => void): void {
  while (start < end) {
    const key = toLocalDateKey(start);
    const boundary = +startOfLocalDay(start, 1);
    const stop = Math.min(boundary, end);
    visit(key, [start, stop]);
    start = stop;
  }
}

export function mergeInterval(intervals: StatsInterval[], range: StatsInterval): StatsInterval[] {
  const result: StatsInterval[] = [];
  for (const interval of [...intervals, range].sort((a, b) => a[0] - b[0])) {
    const previous = result[result.length - 1];
    if (previous && previous[1] >= interval[0]) {
      previous[1] = Math.max(previous[1], interval[1]);
    } else {
      result.push([...interval]);
    }
  }
  return result;
}

export function overlapMs(intervals: StatsInterval[], start = -Infinity, end = Infinity): number {
  return intervals.reduce((sum, [from, to]) => sum + Math.max(0, Math.min(to, end) - Math.max(from, start)), 0);
}

export function focusMs(day: DailyStats): number {
  return (day.focusMinutes ?? 0) * 60_000 + overlapMs(day.focusIntervals ?? []);
}

export function sumSites(days: DailyStats[]): { site: string; activeMs: number }[] {
  const totals = new Map<string, number>();
  for (const day of days) {
    for (const [site, ms] of Object.entries(day.activeBySite ?? {})) {
      totals.set(site, (totals.get(site) ?? 0) + ms);
    }
  }
  return Array.from(totals, ([site, activeMs]) => ({ site, activeMs }))
    .sort((a, b) => b.activeMs - a.activeMs || a.site.localeCompare(b.site));
}

/** Follow real elapsed time so the repeated fall-back hour fills the same slot twice. */
export function addHourlyTime(hours: number[], [start, end]: StatsInterval): void {
  while (start < end) {
    const local = new Date(start);
    const untilHour = ((60 - local.getMinutes()) * 60 - local.getSeconds()) * 1000 - local.getMilliseconds();
    let stop = Math.min(start + untilHour, end);
    // Some zones have a half-hour clock change. Find the offset boundary first.
    if (new Date(stop - 1).getTimezoneOffset() !== local.getTimezoneOffset()) {
      let low = start, high = stop;
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (new Date(middle).getTimezoneOffset() === local.getTimezoneOffset()) low = middle;
        else high = middle;
      }
      stop = high;
    }
    hours[local.getHours()] += stop - start;
    start = stop;
  }
}

export function formatStatsDuration(ms: number, locale: string): string {
  const seconds = Math.max(ms > 0 ? 1 : 0, Math.round(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const format = (value: number, unit: 'hour' | 'minute' | 'second') =>
    new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(value);
  if (hours) return [format(hours, 'hour'), minutes ? format(minutes, 'minute') : ''].filter(Boolean).join(' ');
  if (minutes) return format(minutes, 'minute');
  return format(seconds, 'second');
}

/** Work currently in progress. Callers use the same interval union as completed work. */
export function runningFocusIntervals(
  at: number, since: number, timer?: PomodoroState | null, hardFocus?: HardFocusState | null,
): StatsInterval[] {
  const ranges: StatsInterval[] = [];
  if (hardFocus?.isActive && hardFocus.activatedAt > 0) ranges.push([Math.max(since, hardFocus.activatedAt), at]);
  if (timer?.isActive && !timer.isPaused && timer.sessionType === 'work' && timer.mode !== 'flowtime-break') {
    const start = timer.statsStartedAt ?? timer.startTime ?? at;
    ranges.push([Math.max(since, start), timer.mode === 'flowtime' ? at : Math.min(at, timer.endTime)]);
  }
  return ranges.filter(([start, end]) => start < end);
}
