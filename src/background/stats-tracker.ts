import { siteKey } from '@/services/stats-sites';
import type { DailyStats, StatsEvent, StatsInterval, StatsState } from '@/types/stats';
import { startOfLocalDay, toLocalDateKey } from '@/utils/local-date';
import { addHourlyTime, forEachDay, mergeInterval } from '@/utils/stats-time';

export const CHECKPOINT_MS = 60_000;
const FLUSH_MS = 4_000;
const MAX_SITES = 200;
const MAX_OVERFLOW_SITES = 1000;
const HISTORY_DAYS = 732;

export interface ActiveTab {
  tabId: number;
  windowId: number;
  url?: string;
  audible?: boolean;
  favicon?: string;
}

interface Segment {
  tabId: number;
  windowId: number;
  site: string;
  start: number;
}

type Preferences = Omit<StatsState, 'daily' | 'baselineComputed' | 'committedBatch'>;
interface Journal {
  batch?: string;
  days: Record<string, DailyStats>;
  preferences?: Partial<Preferences>;
  clear?: boolean;
  segment?: Segment;
  siteOverflow?: Record<string, Record<string, number>>;
}

interface StatsPorts {
  read(): Promise<StatsState | undefined>;
  write(state: StatsState, clear: boolean): Promise<void>;
  readSession(): Promise<unknown>;
  writeSession(journal: Journal): Promise<void>;
  rememberIcon?(site: string, icon: string): Promise<void>;
  getCandidate(): Promise<ActiveTab | undefined>;
  getIdle(): Promise<chrome.idle.IdleState>;
  scheduleCheckpoint(when: number | undefined): Promise<void>;
}

const emptyJournal = (): Journal => ({ days: {} });
const emptyDay = (date: string): DailyStats => ({
  date, tabsCreated: 0, tabsRemoved: 0, tabsActivated: 0, groupsSaved: 0, domainCounts: {},
});

function addSiteTime(journal: Journal, day: DailyStats, site: string, ms: number): void {
  const totals = new Map(Object.entries(day.activeBySite ?? {}));
  const byDay = journal.siteOverflow ??= {};
  const overflow = new Map(Object.entries(byDay[day.date] ?? {}));
  const priorSpill = overflow.get(site) ?? 0;
  totals.set(site, (totals.get(site) ?? 0) + priorSpill + ms);
  let other = (day.activeOtherMs ?? 0) - priorSpill;
  overflow.delete(site);

  if (totals.size > MAX_SITES) {
    const [smallest, duration] = Array.from(totals).reduce((min, candidate) =>
      candidate[1] < min[1] ? candidate : min);
    totals.delete(smallest);
    overflow.set(smallest, duration);
    other += duration;
  }
  if (overflow.size > MAX_OVERFLOW_SITES) {
    const oldest = overflow.keys().next().value;
    if (oldest !== undefined) overflow.delete(oldest);
  }
  // The daily history stores only the top sites and the remainder. Keep recent
  // overflow in session storage so repeat visits can move a site into the top.
  if (overflow.size) byDay[day.date] = Object.fromEntries(overflow);
  else delete byDay[day.date];
  day.activeBySite = Object.fromEntries(totals);
  day.activeOtherMs = other;
}

function afterFlush({ segment, siteOverflow }: Journal): Journal {
  return { ...emptyJournal(), segment, siteOverflow };
}

function sameTab(a: Segment, b: Segment): boolean {
  return a.tabId === b.tabId && a.windowId === b.windowId && a.site === b.site;
}

/** The background context owns all statistics writes. The session journal is
 * small and survives worker sleep. Its batch ID makes a local flush idempotent
 * when the worker stops between the local write and session cleanup. */
export class StatsTracker {
  private state: StatsState = { daily: [], optOut: false, baselineComputed: false };
  private days = new Map<string, DailyStats>();
  private journal = emptyJournal();
  private queue: Promise<unknown> = Promise.resolve();
  private loaded = false;
  private flushTimer?: ReturnType<typeof setTimeout>;
  private fallbackAt = 0;

  constructor(private readonly ports: StatsPorts) {}

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      if (!this.loaded) {
        const [state, pending] = await Promise.all([this.ports.read(), this.ports.readSession()]);
        if (state) this.state = state;
        this.days = new Map(this.state.daily.map(day => [day.date, day]));
        const journal = (pending as Journal | undefined) ?? emptyJournal();
        this.journal = journal.batch && journal.batch === state?.committedBatch
          ? afterFlush(journal)
          : journal;
        this.loaded = true;
      }
      return work();
    });
    this.queue = result.catch(() => {});
    return result;
  }

  private get preferences(): Preferences {
    return {
      ...this.state,
      ...(this.journal.clear && { activeSince: undefined }),
      ...this.journal.preferences,
    };
  }

  private day(journal: Journal, date: string): DailyStats {
    return journal.days[date] ??= structuredClone(
      (!journal.clear && this.days.get(date)) || emptyDay(date),
    );
  }

  private async save(journal: Journal, dirty: boolean): Promise<void> {
    if (dirty) journal.batch ??= crypto.randomUUID();
    if (journal.batch && !this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = undefined;
        void this.flush().catch(error => console.warn('[Bluetab] Statistics flush failed', error));
      }, FLUSH_MS);
    }
    await this.ports.writeSession(journal);
    this.journal = journal;
    await this.schedule(journal);
  }

  private schedule(journal: Journal): Promise<void> {
    if (journal.segment) return this.ports.scheduleCheckpoint(journal.segment.start + CHECKPOINT_MS);
    if (journal.batch) this.fallbackAt ||= Date.now() + CHECKPOINT_MS;
    else this.fallbackAt = 0;
    return this.ports.scheduleCheckpoint(this.fallbackAt || undefined);
  }

  private updatedState(): StatsState {
    const { batch, clear, days } = this.journal;
    if (!batch) return this.state;
    const updated = clear ? new Map<string, DailyStats>() : new Map(this.days);
    for (const day of Object.values(days)) updated.set(day.date, day);
    // Old entries remain readable until the history exceeds its capacity.
    const daily = Array.from(updated.values()).sort((a, b) => a.date.localeCompare(b.date)).slice(-HISTORY_DAYS);
    return { ...this.state, ...this.preferences, daily, committedBatch: batch };
  }

  private async persist(): Promise<void> {
    if (!this.journal.batch) return;
    const state = this.updatedState();
    await this.ports.write(state, Boolean(this.journal.clear));
    this.state = state;
    this.days = new Map(state.daily.map(day => [day.date, day]));
    this.journal = afterFlush(this.journal);
    this.fallbackAt = 0;
    await this.ports.writeSession(this.journal);
    await this.schedule(this.journal);
  }

  snapshot(): Promise<StatsState> {
    return this.serialize(async () => this.updatedState());
  }

  saveDerivedData(clearedAt: number | undefined, write: () => Promise<void>): Promise<void> {
    return this.serialize(async () => {
      if (this.preferences.clearedAt === clearedAt) await write();
    });
  }

  record(event: StatsEvent, at = Date.now()): Promise<void> {
    return this.serialize(async () => {
      if (this.preferences.optOut || (this.preferences.enabledSince ?? 0) > at) return;
      const journal = structuredClone(this.journal);
      if (event.kind === 'focus') {
        const earliest = +startOfLocalDay(at, 1 - HISTORY_DAYS);
        const start = Math.max(event.start, this.preferences.enabledSince ?? 0, earliest);
        const end = Math.min(event.end, at);
        if (!(start < end)) return;
        this.recordFocus(journal, [start, end]);
      } else {
        const date = toLocalDateKey(at);
        const day = this.day(journal, date);
        if (event.kind === 'group') {
          day.groupsSaved += event.count;
          (day.groupSaveTimes ??= []).push(...Array<number>(event.count).fill(at));
        } else if (event.kind === 'session') {
          ((day.sessionTimes ??= {})[event.mode] ??= []).push(at);
        } else if (event.event === 'removed') {
          day.tabsRemoved++;
        } else if (event.event === 'created') {
          day.tabsCreated++;
          (day.tabOpenTimes ??= []).push(at);
          (day.hourlyCounts ??= Array<number>(24).fill(0))[new Date(at).getHours()]++;
        } else {
          const site = siteKey(event.url);
          if (!site) return;
          day.tabsActivated++;
          (day.hourlyCounts ??= Array<number>(24).fill(0))[new Date(at).getHours()]++;
          const count = Object.getOwnPropertyDescriptor(day.domainCounts, site)?.value ?? 0;
          day.domainCounts = { ...day.domainCounts, [site]: count + 1 };
        }
      }
      await this.save(journal, true);
    });
  }

  private recordFocus(journal: Journal, [start, end]: StatsInterval): void {
    forEachDay(start, end, (date, range) => {
      const day = this.day(journal, date);
      day.focusIntervals = mergeInterval(day.focusIntervals ?? [], range);
    });
  }

  private recordSegment(journal: Journal, segment: Segment, at: number): boolean {
    const end = Math.min(at, segment.start + CHECKPOINT_MS);
    if (end <= segment.start) return false;
    forEachDay(segment.start, end, (date, range: StatsInterval) => {
      const day = this.day(journal, date);
      const ms = range[1] - range[0];
      day.activeMs = (day.activeMs ?? 0) + ms;
      day.activeIntervals = mergeInterval(day.activeIntervals ?? [], range);
      addHourlyTime(day.activeByHour ??= Array<number>(24).fill(0), range);
      addSiteTime(journal, day, segment.site, ms);
    });
    if (journal.siteOverflow) {
      const yesterday = toLocalDateKey(startOfLocalDay(end - 1, -1));
      for (const key of Object.keys(journal.siteOverflow)) {
        if (key < yesterday) delete journal.siteOverflow[key];
      }
    }
    return true;
  }

  private async sample(at: number, checkpoint: boolean, idle?: chrome.idle.IdleState, candidate?: Promise<ActiveTab | undefined>, rememberIcon = true): Promise<void> {
    if (this.preferences.optOut) return;
    const [tab, idleState] = await Promise.all([
      candidate ?? this.ports.getCandidate(), idle ?? this.ports.getIdle(),
    ]);
    const site = siteKey(tab?.url);
    const next = tab && site && idleState !== 'locked' && (idleState === 'active' || tab.audible)
      ? { tabId: tab.tabId, windowId: tab.windowId, site, start: at }
      : undefined;
    if (rememberIcon && next && tab?.favicon) {
      await this.ports.rememberIcon?.(next.site, tab.favicon).catch(error =>
        console.warn('[Bluetab] Statistics icon could not be saved', error));
    }
    const current = this.journal.segment;
    const needsStart = this.preferences.activeSince === undefined;
    if (!needsStart && !checkpoint && ((!current && !next)
      || (current && next && sameTab(current, next) && at >= current.start && at - current.start < CHECKPOINT_MS))) {
      await this.schedule(this.journal);
      return;
    }
    const journal = structuredClone(this.journal);
    const recorded = current ? this.recordSegment(journal, current, at) : false;
    journal.segment = next;
    if (needsStart) {
      journal.preferences = { ...journal.preferences, activeSince: at, recordingSince: at, enabledSince: at };
    }
    if (checkpoint) this.fallbackAt = 0;
    await this.save(journal, recorded || needsStart);
  }

  refresh(at = Date.now(), idle?: chrome.idle.IdleState, candidate?: Promise<ActiveTab | undefined>): Promise<void> {
    return this.serialize(() => this.sample(at, false, idle, candidate));
  }

  checkpoint(at = Date.now()): Promise<void> {
    return this.serialize(async () => {
      try {
        await this.sample(at, true);
        await this.persist();
      } catch (error) {
        await this.ports.scheduleCheckpoint(at + CHECKPOINT_MS);
        throw error;
      }
    });
  }

  flush(): Promise<void> {
    return this.serialize(() => this.persist());
  }

  setOptOut(optOut: boolean, at = Date.now(), liveFocus?: Promise<StatsInterval[]>): Promise<void> {
    return this.serialize(async () => {
      if (optOut === this.preferences.optOut) return;
      const journal = structuredClone(this.journal);
      if (journal.segment) this.recordSegment(journal, journal.segment, at);
      if (optOut && liveFocus) {
        const earliest = +startOfLocalDay(at, 1 - HISTORY_DAYS);
        for (const [start, end] of await liveFocus) {
          this.recordFocus(journal, [Math.max(start, earliest, this.preferences.enabledSince ?? 0), Math.min(end, at)]);
        }
      }
      journal.segment = undefined;
      journal.preferences = { ...journal.preferences, optOut, ...(!optOut && { enabledSince: at }) };
      await this.save(journal, true);
      await this.persist();
      if (!optOut) await this.sample(at, false);
    });
  }

  clear(at = Date.now()): Promise<void> {
    return this.serialize(async () => {
      const { optOut } = this.preferences;
      const journal: Journal = {
        ...emptyJournal(),
        clear: true,
        preferences: { clearedAt: at, recordingSince: at, enabledSince: at, activeSince: undefined, optOut },
      };
      await this.save(journal, true);
      await this.persist();
      if (!optOut) await this.sample(at, false, undefined, undefined, false);
    });
  }
}
