import { getBrainDumpSiteMatchForUrl } from './brain-dump-site-indicator';
import { createUncountedTab } from './stats-service';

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

async function requestManagerBrainDump(tabId: number, request: BrainDumpFocusRequest): Promise<void> {
    await chrome.storage.session.set({ [managerBrainDumpFocusKey(tabId)]: request });
}

export async function openBrainDumpNote(entryId: string): Promise<void> {
    const url = new URL(chrome.runtime.getURL('src/options/index.html'));
    url.searchParams.set('brainDump', '');
    const tab = await createUncountedTab({ url: url.href, active: true });
    if (tab.id !== undefined) await requestManagerBrainDump(tab.id, { entryId, requestedAt: Date.now() });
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
            await requestManagerBrainDump(managerTabId, { entryId, requestedAt });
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
