import { isNewTabPage, NEW_TAB_FOCUS, NEW_TAB_GROUP, newTabSender } from '@/newtab/identity';
import { needsPrivateActionPopup, openPrivateActionPopup, RESTRICTED_STORE_HOSTS } from '@/platform/extension-platform';
import { performChoice, type QuickSearchProductActions } from './choices';
import { candidate } from './targets';
import { createQuickSearchSession } from './session';
import { undoClose } from './tab-actions';
import { mountQuickSearch } from './overlay';
import {
  QUICK_SEARCH_HOST, QUICK_SEARCH_INLINE, QUICK_SEARCH_OPEN, QUICK_SEARCH_PAGE, QUICK_SEARCH_VIEW, type SearchResponse,
} from './protocol';

interface Opening {
  source: chrome.tabs.Tab;
  token: string;
  popupWindowId?: number;
  actionPopup?: boolean;
  host?: chrome.runtime.Port;
  view?: chrome.runtime.Port;
  choosing?: boolean;
  session?: ReturnType<typeof createQuickSearchSession>;
  ready: () => void;
}

function quickSearchUrls() {
  return {
    web: chrome.runtime.getURL(QUICK_SEARCH_PAGE),
    extension: new URL(QUICK_SEARCH_PAGE, chrome.runtime.getURL('/')).href,
  };
}

let opening: Opening | undefined;

function closeQuickSearch(target: Opening) {
  if (opening !== target) return;
  opening = undefined;
  target.ready();
  target.session?.dispose();
  target.host?.disconnect();
  target.view?.disconnect();
  if (target.popupWindowId !== undefined) void chrome.windows.remove(target.popupWindowId).catch(() => {});
}

function canInject(url: string | undefined) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) && !RESTRICTED_STORE_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

export async function toggleQuickSearch(tab?: chrome.tabs.Tab, popupOnly = false) {
  const previous = opening;
  const source = tab ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (source?.id !== undefined && isNewTabPage(source.pendingUrl || source.url)) {
    await chrome.runtime.sendMessage({ action: NEW_TAB_FOCUS, tabId: source.id }).catch(() => {});
    return;
  }
  if (opening && opening === previous) {
    closeQuickSearch(opening);
    return;
  }
  if (opening || source?.id === undefined) return;

  let ready = () => {};
  const connected = new Promise<void>(resolve => { ready = resolve; });
  const target: Opening = { source, token: crypto.randomUUID(), ready };
  opening = target;
  try {
    if (!popupOnly && canInject(source.url)) {
      const attached = await chrome.scripting.executeScript({
        target: { tabId: source.id },
        func: mountQuickSearch,
        args: [
          quickSearchUrls().web + '#' + target.token,
          chrome.i18n.getMessage('commandQuickSearch'),
          QUICK_SEARCH_HOST + target.token,
        ],
      }).then(results => results[0]?.result).catch(() => false);

      if (attached && opening === target && !target.view) {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([connected, new Promise<void>(resolve => { timeout = setTimeout(resolve, 900); })]);
        clearTimeout(timeout);
      }
      if (opening !== target || target.view) return;
      const host = target.host;
      target.host = undefined;
      host?.disconnect();
      // Any iframe still loading has lost its original credential.
      target.token = crypto.randomUUID();
    }

    if (needsPrivateActionPopup(source)) {
      target.actionPopup = true;
      await openPrivateActionPopup(source, quickSearchUrls().extension + '#' + target.token);
      setTimeout(() => { if (!target.view) closeQuickSearch(target); }, 5000);
      return;
    }

    const parent = await chrome.windows.get(source.windowId);
    if (opening !== target) return;
    const width = Math.min(618, parent.width ?? 618);
    const height = Math.min(450, parent.height ?? 450);
    const popup = await chrome.windows.create({
      type: 'popup', focused: true, incognito: Boolean(source.incognito),
      url: 'about:blank', width, height,
      ...(parent.left !== undefined && { left: parent.left + Math.round(((parent.width ?? width) - width) / 2) }),
      ...(parent.top !== undefined && { top: parent.top + Math.round(((parent.height ?? height) - height) / 2) }),
    });
    if (opening !== target || popup.id === undefined) {
      if (popup.id !== undefined) await chrome.windows.remove(popup.id);
      closeQuickSearch(target);
      return;
    }
    target.popupWindowId = popup.id;
    const popupTab = popup.tabs?.[0] ?? (await chrome.tabs.query({ windowId: popup.id }))[0];
    if (popupTab?.id === undefined) throw new Error('Quick Search popup has no tab');
    await chrome.tabs.update(popupTab.id, { url: quickSearchUrls().extension + '#' + target.token });
    setTimeout(() => { if (!target.view) closeQuickSearch(target); }, 5000);
  } catch {
    closeQuickSearch(target);
  }
}

export function registerQuickSearch(trackWork: (work: () => Promise<void>) => unknown, product: QuickSearchProductActions) {
  const inlineSessions = new Set<ReturnType<typeof createQuickSearchSession>>();
  chrome.permissions.onRemoved.addListener(permissions => {
    if (permissions.permissions?.some(permission => permission === 'bookmarks' || permission === 'history')) {
      opening?.session?.permissionRemoved();
      for (const session of inlineSessions) session.permissionRemoved();
    }
  });
  chrome.notifications.onClicked?.addListener(id => {
    if (id.startsWith('quick-search-undo:')) void trackWork(async () => { await undoClose(id); });
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.action === NEW_TAB_GROUP) {
      const source = newTabSender(sender);
      if (!source || typeof message.groupId !== 'string' || typeof message.restore !== 'boolean') return false;
      void trackWork(async () => {
        const item = candidate({ kind: 'group', id: message.groupId }, '');
        try {
          const result = await performChoice(item, source, product, new Map(), message.restore ? 'restoreGroup' : 'showGroup');
          reply({ success: !result.response });
        } catch { reply({ success: false }); }
      });
      return true;
    }
    // Help opens from its own top-level extension page.
    if (message?.action !== QUICK_SEARCH_OPEN || sender.id !== chrome.runtime.id || sender.frameId !== 0
      || sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('src/options/index.html')) return false;
    void trackWork(() => toggleQuickSearch(sender.tab, true));
    return false;
  });

  chrome.windows.onRemoved.addListener(windowId => {
    if (opening?.popupWindowId === windowId) closeQuickSearch(opening);
  });
  chrome.windows.onFocusChanged.addListener(windowId => {
    const target = opening;
    if (target?.view && target.popupWindowId !== undefined && target.popupWindowId !== windowId && !target.choosing) {
      closeQuickSearch(target);
    }
  });

  chrome.runtime.onConnect.addListener(port => {
    if (port.name === QUICK_SEARCH_INLINE) {
      const source = newTabSender(port.sender);
      if (!source) {
        port.disconnect();
        return;
      }
      let connected = true;
      const dispose = () => {
        if (!connected) return;
        connected = false;
        session.dispose();
        inlineSessions.delete(session);
      };
      const close = () => { dispose(); port.disconnect(); };
      const send = (message: SearchResponse) => {
        if (!connected) return;
        try { port.postMessage(message); } catch { close(); }
      };
      const session = createQuickSearchSession({
        source, send, active: () => connected, close, busy: () => {}, trackWork, product, inline: true,
      });
      inlineSessions.add(session);
      port.onDisconnect.addListener(dispose);
      port.onMessage.addListener(session.receive);
      session.refresh();
      return;
    }
    const target = opening;
    const sender = port.sender;
    if (!port.name.startsWith(QUICK_SEARCH_HOST) && !port.name.startsWith(QUICK_SEARCH_VIEW)) return;
    if (!target || sender?.id !== chrome.runtime.id) {
      port.disconnect();
      return;
    }

    if (port.name === QUICK_SEARCH_HOST + target.token && !target.host && !target.actionPopup && target.popupWindowId === undefined
      && sender.tab?.id === target.source.id && sender.frameId === 0) {
      target.host = port;
      port.onDisconnect.addListener(() => {
        if (target.host === port) closeQuickSearch(target);
      });
      return;
    }

    const popup = target.popupWindowId !== undefined;
    const viewUrl = sender.url?.split('#')[0];
    const urls = quickSearchUrls();
    const wrongContext = target.actionPopup
      ? !target.source.incognito || !!sender.tab || sender.url !== urls.extension + '#' + target.token
      : popup ? sender.tab?.windowId !== target.popupWindowId || sender.frameId !== 0
        : !target.host || sender.tab?.id !== target.source.id || !sender.frameId;
    if (port.name !== QUICK_SEARCH_VIEW + target.token || target.view
      || (viewUrl !== urls.web && viewUrl !== urls.extension)
      || wrongContext) {
      port.disconnect();
      return;
    }

    target.view = port;
    target.ready();
    port.onDisconnect.addListener(() => closeQuickSearch(target));
    const send = (message: SearchResponse) => {
      if (opening !== target) return;
      try { port.postMessage(message); } catch { closeQuickSearch(target); }
    };
    send({ type: 'ready', privateWindow: Boolean(target.source.incognito), toolbar: target.actionPopup });
    const session = createQuickSearchSession({
      source: target.source, send, active: () => opening === target, close: () => closeQuickSearch(target),
      busy: value => { target.choosing = value; }, trackWork, product,
    });
    target.session = session;
    port.onMessage.addListener(session.receive);
    session.refresh();
  });
}
