/** @jest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18n } from '@/i18n';
import { ArchiveService } from '@/services/archive-service';
import type { ArchivedGroup } from '@/types/archive';
import type { TabGroup } from '@/types/models';
import { Storage } from '@/utils/storage';
import { ArchiveModal } from './ArchiveModal';

const group: TabGroup = {
    id: 'group', name: 'Research', created: 1, modified: 1,
    tabs: [{ id: 'tab', groupId: 'group', title: 'Notebook', url: 'https://example.test/notes', timestamp: 1 }]
};
const openArchive: ArchivedGroup = {
    id: 'open', originalGroup: group, version: '1',
    metadata: { archivedDate: 1, accessCount: 0, restoredCount: 0 },
    protection: { passwordProtected: false }
};
const protectedArchive: ArchivedGroup = {
    ...openArchive, id: 'protected', originalGroup: 'encrypted',
    protection: { passwordProtected: true, passwordHint: 'A hint' }
};
const stats = { totalArchives: 2, protectedArchives: 1, totalSizeBytes: 10, averageAccessCount: 0 };

describe('Archive browser', () => {
    let root: Root;
    let container: HTMLElement;

    beforeAll(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await initI18n({ language: 'en' });
    });

    beforeEach(() => {
        container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
        jest.spyOn(ArchiveService, 'getArchiveList').mockResolvedValue([openArchive, protectedArchive]);
        jest.spyOn(ArchiveService, 'getArchiveStats').mockResolvedValue(stats);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    function dialog() {
        const visibleDialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]:not([aria-hidden="true"])');
        const active = visibleDialogs[visibleDialogs.length - 1];
        if (!active) throw new Error('Expected an archive dialog');
        return active;
    }

    function buttons(label: string) {
        return [...dialog().querySelectorAll('button')].filter(button =>
            (button.getAttribute('aria-label') || button.textContent.trim()) === label
        );
    }

    async function click(label: string, index = 0) {
        const button = buttons(label)[index];
        if (!button) throw new Error(`Missing archive button: ${label}`);
        await act(async () => button.click());
    }

    /** View and delete live in each card's More menu (keyboard opens Radix menus in jsdom). */
    async function menuAction(label: string, index = 0) {
        const trigger = buttons('More')[index];
        if (!trigger) throw new Error(`Missing More button ${index}`);
        await act(async () => {
            trigger.focus();
            trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        });
        const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(node => node.textContent?.trim() === label);
        if (!item) throw new Error(`Missing menu item: ${label}`);
        await act(async () => item.click());
        await act(async () => new Promise(resolve => window.setTimeout(resolve, 0)));
    }

    async function fill(input: HTMLInputElement | null, value: string) {
        if (!input) throw new Error('Expected a labeled input');
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        await act(async () => {
            setValue?.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    }

    async function open() {
        await act(async () => root.render(<ArchiveModal isOpen onClose={jest.fn()} />));
    }

    it('shows a live loading state and a distinct empty state', async () => {
        let resolveArchives: (items: ArchivedGroup[]) => void = () => {};
        jest.mocked(ArchiveService.getArchiveList).mockReturnValue(new Promise(resolve => { resolveArchives = resolve; }));
        await open();
        expect(dialog().querySelector('[role="status"]')?.textContent).toMatch(/Loading archives/);
        await act(async () => resolveArchives([]));
        expect(dialog().querySelector('h3')?.textContent).toBe('No Archives Found');
    });

    it('searches and retains date and protection filters while the search is pending', async () => {
        jest.useFakeTimers();
        await open();
        expect(dialog().querySelector('header h2')?.textContent).toBe('Archive Management');

        await fill(dialog().querySelector('input[type="search"]'), 'research');
        await click('Advanced Filters');
        await fill(dialog().querySelector('input[aria-label="Start date"]'), '2026-11-10');
        await click('Protected (1)');
        await act(async () => jest.advanceTimersByTime(300));

        expect(ArchiveService.getArchiveList).toHaveBeenLastCalledWith(expect.objectContaining({
            searchQuery: 'research',
            protectionStatus: 'protected',
            dateRange: { start: new Date(2026, 10, 10).getTime(), end: expect.any(Number) }
        }));
        expect(buttons('Protected (1)')[0].getAttribute('aria-pressed')).toBe('true');

        jest.mocked(ArchiveService.getArchiveList).mockResolvedValue([]);
        await fill(dialog().querySelector('input[type="search"]'), 'no match');
        await act(async () => jest.advanceTimersByTime(300));
        await click('Clear Search');
        expect(dialog().querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('');
        expect(ArchiveService.getArchiveList).toHaveBeenLastCalledWith(expect.objectContaining({
            searchQuery: undefined, protectionStatus: 'protected'
        }));
    });

    it('opens the archive from a labeled button and unlocks protected content', async () => {
        const verify = jest.spyOn(ArchiveService, 'verifyArchivePassword')
            .mockResolvedValueOnce({ success: false })
            .mockResolvedValueOnce({ success: true, decryptedArchive: { ...protectedArchive, originalGroup: group } });
        await open();
        const viewTrigger = buttons('More')[0];
        await menuAction('View Archive');
        expect(dialog().querySelector('a')?.href).toBe(group.tabs[0].url);
        await click('Close');
        await act(async () => new Promise(resolve => window.setTimeout(resolve, 0)));
        expect(document.activeElement).toBe(viewTrigger);
        await menuAction('View Archive', 1);

        expect(dialog().textContent).toMatch(/A hint/);
        await fill(dialog().querySelector('input[type="password"]'), 'wrong');
        await click('Unlock');
        expect(dialog().querySelector('[role="alert"]')?.textContent).toBe('Incorrect password');
        await fill(dialog().querySelector('input[type="password"]'), 'correct');
        await click('Unlock');
        expect(verify).toHaveBeenLastCalledWith('protected', 'correct');
        expect(document.activeElement).toBe(dialog().querySelector('h2'));
        expect(dialog().querySelector('a')?.href).toBe(group.tabs[0].url);
    });

    it('restores open and protected archives through their existing paths', async () => {
        const restore = jest.spyOn(ArchiveService, 'restoreArchive').mockResolvedValue({ success: true, restoredGroup: group });
        jest.spyOn(Storage, 'get').mockResolvedValue([]);
        const save = jest.spyOn(Storage, 'set').mockResolvedValue(undefined);
        await open();
        await click('Restore Archive');
        expect(restore).toHaveBeenCalledWith({ archiveId: 'open', removeAfterRestore: true });
        expect(save).toHaveBeenCalledWith('groups', [group]);

        await click('Restore Archive', 1);
        expect(restore).toHaveBeenCalledTimes(1);
        await fill(dialog().querySelector('input[type="password"]'), 'correct');
        await click('Restore');
        expect(restore).toHaveBeenLastCalledWith({ archiveId: 'protected', password: 'correct', removeAfterRestore: true });
    });

    it('keeps deletion behind confirmation and verifies protected archives before deletion', async () => {
        const remove = jest.spyOn(ArchiveService, 'deleteArchive').mockResolvedValue({ success: true });
        const verify = jest.spyOn(ArchiveService, 'verifyArchivePassword')
            .mockResolvedValueOnce({ success: false })
            .mockResolvedValueOnce({ success: true });
        await open();
        await menuAction('Delete Archive');
        await click('Cancel');
        expect(remove).not.toHaveBeenCalled();

        await menuAction('Delete Archive', 1);
        await fill(dialog().querySelector('input[type="password"]'), 'wrong');
        await click('Delete');
        expect(remove).not.toHaveBeenCalled();
        await fill(dialog().querySelector('input[type="password"]'), 'correct');
        await click('Delete');
        expect(verify).toHaveBeenLastCalledWith('protected', 'correct');
        expect(remove).toHaveBeenCalledWith('protected');

        await menuAction('Delete Archive');
        await click('Delete');
        expect(remove).toHaveBeenLastCalledWith('open');
    });
});
