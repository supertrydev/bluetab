import { useEffect, useState } from 'react';
import {
    brainDumpFocusKey,
    isCurrentBrainDumpFocus,
    managerBrainDumpFocusKey,
    type BrainDumpFocusRequest,
} from '@/services/brain-dump-focus';

export function useBrainDumpFocusRequest(
    destination: 'manager' | 'browser',
    enabled = true,
): BrainDumpFocusRequest | undefined {
    const [request, setRequest] = useState<BrainDumpFocusRequest>();

    useEffect(() => {
        if (!enabled) return;
        let alive = true;
        let key: string | undefined;
        let pending: BrainDumpFocusRequest | undefined;
        const frame = destination === 'manager' ? window.frameElement : null;

        function deliverPending(): void {
            if (!alive || frame?.hasAttribute('hidden') || !isCurrentBrainDumpFocus(pending)) return;
            const next = pending;
            pending = undefined;
            setRequest((previous) => previous && previous.requestedAt >= next.requestedAt ? previous : next);
        }

        function accept(next: BrainDumpFocusRequest | undefined): void {
            if (alive && isCurrentBrainDumpFocus(next) && (!pending || pending.requestedAt < next.requestedAt)) {
                pending = next;
                deliverPending();
            }
        }

        function onChanged(changes: Record<string, chrome.storage.StorageChange>, area: string): void {
            if (area === 'session' && key && changes[key]) accept(changes[key].newValue);
        }

        // The manager can expand the frame after the storage event reaches it.
        // Wait for that expansion so scrolling and focusing the note can succeed.
        const visibilityObserver = frame ? new MutationObserver(deliverPending) : undefined;
        if (frame) visibilityObserver?.observe(frame, { attributeFilter: ['hidden'] });
        chrome.storage.onChanged.addListener(onChanged);
        void (async () => {
            const id = destination === 'manager'
                ? (await chrome.tabs.getCurrent())?.id
                : (await chrome.windows.getCurrent()).id;
            if (!alive || id === undefined) return;
            key = destination === 'manager' ? managerBrainDumpFocusKey(id) : brainDumpFocusKey(id);
            accept((await chrome.storage.session.get(key))[key]);
        })().catch((error: unknown) => {
            console.debug('[BlueTab] Could not receive Brain Dump focus request:', error);
        });

        return () => {
            alive = false;
            visibilityObserver?.disconnect();
            chrome.storage.onChanged.removeListener(onChanged);
        };
    }, [destination, enabled]);

    return enabled ? request : undefined;
}
