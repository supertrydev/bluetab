/** @jest-environment jsdom */

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { BrowserTab } from '../hooks/useBrowserTabs';
import { NewGroupModal } from './NewGroupModal';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

it('shows the grey-circle favicon for missing and failed tab icons', async () => {
    const tab: BrowserTab = {
        id: 1,
        title: 'Tab without an icon',
        url: 'https://example.test/',
        groupId: -1,
        pinned: false,
        discarded: false,
        active: true,
        windowId: 1,
        index: 0,
    };
    const favicon = 'https://example.test/favicon.ico';
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

    try {
        await act(async () => root.render(
            <NewGroupModal
                isOpen
                onClose={jest.fn()}
                onCreateGroup={jest.fn()}
                selectedTabs={[tab, { ...tab, id: 2, index: 1, favIconUrl: favicon }]}
            />,
        ));

        const [missingIcon, failedIcon] = document.querySelectorAll('img');
        const fallback = missingIcon.getAttribute('src') ?? '';
        expect(decodeURIComponent(fallback)).toMatch(/^data:image\/svg\+xml,<svg [^>]*fill="gray"><circle /);
        expect(failedIcon.getAttribute('src')).toBe(favicon);

        await act(async () => { failedIcon.dispatchEvent(new Event('error')); });

        expect(failedIcon.getAttribute('src')).toBe(fallback);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});
