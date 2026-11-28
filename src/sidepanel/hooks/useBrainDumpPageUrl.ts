import { useEffect, useState } from 'react';

// lastAccessed is available in Firefox 140 and in Chrome since 121.
type PageTab = Pick<chrome.tabs.Tab, 'active' | 'url'> & { lastAccessed?: number };

export function getBrainDumpPageUrl(tabs: PageTab[], ownPages: string[]): string {
    const active = tabs.find((tab) => tab.active);
    if (!active?.url) return '';

    let url = active.url;
    const isOwnPage = (candidate: string) => ownPages.includes(candidate.split(/[?#]/, 1)[0]);
    if (isOwnPage(url)) {
        // Extension pages inherit the context of the last tab used in their
        // window. An ordinary browser page still follows its own URL.
        const previous = tabs.reduce<PageTab | undefined>((latest, tab) =>
            !tab.active && tab.url && !isOwnPage(tab.url) && tab.lastAccessed !== undefined
                && (latest === undefined || tab.lastAccessed > (latest.lastAccessed ?? 0))
                ? tab : latest, undefined);
        url = previous?.url ?? '';
    }
    return /^https?:\/\//i.test(url) ? url : '';
}

export function useBrainDumpPageUrl(enabled: boolean): string {
    const [url, setUrl] = useState('');

    useEffect(() => {
        if (!enabled) return;
        let revision = 0;
        const ownPages = [
            chrome.runtime.getURL('src/options/index.html'),
            chrome.runtime.getURL('src/sidepanel/index.html'),
        ];
        const refresh = () => {
            const snapshot = ++revision;
            void chrome.tabs.query({ currentWindow: true }).then((tabs) => {
                if (snapshot === revision) setUrl(getBrainDumpPageUrl(tabs, ownPages));
            }).catch(() => {
                if (snapshot === revision) setUrl('');
            });
        };
        const onUpdated: Parameters<typeof chrome.tabs.onUpdated.addListener>[0] = (_id, change) => {
            if (change.url !== undefined) refresh();
        };
        chrome.tabs.onActivated.addListener(refresh);
        chrome.tabs.onUpdated.addListener(onUpdated);
        chrome.tabs.onRemoved.addListener(refresh);
        refresh();

        return () => {
            revision++;
            chrome.tabs.onActivated.removeListener(refresh);
            chrome.tabs.onUpdated.removeListener(onUpdated);
            chrome.tabs.onRemoved.removeListener(refresh);
        };
    }, [enabled]);

    return enabled ? url : '';
}
