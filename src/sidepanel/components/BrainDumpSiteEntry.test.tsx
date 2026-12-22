/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { BrainDumpService } from '@/services/brain-dump-service';
import { Storage } from '@/utils/storage';
import { getBrainDumpDestinations } from '@/services/integration-service';
import { BrainDumpEntry } from './BrainDumpEntry';
import { BrainDumpPanel } from './BrainDumpPanel';
import { ReminderService } from '@/services/reminder-service';
import type { Reminder } from '@/types/productivity';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/services/integration-service', () => ({ getBrainDumpDestinations: jest.fn() }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('labels a related note, scrolls to it, focuses its text, and clears the temporary highlight', () => {
    jest.useFakeTimers();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const scroll = jest.fn();
    const originalScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scroll;
    const handler = jest.fn();
    const note = { id: 'related-note', text: 'A related note', createdAt: 1 };
    const render = (relatedToPage: boolean, focusRequestedAt?: number) => act(() => root.render(
        <BrainDumpEntry entry={note} onSave={handler} onDelete={handler}
            onConvertToGroup={handler} onConvertToReminder={handler}
            relatedToPage={relatedToPage} focusRequestedAt={focusRequestedAt} />,
    ));

    try {
        render(true, 1);
        const text = host.querySelector<HTMLElement>("p[role='button']")!;
        expect(document.activeElement).toBe(text);
        expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
        expect(document.getElementById(text.getAttribute('aria-describedby')!)?.textContent)
            .toBe('sidepanel.brainDumpEntry.thisSite');
        expect(host.querySelector('[data-bluetab-brain-dump-entry]')?.className).toContain('ring-ring');

        // Opening the note draws no focus ring on its text; using the keyboard does.
        expect(text.className).not.toContain('focus-visible:ring-1');
        act(() => { text.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true })); });
        expect(text.className).toContain('focus-visible:ring-1');

        act(() => jest.advanceTimersByTime(2000));
        expect(host.querySelector('[data-bluetab-brain-dump-entry]')?.className).not.toContain('ring-ring');

        render(false);
        expect(text.hasAttribute('aria-describedby')).toBe(false);
        expect(host.textContent).not.toContain('sidepanel.brainDumpEntry.thisSite');
    } finally {
        act(() => root.unmount());
        host.remove();
        HTMLElement.prototype.scrollIntoView = originalScroll;
        jest.useRealTimers();
    }
});

it.each([false, true])('keeps note focus and applies current-site marking only in the browser panel (embedded=%s)', async (embedded) => {
    const url = 'https://example.com/article';
    const related = { id: 'related', text: 'Older note for this page', createdAt: 1, tabContext: { url, title: 'Article' } };
    const newer = { id: 'newer', text: 'Newer note', createdAt: 2 };
    jest.mocked(chrome.tabs.query).mockResolvedValue([{ active: true, url } as chrome.tabs.Tab]);
    jest.mocked(getBrainDumpDestinations).mockResolvedValue([]);
    const list = jest.spyOn(BrainDumpService, 'list').mockResolvedValue([related, newer]);
    const isEnabled = jest.spyOn(BrainDumpService, 'isEnabled').mockResolvedValue(true);
    const get = jest.spyOn(Storage, 'get').mockResolvedValue(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
        await act(async () => root.render(
            <BrainDumpPanel embedded={embedded} focusRequest={{ entryId: related.id, requestedAt: Date.now() }} />,
        ));
        const rows = [...host.querySelectorAll('[data-bluetab-brain-dump-entry]')];
        const [relatedRow, newerRow] = embedded ? rows.reverse() : rows;
        expect(relatedRow.textContent).toContain(related.text);
        expect(newerRow.textContent).toContain(newer.text);
        expect(relatedRow.classList.contains('bg-primary-muted')).toBe(!embedded);
        expect(relatedRow.textContent?.includes('sidepanel.brainDumpEntry.thisSite')).toBe(!embedded);
        expect(relatedRow.classList.contains('ring-ring')).toBe(true);
        expect(document.activeElement?.textContent).toBe(related.text);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        list.mockRestore();
        isEnabled.mockRestore();
        get.mockRestore();
    }
});

it('renders one page of a 5,000-note inbox and can focus a note on the last page', async () => {
    const notes = Array.from({ length: 5000 }, (_, i) => ({
        id: `note-${i}`, text: `Note ${i}`, createdAt: i + 1,
    }));
    jest.mocked(getBrainDumpDestinations).mockResolvedValue([]);
    const list = jest.spyOn(BrainDumpService, 'list').mockResolvedValue(notes);
    const isEnabled = jest.spyOn(BrainDumpService, 'isEnabled').mockResolvedValue(true);
    const get = jest.spyOn(Storage, 'get').mockResolvedValue(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const rows = () => [...host.querySelectorAll('[data-bluetab-brain-dump-entry]')];

    try {
        await act(async () => root.render(<BrainDumpPanel embedded />));
        expect(rows()).toHaveLength(50);
        expect(rows()[0].textContent).toContain('Note 4999');

        const next = [...host.querySelectorAll('button')].find(
            button => button.textContent === 'sidepanel.brainDumpPanel.nextPage',
        )!;
        act(() => next.click());
        expect(rows()).toHaveLength(50);
        expect(rows()[0].textContent).toContain('Note 4949');

        await act(async () => root.render(
            <BrainDumpPanel embedded focusRequest={{ entryId: notes[0].id, requestedAt: Date.now() }} />,
        ));
        expect(rows()).toHaveLength(50);
        expect(document.activeElement?.textContent).toBe('Note 0');
    } finally {
        await act(async () => root.unmount());
        host.remove();
        get.mockRestore();
        isEnabled.mockRestore();
        list.mockRestore();
    }
});

it('adds a note with the remembered reminder choice after opt-in, then resets the checkbox', async () => {
    const note = { id: 'note', text: 'A new thought', createdAt: 1 };
    jest.mocked(getBrainDumpDestinations).mockResolvedValue([]);
    const list = jest.spyOn(BrainDumpService, 'list').mockResolvedValue([note]);
    const get = jest.spyOn(Storage, 'get').mockImplementation(async key =>
        key === 'brain_dump_prefs' ? { enabled: true, tabContextDefault: true, reminderPreset: 'hours2' } : null);
    const capture = jest.spyOn(BrainDumpService, 'capture').mockResolvedValue({ entries: [note], reminderMissing: false });
    const getReminders = jest.spyOn(ReminderService, 'getAll').mockResolvedValue([
        { noteId: note.id, fireAt: Date.now() + 60_000 } as Reminder,
    ]);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const checkbox = () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const open = () => Array.from(host.querySelectorAll('button'))
        .find(button => button.title === 'sidepanel.brainDumpPanel.newDump')!.click();

    try {
        await act(async () => root.render(<BrainDumpPanel embedded />));
        expect(host.textContent).toContain('brainDumpModal.reminderPending');
        await act(async () => open());
        expect(checkbox().checked).toBe(false);
        await act(async () => checkbox().click());
        expect(document.querySelector<HTMLSelectElement>('select[aria-label="brainDumpModal.reminderTime"]')?.value)
            .toBe('hours2');
        const input = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="brainDumpModal.textareaAria"]')!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(input, note.text);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
        expect(capture).toHaveBeenCalledWith(expect.objectContaining({ text: note.text }), { preset: 'hours2' });
        await act(async () => open());
        expect(checkbox().checked).toBe(false);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        get.mockRestore();
        list.mockRestore();
        capture.mockRestore();
        getReminders.mockRestore();
    }
});

it('selects notes, saves their links as one group and deletes the rest after a confirmation', async () => {
    const page = (id: string) => ({ url: `https://${id}.example/#/1`, title: `Page ${id}` });
    let inbox = [
        { id: 'a', text: 'First', createdAt: 3, tabContext: page('a') },
        { id: 'b', text: 'Second', createdAt: 2, tabContext: page('b') },
        { id: 'c', text: 'No link', createdAt: 1 },
    ];
    jest.mocked(getBrainDumpDestinations).mockResolvedValue([]);
    const list = jest.spyOn(BrainDumpService, 'list').mockImplementation(async () => inbox);
    const get = jest.spyOn(Storage, 'get').mockResolvedValue(null);
    const saved = jest.spyOn(Storage, 'atomicUpdate').mockImplementation(async (_key, update) => update([] as never));
    const move = jest.spyOn(ReminderService, 'moveNoteToGroup').mockResolvedValue();
    const remove = jest.spyOn(BrainDumpService, 'deleteMany').mockImplementation(async ids => inbox = inbox.filter(({ id }) => !ids.includes(id)));
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const click = (label: string, scope: ParentNode = host) => act(async () => [...scope.querySelectorAll('button')]
        .find(button => button.ariaLabel === label || button.textContent === label)!.click());
    const rows = () => [...host.querySelectorAll<HTMLElement>('[role="checkbox"]')];

    try {
        await act(async () => root.render(<BrainDumpPanel embedded />));
        expect(rows()).toHaveLength(0);
        await click('sidepanel.brainDumpPanel.select');
        expect(rows().map(row => row.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false']);
        await click('sidepanel.brainDumpPanel.selectAll');
        expect(rows().every(row => row.getAttribute('aria-checked') === 'true')).toBe(true);

        await click('sidepanel.brainDumpPanel.saveLinksAsGroup');
        const groups = await saved.mock.results[0].value;
        expect(groups).toHaveLength(1);
        expect(groups[0]).toMatchObject({ notes: 'First\n\nSecond', tabs: [{ url: 'https://a.example/#/1' }, { url: 'https://b.example/#/1' }] });
        expect(new Set(groups[0].tabs.map((tab: { groupId: string }) => tab.groupId))).toEqual(new Set([groups[0].id]));
        expect(move.mock.calls.map(([id, group]) => [id, group.tabs.map(tab => tab.url)]))
            .toEqual([['a', ['https://a.example/#/1']], ['b', ['https://b.example/#/1']]]);
        expect(remove).toHaveBeenLastCalledWith(['a', 'b']);
        expect(rows()).toHaveLength(0);

        await click('sidepanel.brainDumpPanel.select');
        await act(async () => rows().slice(-1)[0].dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
        await click('common.delete');
        expect(remove).toHaveBeenCalledTimes(1);
        await click('common.delete', document.querySelector('[role="dialog"]')!);
        expect(remove).toHaveBeenLastCalledWith(['c']);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        for (const mock of [list, get, saved, move, remove]) mock.mockRestore();
    }
});
