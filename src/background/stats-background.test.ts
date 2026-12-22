jest.mock('@/platform/browser-target', () => ({ IS_FIREFOX: false }));
import { openCustomNewTab } from './replace-new-tab';
import { NEW_TAB_PAGE } from '@/newtab/identity';
import { registerStatistics } from './stats-background';
import { createUncountedTab, createUncountedWindow, StatsService } from '@/services/stats-service';

function browserTab(id: number, url?: string): chrome.tabs.Tab {
  return { id, url, active: true, index: 0, windowId: 1, highlighted: true,
    pinned: false, incognito: false, selected: true, discarded: false, autoDiscardable: true, groupId: -1 };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 10, 28, 12));
  const event = () => ({ addListener: jest.fn() });
  Object.assign(chrome, { idle: {
    queryState: jest.fn((_seconds, callback) => callback('active')),
    setDetectionInterval: jest.fn(),
    onStateChanged: event(),
  } });
  Object.assign(chrome.runtime, { onStartup: event(), onSuspend: event() });
  Object.assign(chrome.windows, {
    onRemoved: event(), onFocusChanged: event(), WINDOW_ID_NONE: -1,
    getLastFocused: jest.fn().mockResolvedValue({ focused: false }),
    get: jest.fn().mockResolvedValue({ focused: false }),
  });
  (chrome.storage.local.get as jest.Mock).mockResolvedValue({});
  (chrome.storage.local.set as jest.Mock).mockResolvedValue(undefined);
  (chrome.storage.session.get as jest.Mock).mockResolvedValue({});
  (chrome.storage.session.set as jest.Mock).mockResolvedValue(undefined);
  (chrome.tabs.query as jest.Mock).mockResolvedValue([browserTab(1, 'https://example.com')]);
});
afterEach(() => jest.useRealTimers());

it('excludes inventoried startup tabs and includes Ctrl+T and private browser URLs as opens', async () => {
  registerStatistics();
  const onCreated = (chrome.tabs.onCreated.addListener as jest.Mock).mock.calls[0][0];
  onCreated(browserTab(1, 'https://example.com'));
  await jest.advanceTimersByTimeAsync(0);
  onCreated(browserTab(2, 'chrome://newtab'));
  onCreated(browserTab(3, 'about:blank'));
  await jest.advanceTimersByTimeAsync(0);
  const { daily } = await StatsService.getState();
  expect(daily[0]).toMatchObject({ tabsCreated: 2, domainCounts: {} });
});

it('excludes tabs and new windows Bluetab restores, including early create events', async () => {
  registerStatistics();
  await jest.advanceTimersByTimeAsync(0);
  const onCreated = (chrome.tabs.onCreated.addListener as jest.Mock).mock.calls[0][0];
  const url = 'https://example.net';
  (chrome.tabs.create as jest.Mock).mockImplementation(async () => {
    onCreated(browserTab(2, url));
    onCreated(browserTab(3, url)); // Manual open with the same URL.
    return browserTab(2, url);
  });
  (chrome.windows.create as jest.Mock).mockImplementation(async () => {
    const tab = browserTab(4, url);
    onCreated(tab);
    return { id: 2, tabs: [tab] };
  });
  await createUncountedTab({ url });
  await createUncountedWindow({ url });
  await jest.advanceTimersByTimeAsync(0);
  const { daily } = await StatsService.getState();
  expect(daily[0].tabsCreated).toBe(1);
});

it('counts an explicit group save even when the total group count has not grown', async () => {
  registerStatistics();
  await StatsService.recordGroupSaved();
  const { daily } = await StatsService.getState();
  expect(daily[0].groupsSaved).toBe(1);
});

it('retains creation exclusions until a quickly closed tab has been classified', async () => {
  registerStatistics();
  await jest.advanceTimersByTimeAsync(0);
  const onCreated = (chrome.tabs.onCreated.addListener as jest.Mock).mock.calls[0][0];
  const onRemoved = (chrome.tabs.onRemoved.addListener as jest.Mock).mock.calls[0][0];
  let resolveSlowTab!: (tab: chrome.tabs.Tab) => void;
  const fastTab = browserTab(2, 'https://example.net');
  const slowTab = browserTab(3, 'https://example.org');
  (chrome.tabs.create as jest.Mock)
    .mockImplementationOnce(() => new Promise(resolve => { resolveSlowTab = resolve; }))
    .mockImplementationOnce(async () => { onCreated(fastTab); return fastTab; });
  const slow = createUncountedTab({ url: slowTab.url });
  await createUncountedTab({ url: fastTab.url });
  onRemoved(fastTab.id, { windowId: 1, isWindowClosing: false });
  onCreated(slowTab);
  resolveSlowTab(slowTab);
  await slow;
  await jest.advanceTimersByTimeAsync(0);
  expect((await StatsService.getState()).daily[0]).toMatchObject({ tabsCreated: 0, tabsRemoved: 1 });
});

it('remembers the Firefox icon after the favicon update, skips private tabs, and clears the cache with history', async () => {
  const target = jest.requireMock('@/platform/browser-target') as { IS_FIREFOX: boolean };
  target.IS_FIREFOX = true;
  try {
    const icon = 'data:image/png;base64,AAAA';
    (chrome.windows.get as jest.Mock).mockResolvedValue({ focused: true });
    const active = browserTab(2, 'https://late-icon.test');
    (chrome.windows.getLastFocused as jest.Mock).mockResolvedValue({ focused: true, tabs: [active] });
    registerStatistics();
    const onUpdated = (chrome.tabs.onUpdated.addListener as jest.Mock).mock.calls[0][0];
    await jest.advanceTimersByTimeAsync(0);
    expect(chrome.storage.local.set).not.toHaveBeenCalledWith(expect.objectContaining({ stats_site_icons: expect.anything() }));

    onUpdated(active.id, { favIconUrl: icon }, { ...active, incognito: true });
    await jest.advanceTimersByTimeAsync(0);
    expect(chrome.storage.local.set).not.toHaveBeenCalledWith(expect.objectContaining({ stats_site_icons: expect.anything() }));

    // Firefox can emit the image change after the tracker has started the segment.
    onUpdated(active.id, { favIconUrl: icon }, active);
    await jest.advanceTimersByTimeAsync(0);
    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      stats_site_icons: [{ site: 'late-icon.test', icon }],
    });

    await StatsService.clear();
    expect(chrome.storage.local.set).toHaveBeenLastCalledWith(expect.objectContaining({
      stats_state: expect.objectContaining({ daily: [] }), stats_site_icons: [],
    }));
  } finally {
    target.IS_FIREFOX = false;
  }
});

it('counts a replaced browser new tab as one creation and no removal', async () => {
  registerStatistics();
  await jest.advanceTimersByTimeAsync(0);
  const onCreated = jest.mocked(chrome.tabs.onCreated.addListener).mock.calls[0][0];
  const onRemoved = jest.mocked(chrome.tabs.onRemoved.addListener).mock.calls[0][0];
  const original = browserTab(2, 'chrome://newtab/');
  const replacement = browserTab(3, chrome.runtime.getURL(NEW_TAB_PAGE));
  jest.mocked(chrome.tabs.get).mockImplementation(async id => id === 2 ? original : replacement);
  jest.mocked(chrome.tabs.create).mockImplementation(async () => {
    onCreated(replacement);
    return replacement;
  });
  jest.mocked(chrome.tabs.remove).mockImplementation(async () => {
    onRemoved(2, { windowId: 1, isWindowClosing: false });
  });

  onCreated(original);
  await openCustomNewTab(original, () => 'searchBox');
  await jest.advanceTimersByTimeAsync(0);

  expect(chrome.tabs.remove).toHaveBeenCalledWith(2);
  expect((await StatsService.getState()).daily[0]).toMatchObject({ tabsCreated: 1, tabsRemoved: 0 });
});
