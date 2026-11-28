import type { DailyStats, StatsInterval, StatsState } from '@/types/stats';
import { parseLocalDateKey, startOfLocalDay, toLocalDateKey } from '@/utils/local-date';
import { mergeInterval, overlapMs } from '@/utils/stats-time';

export const PERIODS = ['day', 'week', 'month', 'year'] as const;
export type Period = typeof PERIODS[number];
interface DateRange { start: number; end: number; omitDate?: string }
interface Periods { current: DateRange; comparable: DateRange; previous: DateRange }

export function getPeriods(period: Period, now: Date, firstDay: number): Periods {
  const today = startOfLocalDay(now);
  const year = today.getFullYear();
  const month = today.getMonth();
  const matchClock = (date: Date) => +date.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());

  if (period === 'year') {
    const previousYear = year - 1;
    const current = { start: +new Date(year, 0, 1), end: +now };
    const currentLeapDay = new Date(year, 1, 29);
    const previousLeapDay = new Date(previousYear, 1, 29);
    const unpairedToday = month === 1 && today.getDate() === 29;
    // Both windows cover Jan 1 through the same calendar day and time. Skip
    // the unpaired leap day from comparisons, keeping it in the actual total.
    return {
      current,
      comparable: {
        ...current, end: unpairedToday ? +today : +now,
        omitDate: currentLeapDay.getMonth() === 1 ? toLocalDateKey(currentLeapDay) : undefined,
      },
      previous: {
        start: +new Date(previousYear, 0, 1),
        end: unpairedToday ? +new Date(previousYear, 2, 1)
          : matchClock(new Date(previousYear, month, today.getDate())),
        omitDate: previousLeapDay.getMonth() === 1 ? toLocalDateKey(previousLeapDay) : undefined,
      },
    };
  }

  const weekOffset = (today.getDay() - firstDay + 7) % 7;
  const start = period === 'day' ? today
    : period === 'week' ? startOfLocalDay(today, -weekOffset) : new Date(year, month, 1);
  const previous = period === 'day' || period === 'week'
    ? startOfLocalDay(start, period === 'day' ? -1 : -7)
    : new Date(year, month - 1, 1);
  const offset = period === 'day' ? 0 : period === 'week' ? weekOffset : today.getDate() - 1;
  const matched = matchClock(startOfLocalDay(previous, offset));
  const current = { start: +start, end: +now };
  const shorter = matched > +start;
  const previousLength = new Date(year, month, 0).getDate();
  return {
    current,
    comparable: { ...current, end: shorter ? +startOfLocalDay(start, previousLength) : +now },
    previous: { start: +previous, end: Math.min(matched, +start) },
  };
}

export function daysFor(days: DailyStats[], { start, end, omitDate }: DateRange): DailyStats[] {
  if (start >= end) return [];
  const first = toLocalDateKey(start);
  const last = toLocalDateKey(end - 1);
  return days.filter(day => day.date >= first && day.date <= last && day.date !== omitDate);
}

export function totalsFor(days: DailyStats[], range: DateRange, includeLegacyBoundary = false) {
  const totals = { activeMs: 0, focusMs: 0, created: 0, groups: 0, pomodoro: 0, flowtime: 0,
    unknownCreated: false, unknownGroups: false };
  const { start, end } = range;
  const count = (times: number[] = []) => times.filter(at => at >= start && at < end).length;
  for (const day of daysFor(days, range)) {
    const midnight = parseLocalDateKey(day.date);
    const whole = +midnight >= start && +startOfLocalDay(midnight, 1) <= end;
    const useLegacy = whole || includeLegacyBoundary;
    const legacyCreated = day.tabsCreated - (day.tabOpenTimes?.length ?? 0);
    const legacyGroups = day.groupsSaved - (day.groupSaveTimes?.length ?? 0);
    totals.activeMs += day.activeIntervals
      ? overlapMs(day.activeIntervals, start, end) : day.activeMs ?? 0;
    totals.focusMs += overlapMs(day.focusIntervals ?? [], start, end)
      + (useLegacy ? (day.focusMinutes ?? 0) * 60_000 : 0);
    totals.created += count(day.tabOpenTimes) + (useLegacy ? legacyCreated : 0);
    totals.groups += count(day.groupSaveTimes) + (useLegacy ? legacyGroups : 0);
    totals.pomodoro += count(day.sessionTimes?.pomodoro);
    totals.flowtime += count(day.sessionTimes?.flowtime);
    totals.unknownCreated ||= !useLegacy && legacyCreated > 0;
    totals.unknownGroups ||= !useLegacy && legacyGroups > 0;
  }
  return totals;
}

export function hasCountHistory(state: StatsState, start: number): boolean {
  return (state.recordingSince !== undefined && state.recordingSince <= start) ||
    state.daily.some(day => (day.tabsCreated || day.tabsRemoved || day.tabsActivated || day.groupsSaved || day.focusMinutes)
      && day.date <= toLocalDateKey(start));
}

export function comparePeriods(current: number, previous: number, hasData: boolean) {
  if (!hasData) return { kind: 'missing' } as const;
  if (!previous && current) return { kind: 'zero' } as const;
  return { kind: 'percent', value: previous ? (current - previous) / previous : 0 } as const;
}

interface ChartSlot {
  label: string;
  fullLabel: string;
  value?: number;
  current: boolean;
}

export function buildChartSlots(
  days: DailyStats[], period: Period, { current }: Periods, locale: string, hourLabel: (hour: number) => string,
): ChartSlot[] {
  const now = new Date(current.end);
  const origin = new Date(current.start);
  const daily = new Map(days.map(day => [day.date, day.activeMs ?? 0]));
  const today = toLocalDateKey(now);
  const dateLabel = new Intl.DateTimeFormat(locale, { dateStyle: 'full' });
  if (period === 'day') {
    const hours = days.find(day => day.date === today)?.activeByHour;
    return Array.from({ length: 24 }, (_, hour) => ({
      label: hour % 4 === 0 ? hourLabel(hour) : '',
      fullLabel: hourLabel(hour),
      value: hour <= now.getHours() ? hours?.[hour] ?? 0 : undefined,
      current: hour === now.getHours(),
    }));
  }
  if (period === 'year') {
    const months = Array<number>(12).fill(0);
    for (const [date, value] of daily) {
      const local = parseLocalDateKey(date);
      if (date <= today && local.getFullYear() === origin.getFullYear()) months[local.getMonth()] += value;
    }
    const monthLabel = new Intl.DateTimeFormat(locale, { month: 'short' });
    const fullMonth = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });
    return months.map((value, index) => {
      const month = new Date(origin.getFullYear(), index, 1);
      return {
        label: monthLabel.format(month), fullLabel: fullMonth.format(month),
        value: index <= now.getMonth() ? value : undefined, current: index === now.getMonth(),
      };
    });
  }
  const length = period === 'week' ? 7 : new Date(origin.getFullYear(), origin.getMonth() + 1, 0).getDate();
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const number = new Intl.NumberFormat(locale);
  return Array.from({ length }, (_, index) => {
    const date = startOfLocalDay(origin, index);
    const key = toLocalDateKey(date);
    return {
      label: period === 'week' ? weekday.format(date) : index % 5 === 0 ? number.format(index + 1) : '',
      fullLabel: dateLabel.format(date),
      value: key <= today ? daily.get(key) ?? 0 : undefined,
      current: key === today,
    };
  });
}

export function chartScale(peak: number) {
  const useHours = peak >= 3_600_000;
  const unit = useHours ? 3_600_000 : 60_000;
  const ideal = Math.max(peak / unit / 3, useHours ? 0.25 : 1);
  const magnitude = 10 ** Math.floor(Math.log10(ideal));
  const step = ([1, 2, 2.5, 5, 10].find(factor => factor * magnitude >= ideal) ?? 10) * magnitude * unit;
  return { unit, useHours, max: step * 3, ticks: [0, step, step * 2, step * 3] };
}

export function focusFor(
  days: DailyStats[], range: DateRange, legacyAndRecorded: number, live: StatsInterval[],
): number {
  const recorded = days.flatMap(day => day.focusIntervals ?? []);
  const withLive = live.reduce(mergeInterval, recorded);
  return legacyAndRecorded + overlapMs(withLive, range.start, range.end)
    - overlapMs(recorded, range.start, range.end);
}
