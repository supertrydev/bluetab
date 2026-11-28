import { createUncountedTab } from '@/services/stats-service';

jest.mock('@/services/stats-service', () => ({ createUncountedTab: jest.fn() }));

const installListener = jest.fn();
const getManifest = jest.fn();
const storageGet = jest.mocked(chrome.storage.local.get);
const storageSet = jest.mocked(chrome.storage.local.set);
const createNotification = jest.mocked(chrome.notifications.create);
const clearNotification = jest.mocked(chrome.notifications.clear);
const clickListener = jest.mocked(chrome.notifications.onClicked.addListener);
const installReason = 'install' as chrome.runtime.OnInstalledReason;
const chromeUpdateReason = 'chrome_update' as chrome.runtime.OnInstalledReason;
const updateReason = 'update' as chrome.runtime.OnInstalledReason;

type InstallCallback = (details: chrome.runtime.InstalledDetails) => Promise<void>;
type ClickCallback = (notificationId: string) => Promise<void>;

function loadWorker() {
  jest.isolateModules(() => {
    const { registerUpdateNotifications } = require('./update-notifications') as typeof import('./update-notifications');
    registerUpdateNotifications();
  });
  return {
    install: installListener.mock.lastCall?.[0] as InstallCallback,
    click: clickListener.mock.lastCall?.[0] as ClickCallback,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(chrome.runtime, {
    onInstalled: { addListener: installListener },
    getManifest,
  });
  Object.assign(chrome.notifications, { getPermissionLevel: undefined });
  const state: Record<string, unknown> = {};
  getManifest.mockReturnValue({ version: '2.0.0' });
  storageGet.mockImplementation(async (key) => ({ [String(key)]: state[String(key)] }));
  storageSet.mockImplementation(async (values) => { Object.assign(state, values); });
  createNotification.mockImplementation(() => {});
});

it('skips first install, browser update and a same-version reload', async () => {
  const { install } = loadWorker();
  await install({ reason: installReason });
  await install({ reason: chromeUpdateReason });
  await install({ reason: updateReason, previousVersion: '2.0.0' });
  expect(createNotification).not.toHaveBeenCalled();
});

it('announces an update once per version, including across worker restarts', async () => {
  const { install } = loadWorker();
  const update = { reason: updateReason, previousVersion: '1.0.7' };
  await Promise.all([install(update), install(update)]);
  expect(createNotification).toHaveBeenCalledTimes(1);
  expect(createNotification).toHaveBeenCalledWith('bluetab-update-2.0.0', expect.objectContaining({
    type: 'basic',
    title: 'Bluetab',
    message: "Bluetab updated to 2.0.0. See what's new.",
  }));
  const restarted = loadWorker();
  await restarted.install(update);
  expect(createNotification).toHaveBeenCalledTimes(1);

  getManifest.mockReturnValue({ version: '2.0.1' });
  await restarted.install({ ...update, previousVersion: '2.0.0' });
  expect(createNotification).toHaveBeenCalledTimes(2);
  expect(createNotification).toHaveBeenLastCalledWith('bluetab-update-2.0.1', expect.objectContaining({
    message: "Bluetab updated to 2.0.1. See what's new.",
  }));

  getManifest.mockReturnValue({ version: '2.0.0' });
  await restarted.install({ ...update, previousVersion: '2.0.1' });
  expect(createNotification).toHaveBeenCalledTimes(2);
});

it('obeys the browser notification setting when available', async () => {
  Object.assign(chrome.notifications, {
    getPermissionLevel: jest.fn((callback: (level: string) => void) => callback('denied')),
  });
  const { install } = loadWorker();
  await install({ reason: updateReason, previousVersion: '1.0.7' });
  expect(createNotification).not.toHaveBeenCalled();
});

it('opens the version in Help Changes and clears only update notifications', async () => {
  const { click } = loadWorker();
  await click('rss-1');
  expect(createUncountedTab).not.toHaveBeenCalled();
  expect(clearNotification).not.toHaveBeenCalled();

  await click('bluetab-update-2.0.0');
  expect(createUncountedTab).toHaveBeenCalledWith({
    url: 'chrome-extension://test-extension-id/src/options/index.html#help?tab=changelog&version=2.0.0',
  });
  expect(clearNotification).toHaveBeenCalledWith('bluetab-update-2.0.0');
});
