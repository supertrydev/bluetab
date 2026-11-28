import { StatsTracker } from './stats-tracker';
import type { StatsState } from '@/types/stats';

function fixture() {
  let state: StatsState | undefined;
  let session: unknown;
  let candidate: { tabId: number; windowId: number; url: string; audible?: boolean } | undefined = {
    tabId: 1, windowId: 1, url: 'https://example.com',
  };
  let idle: chrome.idle.IdleState = 'active';
  const write = jest.fn(async (next: StatsState) => { state = structuredClone(next); });
  const writeSession = jest.fn(async (next: unknown) => { session = structuredClone(next); });
  const getIdle = jest.fn(async () => idle);
  const scheduleCheckpoint = jest.fn(async (_when: number | undefined) => {});
  const ports = {
    read: async () => state && structuredClone(state),
    write,
    readSession: async () => structuredClone(session),
    writeSession,
    getCandidate: async () => candidate,
    getIdle,
    scheduleCheckpoint,
  };
  return {
    open: () => new StatsTracker(ports),
    setCandidate: (next: typeof candidate) => { candidate = next; },
    setIdle: (next: typeof idle) => { idle = next; },
    getState: () => state,
    write,
    writeSession,
    getIdle,
    scheduleCheckpoint,
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 10, 28, 12));
});
afterEach(() => jest.useRealTimers());

it('batches concurrent writes and recovers pending updates on worker restart', async () => {
  const store = fixture();
  const tracker = store.open();
  await Promise.all([
    tracker.record({ kind: 'tab', event: 'created' }),
    tracker.record({ kind: 'tab', event: 'activated', url: 'https://example.com' }),
    tracker.record({ kind: 'group', count: 1 }),
  ]);
  expect(store.write).not.toHaveBeenCalled();
  await store.open().flush();
  expect(store.write).toHaveBeenCalledTimes(1);
  expect(store.getState()?.daily).toEqual([expect.objectContaining({
    tabsCreated: 1, tabsActivated: 1, groupsSaved: 1,
  })]);
});

it('keeps a worker restart continuous and caps a long laptop sleep gap', async () => {
  const store = fixture();
  await store.open().refresh();
  jest.advanceTimersByTime(20_000);
  const restarted = store.open();
  await restarted.refresh();
  jest.advanceTimersByTime(7200_000);
  await restarted.checkpoint();
  expect(store.getState()?.daily[0].activeMs).toBe(60_000);
});

it('records only the foreground active tab, switches sites, and stops on idle unless audible', async () => {
  const store = fixture();
  const tracker = store.open();
  await tracker.refresh();
  jest.advanceTimersByTime(1_000);
  store.setCandidate(undefined);
  await tracker.refresh();
  jest.advanceTimersByTime(5_000);
  store.setCandidate({ tabId: 2, windowId: 2, url: 'https://example.org' });
  await tracker.refresh();
  jest.advanceTimersByTime(2_000);
  store.setCandidate({ tabId: 2, windowId: 2, url: 'https://www.example.net' });
  await tracker.refresh();
  jest.advanceTimersByTime(3_000);
  store.setIdle('idle');
  await tracker.refresh();
  jest.advanceTimersByTime(9_000);
  store.setCandidate({ tabId: 2, windowId: 2, url: 'https://example.net', audible: true });
  await tracker.refresh();
  jest.advanceTimersByTime(4_000);
  store.setIdle('locked');
  await tracker.refresh();
  jest.advanceTimersByTime(5_000);
  await tracker.checkpoint();
  expect(store.getState()?.daily[0].activeBySite).toEqual({
    'example.com': 1_000, 'example.org': 2_000, 'example.net': 7_000,
  });
});

it('merges overlapping focus intervals and splits them at local midnight', async () => {
  jest.setSystemTime(new Date(2026, 10, 29, 0, 10));
  const store = fixture();
  const tracker = store.open();
  const midnight = +new Date(2026, 10, 29);
  await tracker.record({ kind: 'focus', start: midnight - 60_000, end: midnight + 120_000 });
  await tracker.record({ kind: 'focus', start: midnight - 120_000, end: midnight + 60_000 });
  await tracker.flush();
  expect(store.getState()?.daily.map(day => day.focusIntervals?.map(([start, end]) => end - start)))
    .toEqual([[120_000], [120_000]]);
});

it('flushes the trailing batch even when tab activity stops', async () => {
  const store = fixture();
  const tracker = store.open();
  await tracker.record({ kind: 'tab', event: 'created', url: 'chrome://newtab' });
  jest.advanceTimersByTime(3000);
  await tracker.record({ kind: 'tab', event: 'created' });
  expect(store.write).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1000);
  expect(store.write).toHaveBeenCalledTimes(1);
  expect(store.getState()?.daily[0].tabsCreated).toBe(2);
});

it('replays a journal safely if the worker stops after the local flush', async () => {
  const store = fixture();
  const tracker = store.open();
  await tracker.record({ kind: 'tab', event: 'created' });
  store.writeSession.mockRejectedValueOnce(new Error('Worker stopped'));
  await expect(tracker.flush()).rejects.toThrow('Worker stopped');
  const revived = store.open();
  await revived.flush();
  expect(store.write).toHaveBeenCalledTimes(1);
  await revived.record({ kind: 'tab', event: 'created' });
  await revived.flush();
  expect(store.getState()?.daily[0].tabsCreated).toBe(2);
});

it('stops collecting while opted out and restarts from a fresh point after clearing', async () => {
  const store = fixture();
  const tracker = store.open();
  await tracker.refresh();
  await tracker.record({ kind: 'group', count: 1 });
  const workStart = Date.now();
  jest.advanceTimersByTime(10_000);
  await tracker.setOptOut(true, Date.now(), Promise.resolve([[workStart, Date.now()]]));
  jest.advanceTimersByTime(20_000);
  await tracker.record({ kind: 'group', count: 1 });
  await tracker.checkpoint();
  expect(store.getState()?.daily[0]).toMatchObject({ activeMs: 10_000, groupsSaved: 1,
    focusIntervals: [[workStart, workStart + 10_000]] });
  await tracker.clear();
  expect(await store.open().snapshot()).toMatchObject({ optOut: true, daily: [] });
  await tracker.setOptOut(false);
  jest.advanceTimersByTime(3000);
  await tracker.checkpoint();
  expect(store.getState()?.daily[0]).toMatchObject({ activeMs: 3000, groupsSaved: 0 });
});

it('counts a newly active tab even when it is on the same site', async () => {
  const store = fixture();
  const tracker = store.open();
  await tracker.refresh();
  jest.advanceTimersByTime(1000);
  store.setCandidate({ tabId: 2, windowId: 1, url: 'https://news.example.com' });
  await tracker.refresh();
  jest.advanceTimersByTime(1000);
  store.setCandidate(undefined);
  await tracker.refresh();
  await tracker.flush();
  expect(store.getState()?.daily[0].activeBySite).toEqual({ 'example.com': 2000 });
});

it('re-arms the checkpoint after a failed idle query', async () => {
  const store = fixture();
  const tracker = store.open();
  await tracker.refresh();
  jest.advanceTimersByTime(60_000);
  store.getIdle.mockRejectedValueOnce(new Error('Idle unavailable'));
  await expect(tracker.checkpoint()).rejects.toThrow('Idle unavailable');
  expect(store.scheduleCheckpoint).toHaveBeenLastCalledWith(Date.now() + 60_000);
  jest.advanceTimersByTime(60_000);
  await tracker.checkpoint();
  expect(store.getState()?.daily[0].activeMs).toBe(60_000);
});

it('keeps current-day overflow across worker sleep so repeat visits can enter the top 200', async () => {
  const store = fixture();
  let tracker = store.open();
  for (let index = 0; index < 201; index++) {
    store.setCandidate({ tabId: 1, windowId: 1, url: `https://site-${index}.example` });
    await tracker.refresh();
    jest.advanceTimersByTime(index === 200 ? 500 : 1000);
  }
  store.setCandidate(undefined);
  await tracker.refresh();
  await tracker.flush();
  expect(store.getState()?.daily[0].activeOtherMs).toBe(500);

  tracker = store.open();
  store.setCandidate({ tabId: 1, windowId: 1, url: 'https://site-200.example' });
  await tracker.refresh();
  jest.advanceTimersByTime(750);
  await tracker.checkpoint();
  const day = store.getState()!.daily[0];
  expect(Object.keys(day.activeBySite!)).toHaveLength(200);
  expect(day.activeBySite?.['site-200.example']).toBe(1250);
  expect(day.activeOtherMs).toBe(1000);
  expect(day.activeMs).toBe(201_250);
});

it('discards a stale derived snapshot after a concurrent clear', async () => {
  const store = fixture();
  const tracker = store.open();
  const writeSnapshot = jest.fn(async () => {});
  const beforeClear = (await tracker.snapshot()).clearedAt;
  await Promise.all([tracker.clear(), tracker.saveDerivedData(beforeClear, writeSnapshot)]);
  expect(writeSnapshot).not.toHaveBeenCalled();
  await tracker.saveDerivedData((await tracker.snapshot()).clearedAt, writeSnapshot);
  expect(writeSnapshot).toHaveBeenCalledTimes(1);
});
