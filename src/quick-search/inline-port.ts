import { QUICK_SEARCH_INLINE, type SearchRequest, type SearchResponse } from './protocol';

export const INLINE_IDLE_MS = 45_000;

export function createInlinePort(receive: (message: SearchResponse) => void, reset: () => void) {
  let port: chrome.runtime.Port | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function disconnect() {
    const current = port;
    if (!current) return;
    port = undefined;
    clearTimeout(timer);
    current.disconnect();
    reset();
  }

  function touch() {
    if (!port) return;
    clearTimeout(timer);
    timer = setTimeout(disconnect, INLINE_IDLE_MS);
  }

  return {
    get connected() { return !!port; },
    touch,
    disconnect,
    send(request: SearchRequest) {
      if (!port) {
        if (request.type !== 'query') return;
        const current = chrome.runtime.connect({ name: QUICK_SEARCH_INLINE });
        port = current;
        current.onMessage.addListener(message => { if (port === current) receive(message); });
        current.onDisconnect.addListener(() => {
          if (port !== current) return;
          // Read lastError so an invalidated worker does not log an unchecked error.
          void chrome.runtime.lastError;
          port = undefined;
          clearTimeout(timer);
          reset();
        });
      }
      try { port.postMessage(request); touch(); } catch { disconnect(); }
    },
  };
}
