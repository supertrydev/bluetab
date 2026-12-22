// Serialized by scripting.executeScript. Keep this function self-contained and
// in the isolated world. The page sees the host, while the iframe and its URL
// stay inside the closed shadow root.
export function mountQuickSearch(url: string, title: string, portName: string): boolean {
  if (document.fullscreenElement || document.contentType === 'application/pdf' || !document.body || !HTMLDialogElement.prototype.showModal) return false;
  let previous = document.activeElement;
  while (previous?.shadowRoot?.activeElement) previous = previous.shadowRoot.activeElement;

  const host = document.createElement('div');
  host.dataset.bluetabQuickSearch = '';
  host.style.cssText = 'all:initial!important;display:contents!important';
  const shadow = host.attachShadow({ mode: 'closed' });
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', title);
  dialog.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;background:transparent;overflow:hidden';
  const backdrop = new CSSStyleSheet();
  backdrop.replaceSync('dialog::backdrop { background: transparent; }');
  shadow.adoptedStyleSheets = [backdrop];

  const frame = document.createElement('iframe');
  frame.title = title;
  // The frame and its page must name the same color scheme. Otherwise the browser
  // paints the frame opaque and hides the site, for example on a dark Google page.
  frame.style.cssText = 'display:block;width:100%;height:100%;border:0;color-scheme:light';
  frame.referrerPolicy = 'no-referrer';
  frame.src = url;
  dialog.append(frame);
  shadow.append(dialog);

  const port = chrome.runtime.connect({ name: portName });
  const watch = new MutationObserver(() => {
    if (!host.isConnected) close();
  });
  const attributes = new MutationObserver(() => close());
  function close() {
    watch.disconnect();
    attributes.disconnect();
    document.removeEventListener('fullscreenchange', close);
    dialog.close();
    host.remove();
    if (previous instanceof HTMLElement && previous.isConnected) {
      previous.focus({ preventScroll: true });
    }
    port.disconnect();
  }

  port.onDisconnect.addListener(close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  document.addEventListener('fullscreenchange', close);
  document.documentElement.append(host);
  dialog.showModal();
  watch.observe(document.documentElement, { childList: true });
  attributes.observe(host, { attributes: true });
  return true;
}
