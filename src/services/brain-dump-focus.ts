import { getBrainDumpSiteMatchForUrl } from './brain-dump-site-indicator';
import { IS_FIREFOX } from '@/platform/browser-target';
import { isFirefoxSidebarOpen, openSidePanel } from '@/platform/extension-platform';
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

export async function keepsSidePanelInManager(): Promise<boolean> {
    return (await Storage.get<Settings>('settings'))?.showSidePanelInManager === true;
}

/**
 * True when Brain Dump belongs in the manager page: the user keeps the side panel
 * there, or Firefox would refuse to open its sidebar. In the second case the
 * manager shows the panel only for that request.
 */
export async function isSidePanelInManager(windowId?: number): Promise<boolean> {
    return await keepsSidePanelInManager()
        || IS_FIREFOX && !await isFirefoxSidebarOpen(windowId);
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

async function openNotePlace(): Promise<'manager' | 'panel' | 'tab'> {
    if (IS_FIREFOX) return await isSidePanelInManager() ? 'manager' : 'panel';
    return new Promise(resolve => {
        // Chrome still accepts the click inside this callback, but not after an await.
        chrome.storage.local.get('settings', ({ settings }: { settings?: Settings }) => {
            if (settings?.showSidePanelInManager === true) resolve('manager');
            else openSidePanel({ windowId: chrome.windows.WINDOW_ID_CURRENT }).then(() => resolve('panel'), () => resolve('tab'));
        });
    });
}

/** Open a note from its notification. */
export async function openBrainDumpNote(entryId: string): Promise<void> {
    const place = await openNotePlace();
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
    entryId?: string,
): Promise<void> {
    if (tab.id === undefined || !tab.url) return;
    const requestedAt = Date.now();
    const { url } = tab;
    const findNote = async () => entryId ?? (await getBrainDumpSiteMatchForUrl(url)).entryId;
    if (openManager) {
        const [managerTabId, note] = await Promise.all([openManager(), findNote()]);
        if (managerTabId !== undefined) {
            await requestManagerBrainDump(managerTabId, { entryId: note, requestedAt });
        }
        return;
    }
    // Chrome requires this call to start synchronously during the button click.
    await Promise.all([
        openPanel({ tabId: tab.id }),
        findNote().then(note =>
            chrome.storage.session.set({ [brainDumpFocusKey(tab.windowId)]: { entryId: note, requestedAt } }),
        ),
    ]);
}
