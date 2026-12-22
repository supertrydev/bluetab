export const NEW_TAB_PAGE = 'src/newtab/app.html';
export const NEW_TAB_UPDATE_PAGE = 'src/newtab/index.html';
export const NEW_TAB_SEARCH_HASH = '#focus-search';
export const NEW_TAB_FOCUS = 'bluetab:newtab-focus';
export const NEW_TAB_GROUP = 'bluetab:newtab-group';

export function isNewTabPage(url?: string): boolean {
  return !!url && /^(chrome|moz)-extension:/.test(url) && url.split(/[?#]/)[0] === chrome.runtime.getURL(NEW_TAB_PAGE);
}

export function newTabSender(sender?: chrome.runtime.MessageSender) {
  if (sender?.id === chrome.runtime.id && sender?.frameId === 0
    // Chrome reports the address the page was opened with, including the focus marker.
    && [NEW_TAB_PAGE, NEW_TAB_PAGE + NEW_TAB_SEARCH_HASH].some(page => sender.url === chrome.runtime.getURL(page))
    && sender.tab?.id !== undefined && !sender.tab.incognito) return { ...sender.tab, url: chrome.runtime.getURL(NEW_TAB_PAGE) };
}

export async function closeNewTab(source: chrome.tabs.Tab): Promise<void> {
  if (source.id === undefined || !isNewTabPage(source.url)) return;
  const tabs = await chrome.tabs.query({ windowId: source.windowId });
  const live = tabs.find(tab => tab.id === source.id);
  if (tabs.length > 1 && isNewTabPage(live?.pendingUrl || live?.url)) {
    await chrome.tabs.remove(source.id).catch(() => {});
  }
}
