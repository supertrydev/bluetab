import { ALARM_NAMES } from '@/config/alarms';
import { UPDATE_FROM_MANAGER, WAITING_UPDATE_KEY } from '@/config/config';
import { trackUpdateWork } from '@/utils/update-work';
import { registerExtensionUpdates } from './extension-updates';

let mockFirefox = false;
const mockCreateTab = jest.fn();

jest.mock('@/platform/browser-target', () => ({ get IS_FIREFOX() { return mockFirefox; } }));
jest.mock('@/services/stats-service', () => ({ createUncountedTab: (...args: unknown[]) => mockCreateTab(...args) }));
jest.mock('@/services/sync-engine', () => ({ hasPendingSyncDeltas: () => false }));
jest.mock('@/services/reminder-service', () => ({ ReminderService: {
  saveAlarmsForUpdate: jest.fn(), clearUpdateAlarmSnapshot: jest.fn(),
} }));

const event = () => ({ addListener: jest.fn() });
const runtime = {
  onUpdateAvailable: event(), onInstalled: event(), onStartup: event(), onMessage: event(),
  getContexts: jest.fn(), getManifest: jest.fn(), sendMessage: jest.fn(), reload: jest.fn(),
};
const queryIdle = jest.fn();
const getWindow = jest.fn();
const queryTabs = jest.mocked(chrome.tabs.query);
const sendToTab = jest.fn();
const getAlarm = chrome.alarms.get as jest.Mock;
const listenForAlarms = jest.mocked(chrome.alarms.onAlarm.addListener);
const origin = 'chrome-extension://test-extension-id/';

function mockStorage(area: chrome.storage.StorageArea) {
  const values: Record<string, unknown> = {};
  jest.mocked(area.get).mockImplementation(async query => Object.fromEntries(
    (Array.isArray(query) ? query : [String(query)]).map(key => [key, values[key]]),
  ));
  jest.mocked(area.set).mockImplementation(async entries => { Object.assign(values, entries); });
  jest.mocked(area.remove).mockImplementation(async key => { delete values[String(key)]; });
  return values;
}

let session: Record<string, unknown>;
let local: Record<string, unknown>;
beforeEach(() => {
  jest.clearAllMocks();
  mockFirefox = false;
  Object.assign(chrome.runtime, runtime);
  Object.assign(chrome, { idle: { queryState: (seconds: number, respond: (state: string) => void) => {
    void queryIdle(seconds).then(respond);
  } } });
  Object.assign(chrome.windows, { get: getWindow });
  Object.assign(chrome.tabs, { sendMessage: sendToTab });
  local = mockStorage(chrome.storage.local);
  session = mockStorage(chrome.storage.session);
  runtime.getManifest.mockReturnValue({ version: '2.3.0' });
  runtime.getContexts.mockResolvedValue([{ contextType: 'BACKGROUND' }]);
  runtime.sendMessage.mockResolvedValue(false);
  queryIdle.mockResolvedValue('idle');
  getWindow.mockResolvedValue({ id: 7 });
  mockCreateTab.mockResolvedValue({ id: 8 });
  queryTabs.mockResolvedValue([]);
  sendToTab.mockResolvedValue(false);
  getAlarm.mockResolvedValue(undefined);
});

function loadWorker() {
  registerExtensionUpdates();
  const available = runtime.onUpdateAvailable.addListener.mock.lastCall![0];
  const alarm = listenForAlarms.mock.lastCall![0];
  return {
    available: (version = '2.3.1') => available({ version }) as Promise<void>,
    retry: () => alarm({ name: ALARM_NAMES.EXTENSION_UPDATE, scheduledTime: 0 }),
    installed: runtime.onInstalled.addListener.mock.lastCall![0],
    startup: runtime.onStartup.addListener.mock.lastCall![0],
    message: runtime.onMessage.addListener.mock.lastCall![0],
  };
}

it('registers synchronously and applies a waiting update once when idle and clear', async () => {
  const worker = loadWorker();
  expect(runtime.onUpdateAvailable.addListener).toHaveBeenCalledTimes(1);
  await worker.available();
  expect(session[WAITING_UPDATE_KEY]).toBe('2.3.1');
  expect(queryIdle).toHaveBeenCalledWith(60);
  expect(chrome.alarms.clear).toHaveBeenCalledWith(ALARM_NAMES.EXTENSION_UPDATE);
  expect(chrome.alarms.create).toHaveBeenCalledWith(ALARM_NAMES.EXTENSION_UPDATE, { periodInMinutes: 5 });
  expect(runtime.reload).toHaveBeenCalledTimes(1);
});

it.each([
  ['manager', () => runtime.getContexts.mockResolvedValue([{ contextType: 'TAB' }])],
  ['side panel', () => runtime.getContexts.mockResolvedValue([{ contextType: 'SIDE_PANEL' }])],
  ['blocked page', () => queryTabs.mockResolvedValue([{ id: 1, url: `${origin}src/blocked/index.html`, discarded: true } as chrome.tabs.Tab])],
  ['running timer', () => { local.pomodoroState = { isActive: true, isPaused: false }; }],
  ['paused timer', () => { local.pomodoroState = { isActive: true, isPaused: true }; }],
  ['Focus', () => { local.focusState = { isActive: true }; }],
  ['Hard Focus', () => { local.hardFocusState = { isActive: true }; }],
  ['active user', () => queryIdle.mockResolvedValue('active')],
  ['locked screen without a confirmed idle interval', () => queryIdle.mockResolvedValue('locked')],
  ['busy offscreen document', () => {
    runtime.getContexts.mockResolvedValue([{ contextType: 'OFFSCREEN_DOCUMENT' }]);
    runtime.sendMessage.mockResolvedValue(true);
  }],
  ['open Brain Dump', () => {
    queryTabs.mockResolvedValue([{ id: 1, url: 'https://example.com/' } as chrome.tabs.Tab]);
    sendToTab.mockResolvedValue(true);
  }],
])('waits for %s', async (_name, block) => {
  block();
  await loadWorker().available();
  expect(runtime.reload).not.toHaveBeenCalled();
  expect(session[WAITING_UPDATE_KEY]).toBe('2.3.1');
});

it('retries on the existing alarm and allows an idle offscreen document', async () => {
  queryIdle.mockResolvedValue('active');
  const worker = loadWorker();
  await worker.available();
  getAlarm.mockResolvedValue({ name: ALARM_NAMES.EXTENSION_UPDATE, scheduledTime: 0 });
  queryIdle.mockResolvedValue('idle');
  runtime.getContexts.mockResolvedValue([{ contextType: 'OFFSCREEN_DOCUMENT' }]);
  await worker.retry();
  expect(chrome.alarms.create).toHaveBeenCalledTimes(1);
  expect(runtime.reload).toHaveBeenCalledTimes(1);
});

it('checks again when work that started on a cold worker finishes', async () => {
  let finish!: () => void;
  const work = trackUpdateWork(() => new Promise<void>(resolve => { finish = resolve; }));
  await loadWorker().available();
  expect(runtime.reload).not.toHaveBeenCalled();
  finish();
  await work;
  await new Promise(resolve => setImmediate(resolve));
  expect(runtime.reload).toHaveBeenCalledTimes(1);
});

it('remembers automatic attempts across reload and still allows later versions', async () => {
  const worker = loadWorker();
  await Promise.all([worker.available(), worker.available()]);
  await worker.retry();
  delete session[WAITING_UPDATE_KEY];
  const next = loadWorker();
  await next.available();
  expect(runtime.reload).toHaveBeenCalledTimes(1);
  await next.available('2.3.2');
  expect(runtime.reload).toHaveBeenCalledTimes(2);
  runtime.getManifest.mockReturnValue({ version: '2.3.2' });
  await next.installed({ reason: 'update', previousVersion: '2.3.0' });
  expect(mockCreateTab).not.toHaveBeenCalled();
});

it.each(['live update', 'browser restart'])('handles manager return after a %s', async kind => {
  const worker = loadWorker();
  queryTabs.mockResolvedValue([{ id: 2, url: 'https://example.com' } as chrome.tabs.Tab]);
  local.pomodoroState = { isActive: true, isPaused: false };
  await worker.available();
  expect(runtime.reload).not.toHaveBeenCalled();
  await new Promise(resolve => worker.message(
    { type: UPDATE_FROM_MANAGER, hash: '#project=abc' },
    { url: `${origin}src/options/index.html`, tab: { windowId: 7 } }, resolve,
  ));
  expect(runtime.reload).toHaveBeenCalledTimes(1);
  delete session[WAITING_UPDATE_KEY];
  const next = loadWorker();
  runtime.getManifest.mockReturnValue({ version: '2.3.1' });
  if (kind === 'browser restart') getWindow.mockRejectedValue(new Error('No window with id 7'));
  const details = { reason: 'update', previousVersion: '2.3.0' };
  await next.installed(details);
  await next.installed(details);
  if (kind === 'live update') {
    expect(mockCreateTab).toHaveBeenCalledTimes(1);
    expect(mockCreateTab).toHaveBeenCalledWith({ url: `${origin}src/options/index.html#project=abc`, windowId: 7 });
  } else {
    expect(mockCreateTab).not.toHaveBeenCalled();
  }
});

it('reuses a blank tab when the manager was the last tab in its window', async () => {
  const manager = `${origin}src/options/index.html`;
  queryTabs.mockResolvedValue([{ id: 1, url: manager } as chrome.tabs.Tab]);
  const worker = loadWorker();
  await worker.available();
  await new Promise(resolve => worker.message(
    { type: UPDATE_FROM_MANAGER, hash: '#settings' }, { url: manager, tab: { windowId: 7 } }, resolve,
  ));
  const blank = 'about:blank#bluetab-update';
  expect(mockCreateTab).toHaveBeenCalledWith({ url: blank, windowId: 7, active: false });
  expect(runtime.reload).toHaveBeenCalledTimes(1);

  delete session[WAITING_UPDATE_KEY];
  const next = loadWorker();
  runtime.getManifest.mockReturnValue({ version: '2.3.1' });
  (chrome.tabs.get as jest.Mock).mockResolvedValue({ windowId: 7, url: blank });
  await next.installed({ reason: 'update', previousVersion: '2.3.0' });
  expect(chrome.tabs.update).toHaveBeenCalledWith(8, { url: `${manager}#settings`, active: true });
  expect(mockCreateTab).toHaveBeenCalledTimes(1);
});

it('registers no update handlers in Firefox', () => {
  mockFirefox = true;
  registerExtensionUpdates();
  expect(runtime.onUpdateAvailable.addListener).not.toHaveBeenCalled();
  expect(runtime.onInstalled.addListener).not.toHaveBeenCalled();
  expect(listenForAlarms).not.toHaveBeenCalled();
});
