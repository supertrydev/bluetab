import { getBrainDumpSiteMatchForUrl } from './brain-dump-site-indicator';
import { openSidePanel } from '@/platform/extension-platform';
import type { Settings } from '@/types/models';
import { Storage } from '@/utils/storage';
import { createUncountedTab } from './stats-service';

export const SIDE_PANEL_ACTIVE_TAB_KEY = 'sidepanelActiveTab';
const SIDE_PANEL_PAGE = 'src/sidepanel/index.html';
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

export async function requestManagerBrainDump(tabId: number, request: BrainDumpFocusRequest): Promise<void> {
    await chrome.storage.session.set({ [managerBrainDumpFocusKey(tabId)]: request });
}

/** True when the user keeps the side panel inside the manager page. */
export async function isSidePanelInManager(): Promise<boolean> {
    return (await Storage.get<Settings>('settings'))?.showSidePanelInManager === true;
}

function requestBrowserBrainDump(windowId: number, entryId?: string): Promise<void> {
    return chrome.storage.session.set({ [brainDumpFocusKey(windowId)]: { entryId, requestedAt: Date.now() } });
}

/**
 * Show Brain Dump in the browser's own side panel. Call this synchronously from
 * the user action: the browser may refuse later, and the panel page then opens in a tab.
 */
export async function openBrowserBrainDump(windowId: number, entryId?: string): Promise<void> {
    await Promise.all([
        openSidePanel({ windowId }).catch(() =>
            createUncountedTab({ windowId, url: chrome.runtime.getURL(SIDE_PANEL_PAGE), active: true })),
        requestBrowserBrainDump(windowId, entryId),
    ]);
}

/** Open a note from its notification. */
export async function openBrainDumpNote(entryId: string): Promise<void> {
    const place = await new Promise<'manager' | 'panel' | 'tab'>(resolve => {
        // Chrome still accepts the click inside this callback, but not after an await.
        chrome.storage.local.get('settings', ({ settings }: { settings?: Settings }) => {
            if (settings?.showSidePanelInManager === true) resolve('manager');
            else openSidePanel({ windowId: chrome.windows.WINDOW_ID_CURRENT }).then(() => resolve('panel'), () => resolve('tab'));
        });
    });
    if (place === 'panel') {
        const { id } = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
        if (id === undefined) return;
        await requestBrowserBrainDump(id, entryId);
        await chrome.windows.update(id, { focused: true });
        return;
    }
    const url = chrome.runtime.getURL(place === 'manager' ? 'src/options/index.html' : SIDE_PANEL_PAGE);
    const tab = await createUncountedTab({ url, active: true });
    if (place === 'tab') await requestBrowserBrainDump(tab.windowId, entryId);
    else if (tab.id !== undefined) await requestManagerBrainDump(tab.id, { entryId, requestedAt: Date.now() });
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
