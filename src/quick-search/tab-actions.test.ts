import { createUncountedTab } from '@/services/stats-service';
import { closeWithUndo, duplicateTabs, undoClose } from './tab-actions';

jest.mock('@/i18n', () => ({ initI18n: jest.fn(async () => {}), t: (key: string) => key }));
jest.mock('@/services/stats-service', () => ({ createUncountedTab: jest.fn(async () => ({})), createUncountedWindow: jest.fn() }));

const tab = (id: number, options: Partial<chrome.tabs.Tab> & { lastAccessed?: number } = {}) => ({
  id, url: 'https://example.test/', windowId: 10, index: id, active: false, pinned: false, incognito: false, ...options,
} as chrome.tabs.Tab);

it('keeps pinned, then active, then most recent tabs and undoes closing the other copies once', async () => {
  jest.useFakeTimers();
  try {
    const source = tab(1, { active: true });
    const pinned = tab(2, { pinned: true });
    const other = tab(3, { lastAccessed: 999999 });
    const fragment = tab(4, { url: 'https://example.test/#anchor' });
    const olderFragment = tab(5, { url: 'https://example.test/#anchor', lastAccessed: -1 });
    const privateTab = tab(6, { incognito: true });
    const privateWindow = tab(7, { windowId: 20 });
    const all = [source, pinned, other, fragment, olderFragment, privateTab];
    Object.assign(chrome.tabs, {
      query: jest.fn(async () => all),
      get: jest.fn(async (id: number) => all.find(item => item.id === id)),
      remove: jest.fn(async () => {}),
    });
    Object.assign(chrome, {
      windows: { get: jest.fn(async () => ({ incognito: false })) },
      notifications: { create: jest.fn(async () => ''), clear: jest.fn() },
    });
    const duplicates = await duplicateTabs(source);
    expect(duplicates.map(item => item.id)).toEqual([1, 3, 5]);
    const undo = await closeWithUndo([...duplicates, privateWindow, privateTab], source);
    expect(chrome.tabs.remove).toHaveBeenCalledTimes(3);
    expect(chrome.tabs.remove).toHaveBeenLastCalledWith(1);
    expect(await undoClose(undo!.token)).toBe(true);
    expect(createUncountedTab).toHaveBeenCalledTimes(3);
    expect(createUncountedTab).toHaveBeenCalledWith(expect.objectContaining({ windowId: 10, active: true, index: 1 }));
    expect(await undoClose(undo!.token)).toBe(false);
    jest.runOnlyPendingTimers();
  } finally {
    jest.useRealTimers();
  }
});
