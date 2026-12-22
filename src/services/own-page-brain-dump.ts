/**
 * Browsers do not let an extension inject scripts into its own pages, so the
 * Brain Dump shortcut asks the open page to load the note window itself. The
 * script is only fetched when the shortcut is pressed.
 */
const OPEN_HERE = 'brain-dump:open-here';

/** Service worker side: true when the page in this tab opened the note window. */
export async function openBrainDumpOnOwnPage(tab: chrome.tabs.Tab): Promise<boolean> {
  if (tab.id === undefined || !tab.url?.startsWith(chrome.runtime.getURL(''))) return false;
  return await chrome.tabs.sendMessage(tab.id, { action: OPEN_HERE }, { frameId: 0 }).catch(() => false) === true;
}

/** Page side: call once per full-page surface. */
export function listenForBrainDumpShortcut(): void {
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.action !== OPEN_HERE) return;
    const script = document.createElement('script');
    script.src = chrome.runtime.getURL('src/content/brain-dump-modal.js');
    script.onload = script.onerror = () => script.remove();
    document.head.append(script);
    respond(true);
  });
}
