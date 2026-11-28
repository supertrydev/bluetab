export type StatsInterval = [start: number, end: number];

export interface DailyStats {
  date: string;
  tabsCreated: number;
  tabsRemoved: number;
  tabsActivated: number;
  domainCounts: Record<string, number>;
  groupsSaved: number;
  hourlyCounts?: number[];
  focusMinutes?: number;
  activeMs?: number;
  activeByHour?: number[];
  activeBySite?: Record<string, number>;
  activeOtherMs?: number;
  activeIntervals?: StatsInterval[];
  focusIntervals?: StatsInterval[];
  tabOpenTimes?: number[];
  groupSaveTimes?: number[];
  sessionTimes?: { pomodoro?: number[]; flowtime?: number[] };
}

export interface StatsState {
  daily: DailyStats[];
  optOut: boolean;
  baselineComputed: boolean;
  activeSince?: number;
  recordingSince?: number;
  enabledSince?: number;
  clearedAt?: number;
  committedBatch?: string;
}

export type StatsEvent =
  | { kind: 'tab'; event: 'created' | 'removed' | 'activated'; url?: string }
  | { kind: 'group'; count: number }
  | { kind: 'focus'; start: number; end: number }
  | { kind: 'session'; mode: 'pomodoro' | 'flowtime' };
