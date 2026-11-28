import { getBrainDumpSiteMatchForUrl } from './brain-dump-site-indicator';

export const SIDE_PANEL_ACTIVE_TAB_KEY = 'sidepanelActiveTab';
const FOCUS_REQUEST_LIFETIME_MS = 15_000;

export interface BrainDumpFocusRequest {
    entryId?: string;
    requestedAt: number;
}

export function brainDumpFocusKey(windowId: number): string {
    return `brainDumpFocus:${windowId}`;
}

export function managerBrainDumpFocusKey(tabId: number): string {
    return `managerBrainDumpFocus:${tabId}`;
}

export function isCurrentBrainDumpFocus(request: BrainDumpFocusRequest | undefined): request is BrainDumpFocusRequest {
    return request !== undefined && Date.now() - request.requestedAt < FOCUS_REQUEST_LIFETIME_MS;
}

export async function openRelatedBrainDump(
    tab: chrome.tabs.Tab,
    openPanel: (options: { tabId: number }) => Promise<void>,
    openManager?: () => Promise<number | undefined>,
): Promise<void> {
    if (tab.id === undefined || !tab.url) return;
    const requestedAt = Date.now();
    if (openManager) {
        const [managerTabId, { entryId }] = await Promise.all([openManager(), getBrainDumpSiteMatchForUrl(tab.url)]);
        if (managerTabId !== undefined) {
            await chrome.storage.session.set({ [managerBrainDumpFocusKey(managerTabId)]: { entryId, requestedAt } });
        }
        return;
    }
    // Chrome requires this call to start synchronously during the button click.
    await Promise.all([
        openPanel({ tabId: tab.id }),
        getBrainDumpSiteMatchForUrl(tab.url).then(({ entryId }) =>
            chrome.storage.session.set({ [brainDumpFocusKey(tab.windowId)]: { entryId, requestedAt } }),
        ),
    ]);
}
