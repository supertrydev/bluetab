/** @jest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LocaleDirectionProvider } from '@/components/LocaleDirectionProvider';
import { ManagerWidthContext } from '@/hooks/manager-width';
import { initI18n } from '@/i18n';
import * as arabic from '@/i18n/locales/ar.json';
import { ArchiveService } from '@/services/archive-service';
import type { ArchivedGroup } from '@/types/archive';
import type { TabGroup, Tag } from '@/types/models';
import { Storage } from '@/utils/storage';
import { ArchiveDeleteModal } from './ArchiveDeleteModal';
import { ArchiveModal } from './ArchiveModal';
import { ArchiveRestoreModal } from './ArchiveRestoreModal';

const group: TabGroup = {
    id: 'group', name: 'Research', created: 1, modified: 1,
    tabs: [{ id: 'tab', groupId: 'group', title: 'Notebook', url: 'https://example.test/notes', timestamp: 1 }],
};
const openArchive: ArchivedGroup = {
    id: 'open', originalGroup: group, version: '1',
    metadata: { archivedDate: +new Date(2026, 10, 20), accessCount: 0, restoredCount: 0 },
    protection: { passwordProtected: false },
};
const protectedArchive: ArchivedGroup = {
    ...openArchive, id: 'protected', originalGroup: 'encrypted',
    metadata: { ...openArchive.metadata, archivedDate: +new Date(2026, 10, 19) },
    protection: { passwordProtected: true, passwordHint: 'A hint' },
};
const tag: Tag = { id: 'work', name: 'Work', color: '#5392ef', created: 1 };

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
}

function archiveNamed(id: string, name: string, date: Date, options: { notes?: string; tabs?: number; access?: number } = {}): ArchivedGroup {
    return {
        ...openArchive,
        id,
        originalGroup: {
            ...group, id, name, notes: options.notes,
            tabs: Array.from({ length: options.tabs ?? 1 }, (_, index) => ({ ...group.tabs[0], id: `${id}-${index}`, groupId: id })),
        },
        metadata: { archivedDate: +date, accessCount: options.access ?? 0, restoredCount: 0 },
    };
}

function dialog() {
    const visible = document.querySelectorAll<HTMLElement>('[role="dialog"]:not([aria-hidden="true"])');
    const active = visible[visible.length - 1];
    if (!active) throw new Error('Expected an archive dialog');
    return active;
}

function buttons(label: string, scope = dialog()) {
    return [...scope.querySelectorAll('button')].filter(button =>
        (button.getAttribute('aria-label') || button.textContent.trim()) === label
    );
}

async function click(label: string) {
    const [button] = buttons(label);
    if (!button) throw new Error(`Missing archive button: ${label}`);
    await act(async () => button.click());
}

function rows() {
    return [...dialog().querySelectorAll<HTMLButtonElement>('ol li > button')];
}

function rowNames() {
    return rows().map(row => row.querySelector('bdi')?.textContent);
}

async function selectRow(name: string) {
    const row = rows().find(button => button.querySelector('bdi')?.textContent === name);
    if (!row) throw new Error(`Missing archive row: ${name}`);
    await act(async () => row.click());
}

async function tick() {
    await act(async () => new Promise(resolve => window.setTimeout(resolve, 0)));
}

async function openMenu(label: string) {
    const [trigger] = buttons(label);
    if (!trigger) throw new Error(`Missing archive filter: ${label}`);
    await act(async () => {
        trigger.focus();
        trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    const menu = document.querySelector<HTMLElement>('[role="menu"]');
    if (!menu) throw new Error(`Missing archive menu: ${label}`);
    return menu;
}

async function selectFilter(label: string, option: string) {
    const menu = await openMenu(label);
    const item = [...menu.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(node => node.textContent.trim() === option);
    if (!item) throw new Error(`Missing ${label} option: ${option}`);
    await act(async () => item.click());
    await tick();
    return item;
}

async function fill(selector: string, value: string) {
    const input = dialog().querySelector<HTMLInputElement>(selector);
    if (!input) throw new Error(`Missing archive input: ${selector}`);
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
        setValue?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

async function tryClosingDuringAction(title: string) {
    const [cancel] = buttons('Cancel');
    const [close] = buttons('Close');
    expect(cancel.disabled).toBe(true);
    expect(close.disabled).toBe(true);
    await act(async () => {
        cancel.click();
        close.click();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(dialog().querySelector('h2')?.textContent).toBe(title);
}

describe('Archive browser', () => {
    let root: Root;
    let container: HTMLElement;
    let archives: ArchivedGroup[];
    const onClose = jest.fn();

    beforeAll(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await initI18n({ language: 'en' });
    });

    beforeEach(() => {
        container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
        archives = [openArchive, protectedArchive];
        onClose.mockClear();
        jest.spyOn(ArchiveService, 'getArchiveList').mockImplementation(async () => archives);
        jest.spyOn(Storage, 'get').mockResolvedValue([]);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        jest.restoreAllMocks();
        await initI18n({ language: 'en' });
    });

    async function open(width = 1024, isOpen = true) {
        await act(async () => root.render(
            <LocaleDirectionProvider>
                <ManagerWidthContext.Provider value={width}>
                    <ArchiveModal isOpen={isOpen} onClose={onClose} />
                </ManagerWidthContext.Provider>
            </LocaleDirectionProvider>
        ));
    }

    function mockArchiveDeletion() {
        return jest.spyOn(ArchiveService, 'deleteArchive').mockImplementation(async id => {
            archives = archives.filter(archive => archive.id !== id);
            return { success: true };
        });
    }

    it('shows a live loading state and a distinct empty state', async () => {
        const loading = deferred<ArchivedGroup[]>();
        jest.mocked(ArchiveService.getArchiveList).mockReturnValue(loading.promise);
        await open();
        expect(dialog().querySelector('[role="status"]')?.textContent).toMatch(/Loading archives/);
        await act(async () => loading.resolve([]));
        expect(dialog().textContent).toContain('No Archives Found');
    });

    it('combines date, tag, protection, and search filters and clears them together', async () => {
        jest.spyOn(Storage, 'get').mockResolvedValue([tag]);
        const tagged = {
            ...openArchive,
            originalGroup: { ...group, tabs: [{ ...group.tabs[0], tags: [tag.id] }] },
            metadata: { ...openArchive.metadata, archivedDate: +new Date(2026, 9, 12, 23, 59) },
        };
        archives = [tagged, protectedArchive, archiveNamed('old', 'Other', new Date(2026, 8, 10))];
        await open();
        expect(rows()).toHaveLength(3);
        await selectFilter('Protection Status', 'Open (2)');
        expect(rowNames()).toEqual(['Research', 'Other']);
        const coloredTag = await selectFilter('Tags', 'Work');
        expect(coloredTag.querySelector('span[style]')?.getAttribute('style')).toContain('rgb(83, 146, 239)');
        await selectFilter('Archive Date Range', 'Custom');
        await fill('label:first-child input[type="date"]', '2026-10-12');
        await fill('label:last-child input[type="date"]', '2026-10-12');
        expect(rowNames()).toEqual(['Research']);
        expect(dialog().querySelector('a')?.href).toBe(group.tabs[0].url);
        await fill('input[type="search"]', 'missing');
        expect(dialog().textContent).toContain('No Archives Found');
        expect(dialog().querySelector('a')).toBeNull();
        await click('Clear All Filters');
        expect(rows()).toHaveLength(3);
        await selectFilter('Protection Status', 'Protected (1)');
        expect(rowNames()).toEqual(['Protected Archive']);
        expect(buttons('Unlock')).toHaveLength(1);
        expect(dialog().textContent).not.toContain('Notebook');
    });

    it('supports each date preset and includes a custom range only through its final local day', async () => {
        jest.spyOn(Date, 'now').mockReturnValue(+new Date(2026, 10, 22, 12));
        archives = [
            openArchive,
            archiveNamed('last-month', 'October', new Date(2026, 9, 25)),
            archiveNamed('two-months', 'September', new Date(2026, 8, 10)),
            archiveNamed('this-year', 'February', new Date(2026, 1, 10)),
            archiveNamed('older', 'Last year', new Date(2025, 11, 20)),
        ];
        await open();
        for (const [label, length] of [['Last 7 days', 1], ['Last 30 days', 2], ['Last 90 days', 3], ['This year', 4], ['All', 5]] as const) {
            await selectFilter('Archive Date Range', label);
            expect(rows()).toHaveLength(length);
        }
        await selectFilter('Archive Date Range', 'Custom');
        await fill('label:first-child input[type="date"]', '2026-09-11');
        await fill('label:last-child input[type="date"]', '2026-10-25');
        expect(rowNames()).toEqual(['October']);
    });

    it('groups date sorts by month and supports name, tab, size, and access sorts', async () => {
        archives = [
            openArchive,
            archiveNamed('alphabet', 'Alphabet', new Date(2026, 9, 25), { access: 12 }),
            archiveNamed('zulu', 'Zulu', new Date(2026, 9, 20), { tabs: 4 }),
            archiveNamed('detail', 'Details', new Date(2026, 8, 10), { notes: 'Detailed notes. '.repeat(100) }),
        ];
        await open();
        const monthLabels = () => [...dialog().querySelectorAll('section > h3 > bdi')].map(node => node.textContent);
        expect(monthLabels()).toEqual(['November 2026', 'October 2026', 'September 2026']);
        expect(rowNames()).toEqual(['Research', 'Alphabet', 'Zulu', 'Details']);
        await selectFilter('Sort By', 'Oldest First');
        expect(monthLabels()).toEqual(['September 2026', 'October 2026', 'November 2026']);
        expect(rowNames()).toEqual(['Details', 'Zulu', 'Alphabet', 'Research']);
        for (const [label, first] of [['Name', 'Alphabet'], ['Most Tabs', 'Zulu'], ['Size', 'Details'], ['Access Count', 'Alphabet']]) {
            await selectFilter('Sort By', label);
            expect(monthLabels()).toEqual(['Groups']);
            expect(rowNames()[0]).toBe(first);
        }
    });

    it('shows only the matching tab in the wide detail pane and keeps the row itself a link', async () => {
        const matchingTab = { ...group.tabs[0], id: 'second', title: 'Résumé', url: 'https://example.test/resume' };
        archives = [{ ...openArchive, originalGroup: { ...group, tabs: [...group.tabs, matchingTab] } }];
        await open();
        expect(dialog().querySelectorAll('a')).toHaveLength(2);
        await fill('input[type="search"]', 'resume');
        const links = dialog().querySelectorAll('a');
        expect(links).toHaveLength(1);
        expect(links[0].href).toBe(matchingTab.url);
        expect(links[0].target).toBe('_blank');
        expect(links[0].querySelector('.lucide-external-link')).toBeNull();
        expect(rows()[0].parentElement?.querySelector('a')).toBeNull();
    });

    it('shows details inline beneath the selected row on a narrow screen', async () => {
        await open(375);
        expect(dialog().querySelector('a')).toBeNull();
        await selectRow('Research');
        expect(rows()[0].parentElement?.querySelector('a')?.href).toBe(group.tabs[0].url);
        await selectRow('Protected Archive');
        expect(rows().map(row => row.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
        await selectRow('Protected Archive');
        expect(buttons('Unlock')).toHaveLength(0);
    });

    it('unlocks protected content for the current session and searches it only after unlock', async () => {
        const privateGroup = { ...group, name: 'Private notes', tabs: [{ ...group.tabs[0], title: 'Meeting minutes' }] };
        const verify = jest.spyOn(ArchiveService, 'verifyArchivePassword')
            .mockResolvedValueOnce({ success: false, error: 'Incorrect password' })
            .mockResolvedValueOnce({ success: true, decryptedArchive: { ...protectedArchive, originalGroup: privateGroup } });
        await open();
        await fill('input[type="search"]', 'minutes');
        expect(rows()).toHaveLength(0);
        await click('Clear All Filters');
        await selectRow('Protected Archive');
        expect(dialog().querySelector('a')).toBeNull();
        await click('Unlock');
        expect(dialog().textContent).toContain('A hint');
        await fill('input[type="password"]', 'wrong');
        await click('Unlock');
        expect(dialog().querySelector('[role="alert"]')?.textContent).toBe('Incorrect password');
        await fill('input[type="password"]', 'correct');
        await click('Unlock');
        await tick();
        expect(verify).toHaveBeenLastCalledWith('protected', 'correct');
        expect(document.activeElement).toBe(dialog().querySelector('input[type="search"]'));
        await fill('input[type="search"]', 'minutes');
        expect(rowNames()).toEqual(['Private notes']);
        expect(dialog().querySelector('a')?.textContent).toContain('Meeting minutes');
        await open(1024, false);
        await open();
        expect(rowNames()).toEqual(['Research', 'Protected Archive']);
    });

    it('saves the restored group before deleting its archive, with confirmation for open and protected archives', async () => {
        const restore = jest.spyOn(ArchiveService, 'restoreArchive').mockResolvedValue({ success: true, restoredGroup: group });
        const remove = mockArchiveDeletion();
        const pendingSave = deferred<void>();
        const save = jest.spyOn(Storage, 'set').mockReturnValueOnce(pendingSave.promise).mockResolvedValue(undefined);
        const atomicUpdate = jest.spyOn(Storage, 'atomicUpdate');
        await open();
        await click('Restore');
        expect(restore).not.toHaveBeenCalled();
        await click('Restore');
        expect(restore).toHaveBeenCalledWith({ archiveId: 'open', removeAfterRestore: false });
        expect(atomicUpdate).toHaveBeenCalledWith('groups', expect.any(Function), []);
        expect(save).toHaveBeenCalledWith('groups', [group]);
        expect(remove).not.toHaveBeenCalled();
        await tryClosingDuringAction('Restore Archive');
        expect(onClose).not.toHaveBeenCalled();
        await act(async () => pendingSave.resolve());
        expect(remove).toHaveBeenCalledWith('open');
        expect(rowNames()).toEqual(['Protected Archive']);

        await click('Restore');
        expect(restore).toHaveBeenCalledTimes(1);
        await fill('input[type="password"]', 'correct');
        await click('Restore');
        expect(restore).toHaveBeenLastCalledWith({ archiveId: 'protected', password: 'correct', removeAfterRestore: false });
        expect(remove).toHaveBeenLastCalledWith('protected');
    });

    it('keeps the archive when saving the group fails and allows a retry', async () => {
        jest.spyOn(ArchiveService, 'restoreArchive').mockResolvedValue({ success: true, restoredGroup: group });
        const remove = mockArchiveDeletion();
        jest.spyOn(Storage, 'set').mockRejectedValueOnce(new Error('Storage error')).mockResolvedValue(undefined);
        await open();
        await click('Restore');
        await click('Restore');
        expect(dialog().querySelector('[role="alert"]')?.textContent).toBe('Failed to restore archive.');
        expect(remove).not.toHaveBeenCalled();
        await click('Cancel');
        expect(rowNames()).toContain('Research');
        await click('Restore');
        await click('Restore');
        expect(remove).toHaveBeenCalledTimes(1);
        expect(rowNames()).not.toContain('Research');
    });

    it('confirms deletion, verifies protected archives, and blocks closing while deletion is pending', async () => {
        const remove = mockArchiveDeletion();
        const verify = jest.spyOn(ArchiveService, 'verifyArchivePassword')
            .mockResolvedValueOnce({ success: false })
            .mockResolvedValueOnce({ success: true });
        await open();
        await click('Delete');
        await click('Cancel');
        await tick();
        expect(remove).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(buttons('Delete')[0]);

        await selectRow('Protected Archive');
        await click('Delete');
        await fill('input[type="password"]', 'wrong');
        await click('Delete');
        expect(remove).not.toHaveBeenCalled();
        expect(dialog().querySelector('[role="alert"]')?.textContent).toBe('Incorrect password');
        const pendingDelete = deferred<void>();
        const deleteImmediately = remove.getMockImplementation()!;
        remove.mockImplementationOnce(async id => {
            await pendingDelete.promise;
            return deleteImmediately(id);
        });
        await fill('input[type="password"]', 'correct');
        await click('Delete');
        expect(verify).toHaveBeenLastCalledWith('protected', 'correct');
        expect(remove).toHaveBeenCalledWith('protected');
        await tryClosingDuringAction('Delete Archive');
        expect(onClose).not.toHaveBeenCalled();
        await act(async () => pendingDelete.resolve());
        expect(rowNames()).toEqual(['Research']);

        await click('Delete');
        await click('Delete');
        expect(remove).toHaveBeenLastCalledWith('open');
        expect(rows()).toHaveLength(0);
    });

    it.each(['restore', 'delete'])('clears the %s password and visibility toggle when the archive changes', async kind => {
        const replace = async (archive: ArchivedGroup) => {
            const props = { archive, isOpen: true, onClose: jest.fn() };
            await act(async () => root.render(kind === 'restore'
                ? <ArchiveRestoreModal {...props} onRestore={jest.fn()} />
                : <ArchiveDeleteModal {...props} onDelete={jest.fn()} />));
        };
        await replace(protectedArchive);
        await fill('input[type="password"]', 'typed password');
        await click('Show password');
        expect(dialog().querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe('typed password');
        await replace({ ...protectedArchive, id: 'another' });
        expect(dialog().querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe('');
    });

    it('uses Arabic labels and RTL menus while keeping the tab domain LTR', async () => {
        await initI18n({ language: 'ar' });
        await open();
        expect(document.documentElement.dir).toBe('rtl');
        expect(dialog().querySelector('input[type="search"]')?.getAttribute('aria-label')).toBe(arabic.archive.search.label);
        expect(dialog().querySelector('a bdi[dir="ltr"]')?.textContent).toBe('example.test');
        const menu = await openMenu(arabic.archive.search.archiveDateRange);
        expect(menu.getAttribute('dir')).toBe('rtl');
        expect(menu.textContent).toContain(arabic.archive.search.customDates);
    });
});
