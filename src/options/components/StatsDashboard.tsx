import { useEffect, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { BarChart2, Globe, Layers, MousePointerClick, Timer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getLocaleTag } from '@/i18n';
import { formatHourOfDay, getLocaleWeekInfo } from '@/i18n/format';
import { cn } from '@/lib/utils';
import { IS_FIREFOX } from '@/platform/browser-target';
import { statsIconUrl, STATS_ICONS_KEY, type StatsIconCache, type StatsSiteTab } from '@/platform/stats-icon';
import { StatsService, STATS_STORAGE_KEY } from '@/services/stats-service';
import { LOCAL_SITE, siteNameFromTabs } from '@/services/stats-sites';
import type { TabGroup } from '@/types/models';
import type { HardFocusState, PomodoroSession, PomodoroState } from '@/types/productivity';
import type { StatsState } from '@/types/stats';
import { Storage } from '@/utils/storage';
import { formatStatsDuration, runningFocusIntervals, sumSites } from '@/utils/stats-time';
import {
  buildChartSlots, chartScale, comparePeriods, daysFor, focusFor, getPeriods, hasCountHistory, PERIODS,
  totalsFor, type Period,
} from './stats-display';

function ActivityChart({ slots, locale }: {
  slots: ReturnType<typeof buildChartSlots>;
  locale: string;
}) {
  const { t } = useTranslation();
  const scale = chartScale(Math.max(...slots.map(slot => slot.value ?? 0)));
  const units = new Intl.NumberFormat(locale, {
    style: 'unit', unit: scale.useHours ? 'hour' : 'minute', unitDisplay: 'short', maximumFractionDigits: 2,
  });
  const cellValue = (value?: number) =>
    value === undefined ? t('options.stats.future') : formatStatsDuration(value, locale);

  return (
    <>
      <div className="flex min-w-0 gap-2 manager-sm:gap-3">
        <div aria-hidden="true" className="relative mt-8 h-44 w-12 shrink-0 manager-sm:w-14">
          {scale.ticks.map(tick => (
            <span key={tick} className="absolute end-0 -translate-y-1/2 whitespace-nowrap text-xs tabular-nums"
              style={{ top: `${100 - tick / scale.max * 100}%` }}>
              {units.format(tick / scale.unit)}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative mt-8 h-44">
            {scale.ticks.map(tick => (
              <div key={tick} aria-hidden="true" className="absolute inset-x-0 border-t border-foreground/25"
                style={{ bottom: `${tick / scale.max * 100}%` }} />
            ))}
            <div className="relative grid h-full" style={{ gridTemplateColumns: `repeat(${slots.length}, minmax(0, 1fr))` }}>
              {slots.map((slot, index) => (
                <div key={slot.fullLabel} tabIndex={0} role="img"
                  aria-label={slot.value === undefined ? `${slot.fullLabel}, ${cellValue()}`
                    : t('options.stats.chartValue', { label: slot.fullLabel, value: cellValue(slot.value) })}
                  aria-current={slot.current ? 'time' : undefined}
                  className={cn('group/column relative flex min-w-0 flex-col justify-end outline-offset-2 focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary',
                    slot.current && 'bg-blue-700/10 dark:bg-blue-300/15')}>
                  {!!slot.value && (
                    <span aria-hidden="true" className={cn('mx-[12%] rounded-t-sm',
                      slot.current ? 'bg-blue-800 dark:bg-blue-200' : 'bg-blue-600 dark:bg-blue-400')}
                      style={{ height: `${Math.max(1, slot.value / scale.max * 100)}%` }} />
                  )}
                  <span aria-hidden="true" className={cn(
                    'pointer-events-none absolute bottom-full z-20 mb-2 hidden whitespace-nowrap rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground shadow-sm group-hover/column:block group-focus/column:block',
                    index < slots.length / 2 ? 'start-0' : 'end-0',
                  )}>
                    {slot.fullLabel} · {cellValue(slot.value)}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <div aria-hidden="true" className="mt-2 grid text-center text-xs"
            style={{ gridTemplateColumns: `repeat(${slots.length}, minmax(0, 1fr))` }}>
            {slots.map(slot => (
              <span key={slot.fullLabel} className="min-w-0 truncate" title={slot.label}>{slot.label}</span>
            ))}
          </div>
        </div>
      </div>
      <table className="sr-only">
        <caption>{t('options.stats.chartTitle')}</caption>
        <thead><tr><th scope="col">{t('options.stats.timeSlot')}</th><th scope="col">{t('options.stats.cards.activeTime')}</th></tr></thead>
        <tbody>{slots.map(slot => (
          <tr key={slot.fullLabel}>
            <th scope="row">{slot.fullLabel}</th><td>{cellValue(slot.value)}</td>
          </tr>
        ))}</tbody>
      </table>
    </>
  );
}

function SiteIcon({ name, src }: { name: string; src?: string }) {
  const [failure, setFailure] = useState<string>();
  return (
    <span aria-hidden="true" className="grid size-7 shrink-0 place-content-center overflow-hidden rounded-md bg-accent text-xs font-semibold">
      {src && failure !== src
        ? <img className="size-5" src={src} alt="" onError={() => setFailure(src)} />
        : Array.from(name)[0]}
    </span>
  );
}

export function StatsDashboard({ sidebarTrigger }: { sidebarTrigger: React.ReactNode }) {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<StatsState>();
  const [groups, setGroups] = useState<TabGroup[]>([]);
  const [recentTabs, setRecentTabs] = useState<StatsSiteTab[]>([]);
  const [icons, setIcons] = useState<StatsIconCache>([]);
  const [history, setHistory] = useState<PomodoroSession[]>([]);
  const [timer, setTimer] = useState<PomodoroState>();
  const [hardFocus, setHardFocus] = useState<HardFocusState>();
  const [period, setPeriod] = useState<Period>('week');
  const [now, setNow] = useState(() => new Date());
  const { firstDay } = getLocaleWeekInfo();
  const locale = getLocaleTag();

  useEffect(() => {
    let disposed = false;
    const updateState = (value: StatsState) => {
      if (disposed) return;
      setState(value);
      setNow(new Date());
    };
    void StatsService.getState().then(updateState);
    void Storage.get<TabGroup[]>('groups').then(data => { if (!disposed) setGroups(data ?? []); });
    void Storage.get<PomodoroSession[]>('pomodoroHistory').then(data => { if (!disposed) setHistory(data ?? []); });
    void Storage.get<PomodoroState>('pomodoroState').then(data => { if (!disposed) setTimer(data ?? undefined); });
    void Storage.get<HardFocusState>('hardFocusState').then(data => { if (!disposed) setHardFocus(data ?? undefined); });
    if (IS_FIREFOX) void Storage.get<StatsIconCache>(STATS_ICONS_KEY).then(data => {
      if (!disposed) setIcons(data ?? []);
    });
    void chrome.tabs.query({}).then(tabs => {
      if (!disposed) setRecentTabs(tabs.filter(tab => !IS_FIREFOX || !tab.incognito).map(({ url, title, favIconUrl }) => ({ url, title, favicon: favIconUrl })));
    }).catch(() => {});
    const onChange: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, area) => {
      if (area !== 'local') return;
      if (changes[STATS_STORAGE_KEY]?.newValue) updateState(changes[STATS_STORAGE_KEY].newValue);
      if (IS_FIREFOX && changes[STATS_ICONS_KEY]) setIcons(changes[STATS_ICONS_KEY].newValue ?? []);
      if (changes.groups) setGroups(changes.groups.newValue ?? []);
      if (changes.pomodoroHistory) setHistory(changes.pomodoroHistory.newValue ?? []);
      if (changes.pomodoroState) setTimer(changes.pomodoroState.newValue);
      if (changes.hardFocusState) setHardFocus(changes.hardFocusState.newValue);
    };
    chrome.storage.onChanged.addListener(onChange);
    const clock = setInterval(() => setNow(new Date()), 60_000);
    return () => {
      disposed = true;
      clearInterval(clock);
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);

  const windows = getPeriods(period, now, firstDay);
  const { current, comparable, previous } = windows;
  const daily = state?.daily ?? [];
  const currentDays = daysFor(daily, current);
  const totals = totalsFor(daily, current, true);
  const matchingCurrent = totalsFor(daily, comparable, comparable.end === current.end);
  const prior = totalsFor(daily, previous);
  const comparisonRecorded = state ? hasCountHistory(state, previous.start) : false;
  const timeRecorded = currentDays.some(day => day.activeMs !== undefined);
  const timeComparable = state?.activeSince !== undefined && state.activeSince <= previous.start;
  const duration = (ms: number) => formatStatsDuration(ms, locale);
  const number = new Intl.NumberFormat(locale);
  const percentage = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
  const change = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' });
  const comparison = (value: number, priorValue: number, available: boolean) => {
    const result = comparePeriods(value, priorValue, available);
    if (result.kind === 'missing') return t('options.stats.comparisonNoData');
    if (result.kind === 'zero') return t('options.stats.comparisonZero', { period: t(`options.stats.trend.${period}`) });
    return t('options.stats.comparison', { change: change.format(result.value), period: t(`options.stats.trend.${period}`) });
  };

  const sites = sumSites(currentDays).slice(0, 10);
  const siteTabs = [...recentTabs, ...groups.flatMap(group => group.tabs)];
  const nameFor = (site: string) =>
    site === LOCAL_SITE ? t('options.stats.local') : siteNameFromTabs(site, siteTabs);
  const siteShare = (ms: number) => percentage.format(totals.activeMs ? ms / totals.activeMs : 0);
  const leading = sites[0];
  const legacyWork = history.filter(session => session.type === 'work'
    && session.completedAt >= current.start && session.completedAt < current.end
    && session.completedAt < (state?.recordingSince ?? Infinity) && !state?.clearedAt);
  const pomodoro = totals.pomodoro + legacyWork.filter(session => session.mode !== 'flowtime').length;
  const flowtime = totals.flowtime + legacyWork.filter(session => session.mode === 'flowtime').length;
  const sessionCounts = [
    t('options.stats.sessionCount.pomodoro', { count: pomodoro, numeric: number.format(pomodoro) }),
    t('options.stats.sessionCount.flowtime', { count: flowtime, numeric: number.format(flowtime) }),
  ].join(' · ');
  const live = state?.optOut ? [] : runningFocusIntervals(+now, state?.enabledSince ?? Infinity, timer, hardFocus);
  const liveFocus = focusFor(currentDays, current, totals.focusMs, live);
  const cards = [
    { key: 'activeTime', icon: BarChart2, value: duration(totals.activeMs),
      detail: comparison(matchingCurrent.activeMs, prior.activeMs, timeComparable) },
    { key: 'mostTime', icon: Globe, value: leading ? nameFor(leading.site) : t('options.stats.noData'),
      detail: leading && `${duration(leading.activeMs)} · ${siteShare(leading.activeMs)}` },
    { key: 'focusTime', icon: Timer, value: duration(liveFocus) },
    { key: 'focusSessions', icon: Timer, value: sessionCounts },
    { key: 'tabsOpened', icon: MousePointerClick, value: number.format(totals.created),
      detail: comparison(matchingCurrent.created, prior.created, comparisonRecorded && !prior.unknownCreated && !matchingCurrent.unknownCreated) },
    { key: 'groupsSaved', icon: Layers, value: number.format(totals.groups),
      detail: comparison(matchingCurrent.groups, prior.groups, comparisonRecorded && !prior.unknownGroups && !matchingCurrent.unknownGroups) },
    { key: 'savedTabsNow', icon: Layers, value: number.format(groups.reduce((sum, group) => sum + group.tabs.length, 0)) },
    { key: 'savedGroupsNow', icon: Layers, value: number.format(groups.length) },
  ] as const;

  return (
    <div className="flex min-h-screen flex-col" dir={i18n.dir()}>
      <header className="sticky top-0 z-50 flex h-16 shrink-0 items-center gap-2 border-b border-border-glass bg-glass-bg px-4 backdrop-blur-md">
        {sidebarTrigger}
        <BarChart2 aria-hidden="true" className="size-5 text-primary" />
        <div>
          <h1 className="text-lg font-semibold text-foreground">{t('options.stats.title')}</h1>
          <p className="text-xs text-foreground">{t('options.stats.subtitle')}</p>
        </div>
      </header>
      <div className="flex-1 space-y-6 bg-background p-4 manager-sm:p-8">
        {!state ? <p role="status">{t('options.stats.loading')}</p> : (
          <>
            {state.optOut && (
              <p className="rounded-lg border border-border bg-accent p-3 text-sm text-foreground">
                {t('options.stats.trackingDisabledTitle')}{' '}
                <a href={chrome.runtime.getURL('src/settings/index.html')} className="underline">
                  {t('options.stats.settingsLink')}
                </a>
              </p>
            )}
            <Tabs.Root value={period} dir={i18n.dir()} onValueChange={value => setPeriod(value as Period)}>
              <Tabs.List aria-label={t('options.stats.periodLabel')}
                className="inline-flex max-w-full gap-1 rounded-full border border-border bg-accent p-1">
                {PERIODS.map(value => (
                  <Tabs.Trigger key={value} value={value}
                    className="rounded-full px-3 py-1.5 text-sm text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary data-[state=active]:bg-background data-[state=active]:font-semibold manager-sm:px-5">
                    {t(`options.stats.periods.${value}`)}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>
              <Tabs.Content value={period} className="mt-6 space-y-6">
                <div className="grid grid-cols-2 gap-4 manager-md:grid-cols-3 manager-lg:grid-cols-4">
                  {cards.map(({ key, icon: Icon, value, ...card }) => (
                    <section key={key} className="min-w-0 rounded-lg border border-border bg-card p-3 text-foreground manager-sm:p-4">
                      <h2 className="flex items-center gap-2 text-sm font-semibold">
                        <Icon aria-hidden="true" className="size-4 shrink-0 text-primary" />
                        {t(`options.stats.cards.${key}`)}
                      </h2>
                      <p className="mt-2 break-words text-lg font-semibold tabular-nums manager-sm:text-xl">
                        {key === 'mostTime' && leading ? (
                          <span className="flex items-center gap-2">
                            <SiteIcon name={value} src={statsIconUrl(leading.site, siteTabs, IS_FIREFOX, icons)} />
                            <bdi className="min-w-0">{value}</bdi>
                          </span>
                        ) : <bdi>{value}</bdi>}
                      </p>
                      {'detail' in card && card.detail && <p className="mt-1 text-xs tabular-nums">{card.detail}</p>}
                      <p className="mt-2 text-xs leading-relaxed">{t(`options.stats.descriptions.${key}`)}</p>
                    </section>
                  ))}
                </div>
                <div className="grid grid-cols-1 gap-4 manager-xl:grid-cols-2">
                  <section className="min-w-0 rounded-lg border border-border bg-card p-4 text-foreground manager-sm:p-5">
                    <h2 className="text-sm font-semibold">{t('options.stats.chartTitle')}</h2>
                    {timeRecorded ? (
                      <ActivityChart locale={locale} slots={buildChartSlots(currentDays, period, windows, locale, formatHourOfDay)} />
                    ) : (
                      <p className="mt-4 text-sm">
                        {state.activeSince === undefined ? t('options.stats.noActivity')
                          : t('options.stats.measuredFrom', { date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(state.activeSince) })}
                      </p>
                    )}
                  </section>
                  <section className="min-w-0 rounded-lg border border-border bg-card p-4 text-foreground manager-sm:p-5">
                    <h2 className="text-sm font-semibold">{t('options.stats.topSites')}</h2>
                    {sites.length ? (
                      <ol className="mt-4 space-y-3">
                        {sites.map(({ site, activeMs }) => {
                          const name = nameFor(site);
                          return (
                            <li key={site} className="flex items-center gap-3">
                              <SiteIcon name={name} src={statsIconUrl(site, siteTabs, IS_FIREFOX, icons)} />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                                  <bdi className="break-all font-medium">{name}</bdi>
                                  <bdi className="text-xs tabular-nums">
                                    {`${duration(activeMs)} · ${siteShare(activeMs)}`}
                                  </bdi>
                                </div>
                                <div aria-hidden="true" className="mt-1 h-1.5 rounded-full bg-accent">
                                  <div className="h-full rounded-full bg-blue-600 dark:bg-blue-400"
                                    style={{ width: `${activeMs / sites[0].activeMs * 100}%` }} />
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    ) : <p className="mt-4 text-sm">{t('options.stats.noSiteData')}</p>}
                  </section>
                </div>
              </Tabs.Content>
            </Tabs.Root>
          </>
        )}
      </div>
    </div>
  );
}
