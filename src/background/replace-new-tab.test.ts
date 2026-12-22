import * as browserTarget from '@/platform/browser-target';
import { createUncountedTab } from '@/services/stats-service';
import { resolveNewTabFocus } from '@/config/new-tab';
import { NEW_TAB_PAGE, NEW_TAB_SEARCH_HASH, NEW_TAB_UPDATE_PAGE } from '@/newtab/identity';
import { consumeReplacementRemoval, openCustomNewTab, replacingNewTab } from './replace-new-tab';

jest.mock('@/services/stats-service', () => ({ createUncountedTab: jest.fn() }));
jest.mock('@/platform/browser-target', () => ({ IS_FIREFOX: false }));

const native = { id: 1, windowId: 4, index: 3, groupId: -1, active: true, pinned: false, url: 'chrome://newtab/' } as chrome.tabs.Tab;
const app = { ...native, id: 2, url: chrome.runtime.getURL(NEW_TAB_PAGE) };
const other = { ...native, id: 3, url: 'https://other.test' };
let tabs: chrome.tabs.Tab[];
let duringCreate: () => void;
const create = jest.mocked(createUncountedTab);

beforeEach(() => {
  jest.clearAllMocks();
  tabs = [native, other];
  duringCreate = () => {};
  create.mockImplementation(async () => {
    expect(replacingNewTab(native.windowId)).toBe(true);
    tabs.push(app);
    duringCreate();
    return app;
  });
  Object.assign(chrome.tabs, {
    get: jest.fn(async (id: number) => {
      const tab = tabs.find(tab => tab.id === id);
      if (!tab) throw new Error('Missing tab');
      return tab;
    }),
    remove: jest.fn(async (id: number) => { tabs = tabs.filter(tab => tab.id !== id); }),
    query: jest.fn(async () => tabs),
    update: jest.fn(async () => app),
    group: jest.fn(async () => 7),
    move: jest.fn(async () => app),
  });
});

it.each([
  [{}, false], [{ incognito: true }, true], [{ id: undefined }, true],
  [{ pendingUrl: 'https://navigated.test' }, true], [{ url: app.url }, true],
])('skips ineligible tabs and the disabled setting (%j, %s)', async (changes, enabled) => {
  await openCustomNewTab({ ...native, ...changes }, () => enabled ? 'searchBox' : false);
  expect(create).not.toHaveBeenCalled();
  expect(chrome.tabs.update).not.toHaveBeenCalled();
});

it.each([true, false])('keeps tab placement and activation (%s)', async active => {
  const original = { ...native, groupId: 7, active, openerTabId: 9 };
  tabs[0] = original;
  await openCustomNewTab(original, () => 'searchBox');
  expect(create).toHaveBeenCalledWith({ url: app.url! + NEW_TAB_SEARCH_HASH, index: 3, windowId: 4, openerTabId: 9, pinned: false, active });
  expect(chrome.tabs.group).toHaveBeenCalledWith({ groupId: 7, tabIds: [2] });
  expect(chrome.tabs.remove).toHaveBeenCalledWith(1);
  expect(consumeReplacementRemoval(1)).toBe(true);
  expect(consumeReplacementRemoval(1)).toBe(false);
  expect(replacingNewTab(4)).toBe(false);
});

it('uses the update fallback for a pinned tab if creation fails', async () => {
  tabs[0] = { ...native, pinned: true };
  create.mockRejectedValueOnce(new Error('Cannot create'));
  await openCustomNewTab(tabs[0], () => 'searchBox');
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ pinned: true }));
  expect(chrome.tabs.update).toHaveBeenCalledWith(1, { url: chrome.runtime.getURL(NEW_TAB_UPDATE_PAGE) });
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
});

it('leaves an original that disappears before creation alone', async () => {
  tabs = [other];
  await openCustomNewTab(native, () => 'searchBox');
  expect(create).not.toHaveBeenCalled();
});

it.each([true, false])('cleans up only the provisional tab when the original closes or navigates (%s)', async closed => {
  duringCreate = () => {
    if (closed) tabs.shift();
    else tabs[0] = { ...native, pendingUrl: 'https://navigated.test' };
  };
  await openCustomNewTab(native, () => 'searchBox');
  expect(chrome.tabs.remove).toHaveBeenCalledTimes(1);
  expect(chrome.tabs.remove).toHaveBeenCalledWith(2);
  expect(consumeReplacementRemoval(2)).toBe(true);
});

it('keeps the replacement when it is the last tab', async () => {
  duringCreate = () => { tabs = [app]; };
  await openCustomNewTab(native, () => 'searchBox');
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
});

it('keeps both tabs if the new tab was already used to navigate', async () => {
  duringCreate = () => { tabs[2] = { ...app, pendingUrl: 'https://navigated.test' }; };
  await openCustomNewTab(native, () => 'searchBox');
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
});

it('cleans up when joining the original group fails', async () => {
  tabs[0] = { ...native, groupId: 7 };
  (chrome.tabs.group as jest.Mock).mockRejectedValueOnce(new Error('Missing group'));
  await openCustomNewTab(tabs[0], () => 'searchBox');
  expect(chrome.tabs.remove).toHaveBeenCalledWith(2);
  expect(consumeReplacementRemoval(2)).toBe(true);
});

it('still opens the page when the browser groups the original during the replacement', async () => {
  duringCreate = () => { tabs[0] = { ...native, groupId: 7 }; };
  await openCustomNewTab(native, () => 'searchBox');
  expect(chrome.tabs.remove).toHaveBeenCalledWith(2);
  expect(chrome.tabs.update).toHaveBeenCalledWith(1, { url: chrome.runtime.getURL(NEW_TAB_UPDATE_PAGE) });
  expect(consumeReplacementRemoval(2)).toBe(true);
});

it('intercepts only the native new tab and home in Firefox', async () => {
  const firefox = jest.replaceProperty(browserTarget, 'IS_FIREFOX', true);
  try {
    for (const url of ['chrome://newtab/', 'about:blank', 'https://site.test']) {
      const tab = { ...native, url };
      tabs = [tab, other];
      await openCustomNewTab(tab, () => 'searchBox');
    }
    expect(create).not.toHaveBeenCalled();
    for (const url of ['about:newtab', 'about:home']) {
      const tab = { ...native, url };
      tabs = [tab, other];
      await openCustomNewTab(tab, () => 'searchBox');
      expect(consumeReplacementRemoval(1)).toBe(true);
    }
    expect(create).toHaveBeenCalledTimes(2);
  } finally { firefox.restore(); }
});

it('switches to the page in Firefox only after it has started, in one step with closing the original', async () => {
  const firefox = jest.replaceProperty(browserTarget, 'IS_FIREFOX', true);
  try {
    tabs[0] = { ...native, url: 'about:newtab' };
    duringCreate = () => {
      tabs[2] = { ...app, active: false, status: 'loading', url: 'about:blank' };
      setTimeout(() => {
        expect(chrome.tabs.update).not.toHaveBeenCalled();
        tabs[2] = { ...app, active: false, status: 'loading' };
      }, 30);
    };
    await openCustomNewTab(tabs[0], () => 'searchBox');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ active: false }));
    expect(chrome.tabs.update).toHaveBeenCalledWith(1, { successorTabId: 2 });
    expect((chrome.tabs.update as jest.Mock).mock.invocationCallOrder[0])
      .toBeLessThan((chrome.tabs.remove as jest.Mock).mock.invocationCallOrder[0]);
    expect(chrome.tabs.remove).toHaveBeenCalledWith(1);
    expect(consumeReplacementRemoval(1)).toBe(true);
  } finally { firefox.restore(); }
});

it('does not update the original when creation fails after the original navigates', async () => {
  create.mockImplementationOnce(async () => {
    tabs[0] = { ...native, pendingUrl: 'https://navigated.test' };
    throw new Error('Failed during navigation');
  });
  await openCustomNewTab(native, () => 'searchBox');
  expect(chrome.tabs.update).not.toHaveBeenCalled();
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
});

it('cleans up if removing the original fails', async () => {
  (chrome.tabs.remove as jest.Mock).mockRejectedValueOnce(new Error('Cannot close original'));
  await openCustomNewTab(native, () => 'searchBox');
  expect(chrome.tabs.remove).toHaveBeenNthCalledWith(1, 1);
  expect(chrome.tabs.remove).toHaveBeenNthCalledWith(2, 2);
  expect(consumeReplacementRemoval(1)).toBe(false);
  expect(consumeReplacementRemoval(2)).toBe(true);
});

it('moves a grouped replacement back to the original slot if grouping shifted it', async () => {
  tabs[0] = { ...native, groupId: 7 };
  duringCreate = () => { tabs[2] = { ...app, index: 8 }; };
  await openCustomNewTab(tabs[0], () => 'searchBox');
  expect(chrome.tabs.move).toHaveBeenCalledWith(2, { index: 3 });
  expect(chrome.tabs.remove).toHaveBeenCalledWith(1);
  expect(consumeReplacementRemoval(1)).toBe(true);
});

it.each([true, false])('keeps the browser tab for address-bar focus (active %s)', async active => {
  tabs[0] = { ...native, active, pinned: true, groupId: 7, openerTabId: 9 };
  await openCustomNewTab(tabs[0], () => 'addressBar');
  expect(chrome.tabs.update).toHaveBeenCalledWith(1, { url: chrome.runtime.getURL(NEW_TAB_UPDATE_PAGE) });
  expect(create).not.toHaveBeenCalled();
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
  expect(chrome.tabs.group).not.toHaveBeenCalled();
});

it('updates directly in Firefox when the address bar is selected', async () => {
  const firefox = jest.replaceProperty(browserTarget, 'IS_FIREFOX', true);
  try {
    tabs[0] = { ...native, url: 'about:newtab' };
    await openCustomNewTab(tabs[0], () => 'addressBar');
    expect(chrome.tabs.update).toHaveBeenCalledWith(1, { url: app.url });
    expect(create).not.toHaveBeenCalled();
  } finally { firefox.restore(); }
});

it('does not update the tab if it has already navigated while reading the address-bar setting', async () => {
  await openCustomNewTab(native, async () => {
    tabs[0] = { ...native, pendingUrl: 'https://navigated.test' };
    return 'addressBar' as const;
  });
  expect(chrome.tabs.update).not.toHaveBeenCalled();
});

it('replaces the original when the stored focus value is invalid and the focus marker is still present', async () => {
  duringCreate = () => { tabs[2] = { ...app, url: app.url! + NEW_TAB_SEARCH_HASH }; };
  await openCustomNewTab(native, () => resolveNewTabFocus('invalid'));
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ url: app.url! + NEW_TAB_SEARCH_HASH }));
  expect(chrome.tabs.remove).toHaveBeenCalledWith(1);
  expect(chrome.tabs.update).not.toHaveBeenCalled();
  expect(consumeReplacementRemoval(1)).toBe(true);
});
